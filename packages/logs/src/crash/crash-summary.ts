import path from "node:path";
import type { CrashSummary } from "../run-outcome.js";
import type { ReportBody, ReportFrame, ReportImage } from "./crash-report.js";

/** Names a code address in one of the app's binaries, loaded at `loadAddress`; undefined when it has no name. */
export type Symbolicate = (
  binary: string,
  loadAddress: number,
  address: number,
) => Promise<string | undefined>;

/** The summary keeps at most this many of the crashed thread's frames, each at most MAX_FRAME_LENGTH long. */
const MAX_FRAMES = 3;
const MAX_FRAME_LENGTH = 300;
// The summary goes in the run's header, which has to stay small enough to read back.
const MAX_EXCEPTION_LENGTH = 300;
const MAX_TIME_LENGTH = 100;

/** A frame in the app's own code: where it is in which of the app's binaries. */
interface OwnFrame {
  frame: ReportFrame;
  image: ReportImage;
  /** The binary on this Mac, inside the built app. */
  binary: string;
}

/**
 * The report's exception, time and the crashed thread's top frames from the app's own binaries, those inside
 * `appPath`'s bundle; frames the report left unnamed are named with `symbolicate` against the built app.
 */
export async function crashSummary(
  body: ReportBody,
  appPath: string,
  symbolicate: Symbolicate,
): Promise<CrashSummary> {
  const frames = body.threads[body.faultingThread]?.frames ?? [];
  const own: OwnFrame[] = [];
  for (const frame of frames) {
    if (own.length === MAX_FRAMES) break;
    own.push(...ownFrame(frame, body.usedImages, appPath));
  }
  const names = await Promise.all(own.map((frame) => frameName(frame, symbolicate)));
  return {
    exception: cut(body.exception.type, MAX_EXCEPTION_LENGTH),
    frames: names.map((name) => cut(name, MAX_FRAME_LENGTH)),
    time: cut(body.captureTime, MAX_TIME_LENGTH),
  };
}

const cut = (text: string, maxLength: number) =>
  text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;

/** The frame when its image lies inside the app's bundle, matched by the bundle's whole folder name. */
function ownFrame(frame: ReportFrame, images: readonly ReportImage[], appPath: string): OwnFrame[] {
  const image = images[frame.imageIndex];
  const parts = image?.path?.split("/") ?? [];
  const bundleAt = parts.lastIndexOf(path.basename(appPath));
  const inside = parts.slice(bundleAt + 1);
  if (image === undefined || bundleAt === -1 || inside.includes("..")) return [];
  return [{ frame, image, binary: path.join(appPath, ...inside) }];
}

async function frameName({ frame, image, binary }: OwnFrame, symbolicate: Symbolicate): Promise<string> {
  if (frame.symbol !== undefined) return withSource(frame.symbol, frame);
  const offset = `${image.name ?? path.basename(binary)} + ${frame.imageOffset}`;
  if (image.base === undefined) return offset;
  // An unnamed frame still says where it is.
  const name = await symbolicate(binary, image.base, image.base + frame.imageOffset).catch(() => undefined);
  return name ?? offset;
}

/** `CartView.total (CartView.swift:42)`, when the report names the source. */
function withSource(symbol: string, { sourceFile, sourceLine }: ReportFrame): string {
  if (sourceFile === undefined) return symbol;
  const file = path.basename(sourceFile);
  return `${symbol} (${sourceLine === undefined ? file : `${file}:${sourceLine}`})`;
}
