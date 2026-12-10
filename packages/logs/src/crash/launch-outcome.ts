import { asSentence, errorText, pathlessErrorText } from "../error-text.js";
import type { CrashSummary } from "../run-outcome.js";
import { atos } from "./atos.js";
import { diagnosticReportsFolder, type FoundReport, waitForCrashReport } from "./find-crash-report.js";
import { checkOptions, validLaunch } from "./launch-input.js";
import { type ProcessEnd, processEnd } from "./process-end.js";
import { summaryOf } from "./report-summary.js";
import { uncaughtExceptionReason } from "./uncaught-exception.js";

/** One launch of an app on a simulator, once its process has ended. */
export interface AppLaunch {
  udid: string;
  bundleId: string;
  /** The launched process, as `simctl launch` names it. */
  pid: number;
  /** The built `.app` on this Mac; its debug information names the crash's frames. */
  appPath: string;
  /** From launch to exit, in milliseconds since 1970. */
  launchedAt: number;
  exitedAt: number;
}

/**
 * A crash's report from the simulator, or why there is none. `summary` is the crash's facts (the short text for a
 * user or an agent is `crashSummary`), and `text` is the whole `.ips` file as the simulator wrote it, which names
 * paths on this Mac.
 */
export type LaunchCrashReport =
  | { kind: "found"; summary: CrashSummary; text: string }
  | { kind: "not-found"; reason: string };

/**
 * Whether a launched app crashed. `not-crashed` is said only when the simulator's log names a clean exit (status
 * 0), a force-quit, a voluntary exit, or SIGTERM after the caller quit the app; `unclear` means the log was read and
 * names no exit, or one that is neither that nor a crash signal, such as SIGKILL, a non-zero status or a SIGTERM the
 * caller didn't send; `unknown` means the check couldn't run or finish.
 */
export type LaunchOutcome =
  | { kind: "not-crashed" }
  | { kind: "crashed"; signal: string; report: LaunchCrashReport }
  | { kind: "unclear"; reason: string }
  | { kind: "unknown"; reason: string };

export interface LaunchOutcomeOptions {
  /** Ends the check early: as `unknown` while reading the log, or as a crash with no report while waiting for one. */
  signal?: AbortSignal | undefined;
  /** Told once, when the app crashed and its report is being waited for; what it throws is ignored. */
  onStatus?: ((text: string) => void) | undefined;
  /** The caller quit the app while it still ran, as with `simctl terminate`, so a SIGTERM exit was that quit; false unless given. */
  quitByCaller?: boolean | undefined;
  /** How long to wait for a crash's report to be written, in milliseconds; 60,000 unless given. */
  reportWaitMs?: number | undefined;
  /** Where the simulator writes crash reports; `~/Library/Logs/DiagnosticReports` unless given. */
  reportsFolder?: string | undefined;
}

// The simulator writes a crash report some seconds after the crash; it took 25 seconds on a real run.
const REPORT_WAIT_MS = 60_000;
// A SIGTERM the caller didn't send may be the app stopping itself as it fails.
const UNSENT_SIGTERM =
  "The simulator's log names an exit that is neither a crash nor a normal exit (signal SIGTERM).";
/** Why the crash wasn't checked when `signal` aborted first. */
export const STOPPED_BEFORE_CHECK = "The crash check was stopped before it finished.";

/**
 * Whether the launched app crashed, from how the simulator's log says its process ended, and for a crash its
 * report from `~/Library/Logs/DiagnosticReports`, summed up with frames named by `atos` against `appPath`.
 *
 * Rejects only for a `launch` or option that isn't valid, such as a `pid` that isn't a positive whole number or an
 * exit before the launch; a check that fails resolves as `unknown`.
 *
 * Timing: the log is read again for 2 seconds when the exit isn't in it yet, each read stopped after 15 seconds,
 * so that step takes at most 17. After a crash, the report is waited for up to `reportWaitMs`, and naming its
 * frames takes at most 10 seconds more.
 */
export async function launchOutcome(
  launch: AppLaunch,
  options: LaunchOutcomeOptions = {},
): Promise<LaunchOutcome> {
  const { signal } = options;
  const checked = validLaunch(launch);
  checkOptions(options);
  if (signal?.aborted) return { kind: "unknown", reason: STOPPED_BEFORE_CHECK };
  let end: ProcessEnd;
  try {
    end = await processEnd(checked, checked.pid, signal);
  } catch (error) {
    const reason = signal?.aborted
      ? STOPPED_BEFORE_CHECK
      : asSentence(`The simulator's log couldn't be read: ${errorText(error)}`);
    return { kind: "unknown", reason };
  }
  if (end.kind === "unknown") return { kind: "unclear", reason: end.reason };
  if (end.kind === "not-crashed") return end;
  if (end.kind === "terminated")
    return options.quitByCaller ? { kind: "not-crashed" } : { kind: "unclear", reason: UNSENT_SIGTERM };
  try {
    options.onStatus?.(`The app crashed (${end.signal}); waiting for its crash report…`);
  } catch {
    // The caller's own failure to show the status says nothing about the crash.
  }
  return { kind: "crashed", signal: end.signal, report: await crashReport(checked, options) };
}

async function crashReport(
  launch: AppLaunch,
  { signal, reportWaitMs = REPORT_WAIT_MS, reportsFolder = diagnosticReportsFolder() }: LaunchOutcomeOptions,
): Promise<LaunchCrashReport> {
  try {
    const found = await waitForCrashReport(reportsFolder, launch, { timeoutMs: reportWaitMs, signal });
    if (found.kind !== "found") return { kind: "not-found", reason: notFoundText(found, signal) };
    const symbolicate = (binary: string, loadAddress: number, address: number) =>
      atos(binary, loadAddress, address, signal);
    const [summary, reason] = await Promise.all([
      summaryOf(found.report.body, launch.appPath, symbolicate),
      uncaughtExceptionReason(launch, signal),
    ]);
    return { kind: "found", summary: withReason(summary, reason), text: found.report.text };
  } catch (error) {
    const reason = `The app crashed, but its crash report couldn't be looked for: ${pathlessErrorText(error)}`;
    return { kind: "not-found", reason: asSentence(reason) };
  }
}

/** The summary with an uncaught exception's reason as its `failure`, unless Swift's runtime already named one. */
function withReason(summary: CrashSummary, reason: string | undefined): CrashSummary {
  return summary.failure !== undefined || reason === undefined ? summary : { ...summary, failure: reason };
}

function notFoundText(
  found: Exclude<FoundReport, { kind: "found" }>,
  signal: AbortSignal | undefined,
): string {
  if (found.kind === "ambiguous")
    return `The app crashed, but ${found.count} crash reports match the launch, so none was picked.`;
  if (signal?.aborted) return "The app crashed, but the wait for its crash report was stopped.";
  const unreadable =
    found.unreadable === 0 ? "" : ` ${found.unreadable} of the app's reports couldn't be read.`;
  return `The app crashed, but no crash report was found.${unreadable}`;
}
