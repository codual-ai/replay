import path from "node:path";
import type { CrashSummary } from "../run-outcome.js";
import { findRuntimeFailure, isCompilerMade } from "./compiler-frames.js";
import type { ReportBody, ReportFrame, ReportImage } from "./crash-report.js";
import { cutFrame } from "./frame-name.js";
import { findLibraryFrame } from "./library-frame.js";

/** Names a code address in one of the app's binaries, loaded at `loadAddress`; undefined when it has no name. */
export type Symbolicate = (
  binary: string,
  loadAddress: number,
  address: number,
) => Promise<string | undefined>;

/** The summary keeps at most this many of the app's frames on the crashed thread, each at most MAX_FRAME_LENGTH long. */
const MAX_FRAMES = 8;
/** At most this many unnamed frames are named with `symbolicate`, each a process; the rest keep their offset. */
const MAX_FRAMES_SYMBOLICATED = 32;
const noSymbols: Symbolicate = async () => undefined;
const MAX_FRAME_LENGTH = 300;
// The summary goes in the run's header, which has to stay small enough to read back.
const MAX_EXCEPTION_LENGTH = 300;
const MAX_TIME_LENGTH = 100;

/** A frame in the app's own code: where it is in which of the app's binaries. */
interface OwnFrame {
  frame: ReportFrame;
  /** Its place on the thread, the crash site first. */
  at: number;
  image: ReportImage;
  /** The binary on this Mac, inside the built app. */
  binary: string;
}

/**
 * The report's exception, time and the crashed thread's top frames of the app's own code: in its binaries, those
 * inside `appPath`'s bundle, and not written by the compiler. Frames the report left unnamed are named with
 * `symbolicate` against the built app. When the crash is above them, in a library, it names that library's frame.
 */
export async function summaryOf(
  body: ReportBody,
  appPath: string,
  symbolicate: Symbolicate,
): Promise<CrashSummary> {
  const frames = body.threads[body.faultingThread]?.frames ?? [];
  const own = frames.flatMap((frame, at) => ownFrame(frame, at, body.usedImages, appPath));
  const unnamed = own.filter(({ frame }) => frame.symbol === undefined);
  const symbolicated = new Set(unnamed.slice(0, MAX_FRAMES_SYMBOLICATED));
  const named = await Promise.all(
    own.map(async (frame) => {
      const namer = symbolicated.has(frame) ? symbolicate : noSymbols;
      return { ...frame, name: await frameName(frame, namer) };
    }),
  );
  const appFrames = named.filter(({ name }) => !isCompilerMade(name)).slice(0, MAX_FRAMES);
  const ownAt = new Set(own.map(({ at }) => at));
  const aboveApp = frames.slice(0, appFrames[0]?.at).filter((_, at) => !ownAt.has(at));
  const crashedInside = findLibraryFrame(aboveApp, body.usedImages);
  const failure = findRuntimeFailure(named.map(({ name }) => name));
  return {
    exception: cut(body.exception.type, MAX_EXCEPTION_LENGTH),
    ...(failure === undefined ? {} : { failure: cut(failure, MAX_EXCEPTION_LENGTH) }),
    ...(crashedInside === undefined ? {} : { crashedInside: cutFrame(crashedInside, MAX_FRAME_LENGTH) }),
    frames: appFrames.map(({ name }) => cutFrame(name, MAX_FRAME_LENGTH)),
    time: cut(body.captureTime, MAX_TIME_LENGTH),
  };
}

const cut = (text: string, maxLength: number) =>
  text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;

/** Swift's runtime libraries, which an app built for an older system carries in its bundle. */
const SWIFT_RUNTIME_START = "libswift";

/**
 * The frame when its image lies inside the app's bundle, matched by the bundle's whole folder name, and isn't
 * Swift's runtime.
 */
function ownFrame(
  frame: ReportFrame,
  at: number,
  images: readonly ReportImage[],
  appPath: string,
): OwnFrame[] {
  const image = images[frame.imageIndex];
  const parts = image?.path?.split("/") ?? [];
  const bundleAt = parts.lastIndexOf(path.basename(appPath));
  const inside = parts.slice(bundleAt + 1);
  if (image === undefined || bundleAt === -1 || inside.includes("..")) return [];
  if (parts.at(-1)?.startsWith(SWIFT_RUNTIME_START)) return [];
  return [{ frame, at, image, binary: path.join(appPath, ...inside) }];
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
