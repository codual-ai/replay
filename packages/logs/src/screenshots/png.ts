import { readFile, stat } from "node:fs/promises";
import { crc32, deflateSync, inflateSync } from "node:zlib";

/** An image as rows of RGB pixels, three bytes each, top row first. */
export interface Image {
  width: number;
  height: number;
  pixels: Uint8Array;
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const RGB = 2;
const RGBA = 6;
/** More pixels than this isn't a screenshot; the cap bounds the memory and time reading a PNG takes. */
export const MAX_PIXELS = 4_096 * 8_192;
/** A PNG file bigger than this isn't read at all. */
export const MAX_FILE_BYTES = 32 * 1024 * 1024;

export type Color = readonly [number, number, number];

/** A blank image of this size, filled with one color. */
export function blankImage(width: number, height: number, [red, green, blue]: Color): Image {
  const pixels = new Uint8Array(width * height * 3);
  for (let at = 0; at < pixels.length; at += 3) pixels.set([red, green, blue], at);
  return { width, height, pixels };
}

/**
 * Reads an 8-bit RGB or RGBA PNG that isn't interlaced, as the simulator's screenshots are; alpha is dropped. Fails
 * plainly on any other kind.
 */
export function decodePng(bytes: Uint8Array): Image {
  const file = Buffer.from(bytes);
  if (!file.subarray(0, 8).equals(SIGNATURE)) throw new Error("Not a PNG file.");
  let header: { width: number; height: number; colorType: number } | undefined;
  const data: Buffer[] = [];
  for (let at = 8; at + 8 <= file.length; ) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") header = readHeader(body);
    if (type === "IDAT") data.push(body);
    if (type === "IEND") break;
    at += 12 + length;
  }
  if (header === undefined) throw new Error("The PNG has no header.");
  const channels = header.colorType === RGBA ? 4 : 3;
  const rowBytes = header.width * channels;
  const filtered = inflateSync(Buffer.concat(data), { maxOutputLength: (rowBytes + 1) * header.height });
  const rows = unfilter(filtered, rowBytes, header.height, channels);
  const pixels = new Uint8Array(header.width * header.height * 3);
  for (let pixel = 0; pixel < header.width * header.height; pixel++)
    pixels.set(rows.subarray(pixel * channels, pixel * channels + 3), pixel * 3);
  return { width: header.width, height: header.height, pixels };
}

/** Reads a PNG file as `decodePng` does, refusing one too big to be a screenshot before reading it. */
export async function readPngFile(file: string): Promise<Image> {
  const { size } = await stat(file);
  if (size > MAX_FILE_BYTES) throw new Error(`The file is ${size} bytes, too big to be a screenshot.`);
  return decodePng(await readFile(file));
}

function readHeader(body: Buffer) {
  const [bitDepth, colorType, , , interlace] = body.subarray(8, 13);
  if (bitDepth !== 8 || (colorType !== RGB && colorType !== RGBA) || interlace !== 0)
    throw new Error("Only 8-bit RGB or RGBA PNGs that aren't interlaced can be read.");
  const [width, height] = [body.readUInt32BE(0), body.readUInt32BE(4)];
  if (width === 0 || height === 0 || width * height > MAX_PIXELS)
    throw new Error(`A ${width}×${height} PNG isn't a screenshot Replay can read.`);
  return { width, height, colorType };
}

/** Undoes each row's PNG filter, giving the raw rows back to back. */
function unfilter(filtered: Buffer, rowBytes: number, height: number, channels: number): Uint8Array {
  if (filtered.length < (rowBytes + 1) * height) throw new Error("The PNG's image data is cut short.");
  const rows = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const filter = filtered[y * (rowBytes + 1)];
    const row = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const raw = filtered[y * (rowBytes + 1) + 1 + x] ?? 0;
      const left = x >= channels ? (rows[row + x - channels] ?? 0) : 0;
      const up = y > 0 ? (rows[row - rowBytes + x] ?? 0) : 0;
      const upLeft = x >= channels && y > 0 ? (rows[row - rowBytes + x - channels] ?? 0) : 0;
      rows[row + x] = (raw + predict(filter, left, up, upLeft)) & 0xff;
    }
  }
  return rows;
}

function predict(filter: number | undefined, left: number, up: number, upLeft: number): number {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return (left + up) >> 1;
  if (filter === 4) return paeth(left, up, upLeft);
  throw new Error(`The PNG uses an unknown filter, ${filter}.`);
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

/** The image as an 8-bit RGB PNG; each row is filtered by the row above, which suits flat app screens. */
export function encodePng({ width, height, pixels }: Image): Buffer {
  const rowBytes = width * 3;
  const filtered = Buffer.alloc((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    filtered[y * (rowBytes + 1)] = 2;
    for (let x = 0; x < rowBytes; x++) {
      const up = y > 0 ? (pixels[(y - 1) * rowBytes + x] ?? 0) : 0;
      filtered[y * (rowBytes + 1) + 1 + x] = ((pixels[y * rowBytes + x] ?? 0) - up) & 0xff;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, RGB, 0, 0, 0], 8);
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(filtered)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type: string, body: Buffer): Buffer {
  const typed = Buffer.concat([Buffer.from(type, "latin1"), body]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, checksum]);
}
