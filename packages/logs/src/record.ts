import { setTimeout as delay } from "node:timers/promises";
import {
  boot,
  bootedSimulator,
  build,
  cacheDir,
  findApp,
  install,
  lockSimulator,
  ownSimulator,
  SIMULATOR_NAME,
  show,
  terminate,
} from "@codual/replay-runner";
import { appOutputLine } from "./app-output.js";
import type { LogLine } from "./lines.js";
import { type Run, saveRun } from "./runs.js";
import { type Tag, tagPredicate } from "./tag.js";
import { startTool, type ToolExit, type ToolProcess } from "./tool-process.js";
import { unifiedLogLine } from "./unified-log.js";

export interface RecordOptions {
  /** Called with each tagged line as it arrives, so in arrival order; the saved run is in time order. */
  onLine?: (line: LogLine) => void;
  /** Called with what Replay is doing, for the person waiting. */
  onStatus?: (text: string) => void;
  /** Ends the capture early; the lines so far are still saved. Before capturing starts, it stops the run instead. */
  signal?: AbortSignal;
  /** Ends the capture after this long; without it, capturing goes on until the app exits or `signal` aborts. */
  seconds?: number;
  /** Cuts stopping short: the log isn't waited for and tools are killed at once. The run is still saved. */
  hurry?: AbortSignal;
}

/** A run keeps at most this many lines; the rest are left out, and counted. */
const MAX_RUN_LINES = 5_000;
const LOG_READY_TIMEOUT_MS = 10_000;
// The unified log hands lines over a moment after they're logged; this waits for the last ones, however capturing ends.
const LOG_DRAIN_MS = 1_000;

/**
 * Builds the app in `folder`, launches it on Replay's own simulator and saves the lines holding `tag`, from both its
 * printed output and the unified log, until the app exits, `seconds` pass or `signal` aborts.
 */
export async function recordLaunch(folder: string, tag: Tag, options: RecordOptions = {}): Promise<Run> {
  const { signal, onStatus } = options;
  const release = await lockSimulator(cacheDir());
  try {
    const udid = await ownSimulator(signal);
    const app = await findApp(folder, signal);
    onStatus?.(`Building ${app.scheme}…`);
    const built = await build(app, signal);
    onStatus?.(`Launching it on ${SIMULATOR_NAME}…`);
    await boot(udid, signal);
    await show(udid, signal);
    await install(udid, built, signal);
    const lines = collector(options);
    const log = await startUnifiedLog(udid, tag, lines.add, signal);
    try {
      await captureLaunch({ udid, bundleId: built.bundleId, tag, log, lines }, options);
    } finally {
      await log.stop(options.hurry);
    }
    return await lines.save(folder, tag);
  } finally {
    await release();
  }
}

interface Capture {
  udid: string;
  bundleId: string;
  tag: Tag;
  log: ToolProcess;
  lines: Collector;
}

/** Launches the app with its output captured, until it exits, the log stops or the capture ends; then quits it. */
async function captureLaunch(
  { udid, bundleId, tag, log, lines }: Capture,
  { signal, seconds, hurry, onStatus }: RecordOptions,
): Promise<void> {
  // simctl's first line names the app's process, so any output means the app did launch.
  let hasLaunched = false;
  const launch = startTool("xcrun", launchArgs(udid, bundleId), (raw) => {
    hasLaunched = true;
    lines.add(appOutputLine(raw, tag, Date.now()));
  });
  onStatus?.(`Showing lines with [${tag}].`);
  try {
    const ended = await Promise.race([
      launch.exited.then((exit) => ({ kind: "app-exited" as const, exit })),
      log.exited.then((exit) => ({ kind: "log-stopped" as const, exit })),
      whenAborted(endOfCapture(signal, seconds)).then(() => ({ kind: "ended" as const })),
    ]);
    if (ended.kind === "app-exited" && !hasLaunched && ended.exit.code !== 0) {
      throw new Error(`Couldn't launch the app. ${exitDetail(ended.exit)}`);
    }
    if (ended.kind === "app-exited") onStatus?.(`The app exited. ${exitDetail(ended.exit)}`.trim());
    if (ended.kind === "log-stopped") lines.note(logStoppedNote(ended.exit));
    else await drainLog(hurry);
  } finally {
    await launch.stop(hurry);
    // The app may well have quit already.
    await terminate(udid, bundleId).catch(() => undefined);
  }
}

export interface AttachOptions extends RecordOptions {
  /** The booted simulator's name or UDID, when several are booted. */
  device?: string | undefined;
}

/** Saves the unified log lines holding `tag` from the booted simulator, until `seconds` pass or `signal` aborts. */
export async function recordAttached(folder: string, tag: Tag, options: AttachOptions = {}): Promise<Run> {
  const udid = await bootedSimulator(options.device);
  const lines = collector(options);
  const log = await startUnifiedLog(udid, tag, lines.add, options.signal);
  try {
    options.onStatus?.(`Showing unified log lines with [${tag}] from simulator ${udid}.`);
    const exit = await Promise.race([log.exited, whenAborted(endOfCapture(options.signal, options.seconds))]);
    if (exit === undefined) await drainLog(options.hurry);
    else lines.note(logStoppedNote(exit));
  } finally {
    await log.stop(options.hurry);
  }
  return lines.save(folder, tag);
}

// Hurrying ends the wait early; that is its purpose, not a failure.
const drainLog = (hurry: AbortSignal | undefined) =>
  delay(LOG_DRAIN_MS, undefined, hurry === undefined ? {} : { signal: hurry }).catch(() => undefined);

const logStoppedNote = (exit: ToolExit) =>
  `The unified log stopped early, so later Logger, os_log and NSLog lines are missing. ${exitDetail(exit)}`.trim();

/** Simulator `udid`'s unified log lines holding the tag, debug level and up; resolves once the log is streaming. */
async function startUnifiedLog(
  udid: string,
  tag: Tag,
  onLine: (line: LogLine | undefined) => void,
  signal: AbortSignal | undefined,
): Promise<ToolProcess> {
  let markReady = () => {};
  const ready = new Promise<undefined>((resolve) => {
    markReady = () => resolve(undefined);
  });
  // The first thing it writes is a banner, once the stream has started.
  const log = startTool("xcrun", unifiedLogArgs(udid, tag), (raw) => {
    markReady();
    onLine(unifiedLogLine(raw, tag, Date.now()));
  });
  // A slow start isn't a failure: the stream is running, and its lines will come.
  const slowStart = AbortSignal.timeout(LOG_READY_TIMEOUT_MS);
  const exit = await Promise.race([log.exited, ready, whenAborted(anySignal(signal, slowStart))]);
  if (signal?.aborted) {
    await log.stop();
    signal.throwIfAborted();
  }
  if (exit === undefined) return log;
  throw new Error(`Couldn't read the simulator's log. ${exitDetail(exit)}`.trim());
}

/** The arguments that stream the unified log; the tag goes in as one argument, never through a shell. */
export const unifiedLogArgs = (udid: string, tag: Tag) => [
  "simctl",
  "spawn",
  udid,
  "log",
  "stream",
  "--style",
  "ndjson",
  "--level",
  "debug",
  "--predicate",
  tagPredicate(tag),
];

// A pseudo-terminal makes the app's stdout line-buffered, so `print` lines arrive as they're printed.
const launchArgs = (udid: string, bundleId: string) => [
  "simctl",
  "launch",
  "--console-pty",
  "--terminate-running-process",
  udid,
  bundleId,
];

/** A signal that aborts when the user stops or, with `seconds`, when the time is up. */
const endOfCapture = (signal: AbortSignal | undefined, seconds: number | undefined) =>
  anySignal(signal, seconds === undefined ? undefined : AbortSignal.timeout(seconds * 1000));

const anySignal = (...signals: (AbortSignal | undefined)[]) =>
  AbortSignal.any(signals.filter((signal) => signal !== undefined));

/** Resolves, with nothing, once `signal` aborts. */
const whenAborted = (signal: AbortSignal) =>
  new Promise<undefined>((resolve) => {
    if (signal.aborted) resolve(undefined);
    else signal.addEventListener("abort", () => resolve(undefined), { once: true });
  });

const exitDetail = ({ code, stderr }: ToolExit) =>
  code === 0 ? "" : stderr || `Exit code ${code ?? "none"}.`;

type Collector = ReturnType<typeof collector>;

/** Keeps the tagged lines, up to MAX_RUN_LINES, and the run's notes, passing each on as it comes. */
function collector({ onLine, onStatus }: RecordOptions) {
  const lines: LogLine[] = [];
  const notes: string[] = [];
  let leftOut = 0;
  return {
    add: (line: LogLine | undefined) => {
      if (line === undefined) return;
      if (lines.length < MAX_RUN_LINES) {
        lines.push(line);
        onLine?.(line);
        return;
      }
      if (leftOut === 0)
        onStatus?.(`The run is full at ${MAX_RUN_LINES} lines; later lines are counted, not kept.`);
      leftOut++;
    },
    note: (text: string) => {
      notes.push(text);
      onStatus?.(text);
    },
    save: (folder: string, tag: Tag) => {
      const full = `Kept the first ${MAX_RUN_LINES} lines and left out ${leftOut} more.`;
      return saveRun(folder, tag, lines, leftOut === 0 ? notes : [...notes, full]);
    },
  };
}
