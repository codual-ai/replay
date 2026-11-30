import { z } from "zod";
import { parseJson } from "../json.js";
import { toolOutput } from "../tool-output.js";

const LOG_TIMEOUT_MS = 15_000;
const BUNDLE_ID = /^[\w.-]+$/;
// SpringBoard logs how each app process ended, such as `domain:signal(2) code:SIGTRAP(5)` for a crash.
const SIGNAL_EXIT = /status:<RBSProcessExitStatus\| domain:signal\(\d+\) code:(SIG[A-Z]+)\(\d+\)>/;
/** Signals an app dies of when it crashes, rather than when it is quit or killed. */
const CRASH_SIGNALS: ReadonlySet<string> = new Set([
  "SIGABRT",
  "SIGBUS",
  "SIGFPE",
  "SIGILL",
  "SIGSEGV",
  "SIGSYS",
  "SIGTRAP",
]);
const eventSchema = z.object({ eventMessage: z.string() });

/** How an app's process ended: from a crash signal, some other way, or the log doesn't say. */
export type ProcessEnd =
  | { kind: "crashed"; signal: string }
  | { kind: "not-crashed" }
  | { kind: "unknown"; reason: string };

/**
 * How process `pid` of app `bundleId` ended on simulator `udid`, read from the simulator's log since the launch.
 * Fails when the log can't be read, or once `signal` aborts.
 */
export async function processEnd(
  { udid, bundleId, launchedAt }: { udid: string; bundleId: string; launchedAt: number },
  pid: number,
  signal: AbortSignal | undefined,
): Promise<ProcessEnd> {
  if (!BUNDLE_ID.test(bundleId))
    return { kind: "unknown", reason: `the bundle id ${bundleId} can't go in a log query` };
  const predicate = `subsystem == "com.apple.FrontBoard" AND eventMessage CONTAINS "<${bundleId}>:${pid}] Process exited"`;
  const start = `@${Math.floor(launchedAt / 1000)}`;
  const args = ["simctl", "spawn", udid, "log", "show", "--style", "ndjson", "--start", start];
  const lines = await toolOutput("xcrun", [...args, "--predicate", predicate], {
    timeoutMs: LOG_TIMEOUT_MS,
    signal,
  });
  // The query matches only the process's exit, so any event is it.
  for (const line of lines) {
    const message = eventSchema.safeParse(parseJson(line)).data?.eventMessage;
    if (message === undefined) continue;
    const exitSignal = SIGNAL_EXIT.exec(message)?.[1];
    return exitSignal !== undefined && CRASH_SIGNALS.has(exitSignal)
      ? { kind: "crashed", signal: exitSignal }
      : { kind: "not-crashed" };
  }
  return { kind: "unknown", reason: "the simulator's log doesn't say how the app's process ended" };
}
