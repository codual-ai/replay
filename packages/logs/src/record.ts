import { setTimeout as delay } from "node:timers/promises";
import { findApp, type Simulator, startTool, type ToolExit, type ToolProcess } from "@codual/runner";
import { appOutputLine } from "./app-output.js";
import type { Drive } from "./app-screen.js";
import { bootedSimulator } from "./booted-simulator.js";
import { type AppRun, appOutcome, type CaptureEnding, savedOutcome } from "./crash/app-outcome.js";
import type { LogLine } from "./lines.js";
import { replayRunner } from "./replay-runner.js";
import { type Run, type RunEnd, saveRun } from "./runs.js";
import { type RunScreenshots, runScreenshots } from "./screenshots/run-screenshots.js";
import { type Tag, tagPredicate } from "./tag.js";
import { timeoutSignal } from "./timeout-signal.js";
import { unifiedLogLine } from "./unified-log.js";
import { adviseOnXcode } from "./xcode-advice.js";

export interface RecordOptions {
  /** Called with each tagged line as it arrives, so in arrival order; the saved run is in time order. */
  onLine?: (line: LogLine) => void;
  /** Called with what Replay is doing, for the user waiting. */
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
const PID_LINE = /^(\S+): (\d+)$/;

/**
 * Builds the app in `folder`, launches it on Replay's own simulator and saves the lines holding `tag`, from both its
 * printed output and the unified log, until the app exits, `seconds` pass or `signal` aborts.
 */
export async function recordLaunch(folder: string, tag: Tag, options: RecordOptions = {}): Promise<Run> {
  const untilEnd = async ({ signal }: CaptureContext): Promise<Captured<undefined>> => {
    const timeUp = options.seconds === undefined ? undefined : timeoutSignal(options.seconds * 1000);
    await whenAborted(anySignal(signal, timeUp));
    return { result: undefined, ending: timeUp?.aborted && !signal.aborted ? "timed-out" : "stopped" };
  };
  const { run } = await launchAndCapture(folder, tag, untilEnd, options);
  return run;
}

/** A run whose capture lasted as long as a drive of the app, and what the drive returned. */
export interface DrivenRun<T> {
  run: Run;
  result: T;
}

/**
 * Like `recordLaunch`, but captures while `drive` reads and drives the app's screen through the UI-test helper,
 * until the drive is done; the app exiting or `signal` aborting aborts the drive's signal, and its result is kept.
 */
export function driveLaunch<T>(
  folder: string,
  tag: Tag,
  drive: Drive<T>,
  options: Omit<RecordOptions, "seconds"> = {},
): Promise<DrivenRun<T>> {
  const driving = async (context: CaptureContext): Promise<Captured<T>> => ({
    result: await driveWithHelper(context, drive),
    ending: "stopped",
  });
  return launchAndCapture(folder, tag, driving, options);
}

/** While the app runs: what to do, until done or the context's signal aborts; then what it returned, and why it ended. */
type Capturing<T> = (context: CaptureContext) => Promise<Captured<T>>;

interface Captured<T> {
  result: T;
  ending: Exclude<CaptureEnding, "exited">;
}

interface CaptureContext {
  simulator: Simulator;
  bundleId: string;
  /** Aborts when the user stops, the app exits or the unified log stops. */
  signal: AbortSignal;
  lines: Collector;
  screenshots: RunScreenshots;
}

async function launchAndCapture<T>(
  folder: string,
  tag: Tag,
  capturing: Capturing<T>,
  options: RecordOptions,
): Promise<DrivenRun<T>> {
  const { signal, onStatus } = options;
  const app = await findApp(folder, signal);
  const runner = replayRunner();
  const simulator = await runner.openSimulator(signal);
  try {
    onStatus?.(`Building ${app.scheme}…`);
    const built = await simulator.build(app, signal);
    onStatus?.(`Launching it on ${runner.simulatorName}…`);
    await simulator.boot(signal);
    await simulator.show(signal);
    await simulator.install(built, signal);
    const screenshots = runScreenshots(simulator, options);
    const lines = collector({
      ...options,
      onLine: (line) => {
        screenshots.tagLogged();
        options.onLine?.(line);
      },
    });
    const log = await startUnifiedLog(simulator.udid, tag, lines.add, signal);
    let launched: Launched<T>;
    try {
      launched = await captureLaunch(
        { simulator, bundleId: built.bundleId, tag, log, lines, screenshots },
        capturing,
        options,
      );
    } finally {
      await log.stop(options.hurry);
    }
    const { result, ...ended } = launched;
    const appRun: AppRun = {
      ...ended,
      exitedAt: Date.now(),
      udid: simulator.udid,
      bundleId: built.bundleId,
      appPath: built.appPath,
    };
    // A stop that ended capturing still lets the crash be checked; a stop during the check, or hurrying, ends it.
    const checkSignal = signal?.aborted ? options.hurry : anySignal(signal, options.hurry);
    const outcome = await appOutcome(appRun, { signal: checkSignal, onStatus });
    const run = await lines.save(folder, tag, (id) => savedOutcome(folder, id, outcome));
    await screenshots.save(folder, run.id);
    return { run, result };
  } finally {
    await simulator.release();
  }
}

/** Starts the UI-test helper against the launched app for the drive, and stops it however the drive ends. */
async function driveWithHelper<T>(
  { simulator, bundleId, signal, lines, screenshots }: CaptureContext,
  drive: Drive<T>,
) {
  const helper = await simulator.startHelper(bundleId, signal);
  const app = {
    screen: helper,
    screenshot: (file: string) => screenshots.screenshot(file, signal),
    pauseScreenshots: screenshots.pause,
    note: lines.note,
  };
  let result: T;
  try {
    result = await drive(app, signal);
  } catch (error) {
    // The drive's failure says more than a stop that failed after it.
    await helper.stop().catch(() => undefined);
    throw error;
  }
  await helper.stop();
  return result;
}

interface Capture {
  simulator: Simulator;
  bundleId: string;
  tag: Tag;
  log: ToolProcess;
  lines: Collector;
  screenshots: RunScreenshots;
}

/** What capturing returned, and the app's process and how its run ended, once the app has quit. */
type Launched<T> = { result: T } & Pick<AppRun, "pid" | "launchedAt" | "ending">;

/**
 * Launches the app with its output captured while `capturing` runs; the app exiting or the log stopping aborts it.
 * Takes the end screenshot while the app still runs, then quits it.
 */
async function captureLaunch<T>(
  { simulator, bundleId, tag, log, lines, screenshots }: Capture,
  capturing: Capturing<T>,
  { signal, hurry, onStatus }: RecordOptions,
): Promise<Launched<T>> {
  // Any output means the app did launch. simctl's own line naming the app's process, `<bundle id>: <pid>`, comes
  // once its output is flushed, often only as it exits, so after the app's lines.
  let hasLaunched = false;
  let pid: number | undefined;
  const launchedAt = Date.now();
  const launch = simulator.launch(bundleId, (raw) => {
    hasLaunched = true;
    pid = launchedPid(raw, bundleId) ?? pid;
    lines.add(appOutputLine(raw, tag, Date.now()));
  });
  // Once the app has quit, the screen is the home screen, not the app's.
  void launch.exited.then(() => screenshots.stop());
  onStatus?.(`Showing lines with [${tag}].`);
  const ending = new AbortController();
  let finished: Pick<Launched<T>, "result" | "ending">;
  try {
    const captured = capturing({
      simulator,
      bundleId,
      lines,
      screenshots,
      signal: anySignal(signal, ending.signal),
    });
    const ended: Ended = await Promise.race([
      launch.exited.then((exit) => ({ kind: "app-exited" as const, exit })),
      log.exited.then((exit) => ({ kind: "log-stopped" as const, exit })),
      captured.then(({ ending }) => ({ kind: "captured" as const, ending })),
    ]);
    if (ended.kind === "app-exited" && !hasLaunched && ended.exit.code !== 0) {
      ending.abort();
      await captured.catch(() => undefined);
      throw new Error(`Couldn't launch the app. ${exitDetail(ended.exit)}`);
    }
    if (ended.kind === "app-exited") ending.abort(new Error(appExitedText(ended.exit)));
    if (ended.kind === "log-stopped") ending.abort(new Error(logStoppedNote(ended.exit)));
    const { result } = await captured;
    await screenshots.takeEnd();
    if (ended.kind === "app-exited") onStatus?.(appExitedText(ended.exit));
    if (ended.kind === "log-stopped") lines.note(logStoppedNote(ended.exit));
    else await drainLog(hurry);
    finished = { result, ending: captureEnding(ended) };
  } finally {
    ending.abort();
    await screenshots.stop();
    await launch.stop(hurry);
    // The app may well have quit already.
    await simulator.terminate(bundleId).catch(() => undefined);
  }
  // Read only now: simctl names the process as it exits, which may be while it is being stopped.
  return { ...finished, pid, launchedAt };
}

/** How capture ended, as the race in `captureLaunch` saw it. */
type Ended =
  | { kind: "app-exited" | "log-stopped"; exit: ToolExit }
  | { kind: "captured"; ending: Captured<unknown>["ending"] };

function captureEnding(ended: Ended): CaptureEnding {
  if (ended.kind === "captured") return ended.ending;
  return ended.kind === "app-exited" ? "exited" : "stopped";
}

const launchedPid = (line: string, bundleId: string) => {
  const [, name, pid] = PID_LINE.exec(line.trim()) ?? [];
  return name === bundleId && pid !== undefined ? Number(pid) : undefined;
};

const appExitedText = (exit: ToolExit) => `The app exited. ${exitDetail(exit)}`.trim();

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
  const slowStart = timeoutSignal(LOG_READY_TIMEOUT_MS);
  const exit = await Promise.race([log.exited, ready, whenAborted(anySignal(signal, slowStart))]);
  if (signal?.aborted) {
    await log.stop();
    signal.throwIfAborted();
  }
  if (exit === undefined) return log;
  const failure = `Couldn't read the simulator's log. ${exitDetail(exit)}`.trim();
  throw new Error(adviseOnXcode("xcrun", exit.stderr) ?? failure);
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

/** A signal that aborts when the user stops or, with `seconds`, when the time is up. */
const endOfCapture = (signal: AbortSignal | undefined, seconds: number | undefined) =>
  anySignal(signal, seconds === undefined ? undefined : timeoutSignal(seconds * 1000));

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
    save: (folder: string, tag: Tag, end?: RunEnd) => {
      const full = `Kept the first ${MAX_RUN_LINES} lines and left out ${leftOut} more.`;
      return saveRun(folder, tag, lines, leftOut === 0 ? notes : [...notes, full], end);
    },
  };
}
