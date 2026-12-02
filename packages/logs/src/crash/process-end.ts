import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { parseJson } from "../json.js";
import { toolOutput } from "../tool-output.js";

const LOG_TIMEOUT_MS = 15_000;
// The log is read just after the process ends, and the simulator can log its exit a moment later.
const EXIT_WAIT_MS = 2_000;
const EXIT_POLL_MS = 500;
const BUNDLE_ID = /^[\w.-]+$/;
// SpringBoard logs how each app process ended, such as `domain:signal(2) code:SIGTRAP(5)` for a crash, or
// `domain:frontboard(10) code:force-quit(0xfbfbfbfb)` when quit, or `domain:exit(1) code:0` on a normal exit; a
// redacted status reads `<private>`, and an app that quits on its own may log `<RBSProcessExitContext| voluntary>` with no status.
const VOLUNTARY = "<RBSProcessExitContext| voluntary>";
const EXIT_STATUS = /status:<RBSProcessExitStatus\| domain:(\w+)\(\d+\) code:([\w-]+)(?:\(\w+\))?>/;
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
/** Exits, as `domain:code`, that mean the app wasn't a crash: it exited cleanly, or was quit. */
const NORMAL_EXITS: ReadonlySet<string> = new Set(["exit:0", "frontboard:force-quit"]);
const eventSchema = z.object({ eventMessage: z.string() });
const UNSAID: ProcessEnd = {
  kind: "unknown",
  reason: "the simulator's log doesn't say how the app's process ended",
};

/** How an app's process ended: from a crash signal, a recognised normal exit, or the log doesn't say. */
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
  const deadline = Date.now() + EXIT_WAIT_MS;
  for (;;) {
    const lines = await toolOutput("xcrun", [...args, "--predicate", predicate], {
      timeoutMs: LOG_TIMEOUT_MS,
      signal,
    });
    const message = exitMessage(lines);
    if (message !== undefined) return endFrom(message);
    if (Date.now() >= deadline) return UNSAID;
    await delay(EXIT_POLL_MS, undefined, signal === undefined ? {} : { signal });
  }
}

/** The process's exit message: the query matches only the exit, so any event is it. */
function exitMessage(lines: readonly string[]): string | undefined {
  for (const line of lines) {
    const message = eventSchema.safeParse(parseJson(line)).data?.eventMessage;
    if (message !== undefined) return message;
  }
  return undefined;
}

/**
 * Crashed for a crash signal, not crashed for a known normal exit or an explicitly voluntary one, and unknown for
 * anything else.
 */
function endFrom(message: string): ProcessEnd {
  const [, domain, code] = EXIT_STATUS.exec(message) ?? [];
  if (domain === undefined || code === undefined)
    return message.includes(VOLUNTARY) ? { kind: "not-crashed" } : UNSAID;
  if (domain === "signal" && CRASH_SIGNALS.has(code)) return { kind: "crashed", signal: code };
  if (NORMAL_EXITS.has(`${domain}:${code}`)) return { kind: "not-crashed" };
  return {
    kind: "unknown",
    reason: `the simulator's log names an exit Replay doesn't know: ${domain} ${code}`,
  };
}
