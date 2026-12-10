import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { parseJson } from "../json.js";
import { toolOutput } from "../tool-output.js";

/**
 * How an app's process ended: from a crash signal, a recognised normal exit, SIGTERM, or the log doesn't say. SIGTERM
 * is what quitting an app sends on newer systems, such as iOS 27, but an app can also send it to itself as it fails.
 */
export type ProcessEnd =
  | { kind: "crashed"; signal: string }
  | { kind: "not-crashed" }
  | { kind: "terminated" }
  | { kind: "unknown"; reason: string };

const UNSAID: ProcessEnd = {
  kind: "unknown",
  reason: "The simulator's log doesn't say how the app's process ended.",
};

const LOG_TIMEOUT_MS = 15_000;
// The log is read just after the process ends, and the simulator can log its exit a moment later.
const EXIT_WAIT_MS = 2_000;
const EXIT_POLL_MS = 500;

/**
 * How process `pid` of app `bundleId` ended on simulator `udid`, read from the simulator's log since the launch.
 * Fails when the log can't be read, or once `signal` aborts. `bundleId` and `pid` go in the log query as they are,
 * so the caller checks them first.
 */
export async function processEnd(
  { udid, bundleId, launchedAt }: { udid: string; bundleId: string; launchedAt: number },
  pid: number,
  signal: AbortSignal | undefined,
): Promise<ProcessEnd> {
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

const eventSchema = z.object({ eventMessage: z.string() });

/** The process's exit message: the query matches only the exit, so any event is it. */
function exitMessage(lines: readonly string[]): string | undefined {
  for (const line of lines) {
    const message = eventSchema.safeParse(parseJson(line)).data?.eventMessage;
    if (message !== undefined) return message;
  }
  return undefined;
}

// SpringBoard logs how each app process ended, such as `domain:signal(2) code:SIGTRAP(5)` for a crash,
// `domain:frontboard(10) code:force-quit(0xfbfbfbfb)` or `domain:signal(2) code:SIGTERM(15)` when quit, or
// `domain:exit(1) code:0` on a normal exit; a redacted status reads `<private>`, and an app that quits on its own may
// log `<RBSProcessExitContext| voluntary>` with no status.
const EXIT_STATUS = /status:<RBSProcessExitStatus\| domain:(\w+)\(\d+\) code:([\w-]+)(?:\(\w+\))?>/;

/**
 * Crashed for a crash signal, not crashed for a known normal exit or an explicitly voluntary one, terminated for
 * SIGTERM, and unknown for anything else.
 */
function endFrom(message: string): ProcessEnd {
  const [, domain, code] = EXIT_STATUS.exec(message) ?? [];
  if (domain === undefined || code === undefined)
    return isVoluntaryExit(message) ? { kind: "not-crashed" } : UNSAID;
  if (isCrash(domain, code)) return { kind: "crashed", signal: code };
  if (isSigterm(domain, code)) return { kind: "terminated" };
  if (isNormalExit(domain, code)) return { kind: "not-crashed" };
  return {
    kind: "unknown",
    reason: `The simulator's log names an exit that is neither a crash nor a normal exit (${domain} ${code}).`,
  };
}

const VOLUNTARY = "<RBSProcessExitContext| voluntary>";
const isVoluntaryExit = (message: string) => message.includes(VOLUNTARY);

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
const isCrash = (domain: string, code: string) => domain === "signal" && CRASH_SIGNALS.has(code);
const isSigterm = (domain: string, code: string) => domain === "signal" && code === "SIGTERM";

/** Exits, as `domain:code`, that mean the app wasn't a crash: it exited cleanly, or was quit. */
const NORMAL_EXITS: ReadonlySet<string> = new Set(["exit:0", "frontboard:force-quit"]);
const isNormalExit = (domain: string, code: string) => NORMAL_EXITS.has(`${domain}:${code}`);
