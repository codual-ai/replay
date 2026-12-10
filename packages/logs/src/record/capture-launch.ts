import type { Simulator, ToolExit, ToolProcess } from "@codual/runner";
import { appOutputLine } from "../app-output.js";
import type { AppRun, CaptureEnding } from "../crash/app-outcome.js";
import { exitDetail } from "../exit-detail.js";
import type { RunScreenshots } from "../screenshots/run-screenshots.js";
import type { Tag } from "../tag.js";
import { anySignal } from "./abort-signals.js";
import type { Collector } from "./collect-lines.js";
import type { RecordOptions } from "./record-options.js";
import { drainLog, logStoppedNote } from "./unified-log-stream.js";

/** While the app runs: what to do, until done or the context's signal aborts; then what it returned, and why it ended. */
export type Capturing<T> = (context: CaptureContext) => Promise<Captured<T>>;

export interface Captured<T> {
  result: T;
  ending: Exclude<CaptureEnding, "exited">;
}

export interface CaptureContext {
  simulator: Simulator;
  bundleId: string;
  /** Aborts when the user stops, the app exits or the unified log stops. */
  signal: AbortSignal;
  lines: Collector;
  screenshots: RunScreenshots;
}

interface Capture {
  simulator: Simulator;
  bundleId: string;
  /** Variables added to the app's environment. */
  environment: Readonly<Record<string, string>>;
  tag: Tag;
  log: ToolProcess;
  lines: Collector;
  screenshots: RunScreenshots;
  /** Runs once capturing ended on its own (not the app exiting, nor the user stopping), before the app is quit. */
  beforeQuit?: ((signal: AbortSignal) => Promise<void>) | undefined;
}

/** What capturing returned, and the app's process and how its run ended, once the app has quit. */
export type Launched<T> = { result: T } & Pick<AppRun, "pid" | "launchedAt" | "ending" | "quitByReplay">;

/**
 * Launches the app with its output captured while `capturing` runs; the app exiting or the log stopping aborts it.
 * Takes the end screenshot while the app still runs, runs `beforeQuit` when capturing ended on its own, then quits it.
 */
export async function captureLaunch<T>(
  { simulator, bundleId, environment, tag, log, lines, screenshots, beforeQuit }: Capture,
  capturing: Capturing<T>,
  { signal, hurry, onStatus }: RecordOptions,
): Promise<Launched<T>> {
  // Any output means the app did launch. simctl's own line naming the app's process, `<bundle id>: <pid>`, comes
  // once its output is flushed, often only as it exits, so after the app's lines.
  let hasLaunched = false;
  let pid: number | undefined;
  const launchedAt = Date.now();
  const launch = simulator.launch(
    bundleId,
    (raw) => {
      hasLaunched = true;
      pid = launchedPid(raw, bundleId) ?? pid;
      lines.add(appOutputLine(raw, tag, Date.now()));
    },
    { environment },
  );
  let hasExited = false;
  void launch.exited.then(() => {
    hasExited = true;
    // Once the app has quit, the screen is the home screen, not the app's.
    void screenshots.stop();
  });
  onStatus?.(`Showing lines with [${tag}].`);
  const ending = new AbortController();
  let finished: Pick<Launched<T>, "result" | "ending">;
  let quitByReplay = false;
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
    if (beforeQuit !== undefined && ended.kind === "captured" && !signal?.aborted) {
      // Whatever beforeQuit does to the screen isn't the app's.
      await screenshots.stop();
      await beforeQuit(anySignal(signal, hurry));
    }
    if (ended.kind === "app-exited") onStatus?.(appExitedText(ended.exit));
    if (ended.kind === "log-stopped") lines.note(logStoppedNote(ended.exit));
    else await drainLog(hurry);
    finished = { result, ending: captureEnding(ended) };
  } finally {
    ending.abort();
    await screenshots.stop();
    // Stopping the launch quits the app with SIGTERM; read just before, so it was Replay's quit only if it still ran.
    quitByReplay = !hasExited;
    await launch.stop(hurry);
    // The app may well have quit already.
    await simulator.terminate(bundleId).catch(() => undefined);
  }
  // Read only now: simctl names the process as it exits, which may be while it is being stopped.
  return { ...finished, pid, launchedAt, quitByReplay };
}

/** How capture ended, as the race in `captureLaunch` saw it. */
type Ended =
  | { kind: "app-exited" | "log-stopped"; exit: ToolExit }
  | { kind: "captured"; ending: Captured<unknown>["ending"] };

function captureEnding(ended: Ended): CaptureEnding {
  if (ended.kind === "captured") return ended.ending;
  return ended.kind === "app-exited" ? "exited" : "stopped";
}

const PID_LINE = /^(\S+): (\d+)$/;

const launchedPid = (line: string, bundleId: string) => {
  const [, name, pid] = PID_LINE.exec(line.trim()) ?? [];
  return name === bundleId && pid !== undefined ? Number(pid) : undefined;
};

const appExitedText = (exit: ToolExit) => `The app exited. ${exitDetail(exit)}`.trim();
