import { setTimeout as delay } from "node:timers/promises";
import { startTool, type ToolExit, type ToolProcess } from "@codual/runner";
import { exitDetail } from "../exit-detail.js";
import type { LogLine } from "../lines.js";
import { type Tag, tagPredicate } from "../tag.js";
import { timeoutSignal } from "../timeout-signal.js";
import { unifiedLogLine } from "../unified-log.js";
import { adviseOnXcode } from "../xcode-advice.js";
import { anySignal, whenAborted } from "./abort-signals.js";

// The unified log hands lines over a moment after they're logged; this waits for the last ones, however capturing ends.
const LOG_DRAIN_MS = 1_000;

// Hurrying ends the wait early; that is its purpose, not a failure.
export const drainLog = (hurry: AbortSignal | undefined) =>
  delay(LOG_DRAIN_MS, undefined, hurry === undefined ? {} : { signal: hurry }).catch(() => undefined);

export const logStoppedNote = (exit: ToolExit) =>
  `The unified log stopped early, so later Logger, os_log and NSLog lines are missing. ${exitDetail(exit)}`.trim();

const LOG_READY_TIMEOUT_MS = 10_000;

/** Simulator `udid`'s unified log lines holding the tag, debug level and up; resolves once the log is streaming. */
export async function startUnifiedLog(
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
