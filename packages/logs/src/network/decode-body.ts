import type { Transform } from "node:stream";
import { constants, createGunzip, createInflate, createInflateRaw, type ZlibOptions } from "node:zlib";
import type { Body, CapturedEntry, CompressedBody, NetworkEntry } from "./network-entry.js";
import { MAX_BODY_BYTES } from "./redact-entry.js";

type Decoder = (options: ZlibOptions) => Transform;

/** `deflate` is meant to be zlib-wrapped, but some clients send it raw, so both are tried. */
const DECODERS: Record<CompressedBody["encoding"], Decoder[]> = {
  gzip: [createGunzip],
  deflate: [createInflate, createInflateRaw],
};

/** A body the capture cut short decodes as far as it goes; a whole one that ends early isn't valid. */
const decodeOptions = (isCutWhenSent: boolean): ZlibOptions =>
  isCutWhenSent ? { finishFlush: constants.Z_SYNC_FLUSH } : {};

/** The entry with each compressed body decoded to its text, or kept as binary when it isn't text. */
export async function decodeEntry(entry: CapturedEntry): Promise<NetworkEntry> {
  const { request, outcome } = entry;
  return {
    ...entry,
    request: { ...request, body: await decodeBody(request.body) },
    outcome: outcome.kind === "failed" ? outcome : { ...outcome, body: await decodeBody(outcome.body) },
  };
}

async function decodeBody(body: Body | CompressedBody | undefined): Promise<Body | undefined> {
  if (body?.kind !== "compressed") return body;
  const { encoding, bytes } = body;
  const sent = Buffer.from(body.base64, "base64");
  const isCutWhenSent = sent.length < bytes;
  const decoded = await firstDecoded(sent, DECODERS[encoding], decodeOptions(isCutWhenSent));
  if (decoded === undefined)
    return { kind: "binary", bytes, encoding, note: `Couldn't decode its ${encoding} body.` };
  const isCut = decoded.isCut || isCutWhenSent;
  const text = utf8Text(decoded.data, isCut);
  if (text === undefined) return { kind: "binary", bytes, encoding };
  return { kind: "text", text, bytes, truncated: isCut, encoding };
}

interface Decoded {
  data: Buffer;
  /** True when decoding stopped at the cap. */
  isCut: boolean;
}

async function firstDecoded(
  sent: Buffer,
  decoders: readonly Decoder[],
  options: ZlibOptions,
): Promise<Decoded | undefined> {
  for (const decoder of decoders) {
    const decoded = await inflated(sent, decoder(options));
    if (decoded !== undefined) return decoded;
  }
  return undefined;
}

/**
 * The body decoded, up to MAX_BODY_BYTES: decoding stops past there, so a small body that decodes to gigabytes
 * never fills memory. Undefined when the body isn't valid.
 */
function inflated(sent: Buffer, stream: Transform): Promise<Decoded | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    stream.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) return;
      stream.destroy();
      resolve({ data: Buffer.concat(chunks).subarray(0, MAX_BODY_BYTES), isCut: true });
    });
    stream.on("end", () => resolve({ data: Buffer.concat(chunks), isCut: false }));
    stream.on("error", () => resolve(undefined));
    stream.end(sent);
  });
}

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** The bytes as text; a body that was cut may end inside a character, so up to three bytes may be dropped. */
function utf8Text(data: Buffer, isCut: boolean): string | undefined {
  for (let drop = 0; drop <= (isCut ? 3 : 0) && drop <= data.length; drop++) {
    try {
      return UTF8.decode(data.subarray(0, data.length - drop));
    } catch {
      // Not text with this many bytes dropped.
    }
  }
  return undefined;
}
