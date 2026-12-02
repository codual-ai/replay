import { z } from "zod";
import { asSentence, errorText, pathlessErrorText } from "../error-text.js";
import type { CrashSummary } from "../run-outcome.js";
import { atos } from "./atos.js";
import { crashSummary } from "./crash-summary.js";
import { diagnosticReportsFolder, type FoundReport, waitForCrashReport } from "./find-crash-report.js";
import { type ProcessEnd, processEnd } from "./process-end.js";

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
 * A crash's report from the simulator, or why there is none. `text` is the whole `.ips` file as the simulator wrote
 * it, which names paths on this Mac.
 */
export type LaunchCrashReport =
  | { kind: "found"; summary: CrashSummary; text: string }
  | { kind: "not-found"; reason: string };

/**
 * Whether a launched app crashed. `not-crashed` is said only when the simulator's log names a clean exit (status
 * 0), a force-quit or a voluntary exit; `unclear` means the log was read and names no exit, or one that is neither
 * that nor a crash signal, such as SIGKILL or a non-zero status; `unknown` means the check couldn't run or finish.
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
  /** How long to wait for a crash's report to be written, in milliseconds; 60,000 unless given. */
  reportWaitMs?: number | undefined;
  /** Where the simulator writes crash reports; `~/Library/Logs/DiagnosticReports` unless given. */
  reportsFolder?: string | undefined;
}

// The simulator writes a crash report some seconds after the crash; it took 25 seconds on a real run.
const REPORT_WAIT_MS = 60_000;
/** Why the crash wasn't checked when `signal` aborted first. */
export const STOPPED_BEFORE_CHECK = "The crash check was stopped before it finished.";
// The latest time a Date can hold.
const MAX_TIME_MS = 8.64e15;
const time = z.number().nonnegative().max(MAX_TIME_MS);
// The udid is an argument to simctl, and the bundle id and pid go inside a log query: none may carry syntax.
const launchSchema: z.ZodType<AppLaunch> = z
  .object({
    udid: z.string().regex(/^\w[\w-]*$/),
    bundleId: z.string().regex(/^[\w.-]+$/),
    pid: z.number().int().positive(),
    appPath: z.string().min(1),
    launchedAt: time,
    exitedAt: time,
  })
  .refine((launch) => launch.launchedAt <= launch.exitedAt, { path: ["exitedAt"] });
// A wait that isn't a number would never end.
const optionsSchema = z.object({
  reportWaitMs: z.number().nonnegative().optional(),
  reportsFolder: z.string().min(1).optional(),
});

/**
 * Whether the launched app crashed, from how the simulator's log says its process ended, and for a crash its
 * report from `~/Library/Logs/DiagnosticReports`, summed up with frames named by `atos` against `appPath`.
 *
 * Rejects only for a `launch` or option that isn't valid, such as a `pid` that isn't a positive whole number, an
 * exit before the launch or a `reportWaitMs` that isn't a number; a check that fails resolves as `unknown`. The log is read again for 2 seconds when the exit
 * isn't in it yet, each read stopped after 15 seconds, so that step takes at most 17. After a crash, the report is
 * waited for up to `reportWaitMs`, and naming its frames takes at most 10 seconds more.
 */
export async function launchOutcome(
  launch: AppLaunch,
  options: LaunchOutcomeOptions = {},
): Promise<LaunchOutcome> {
  const { signal } = options;
  const checked = valid(launchSchema, launch, "launch's");
  valid(optionsSchema, options, "options'");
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
  try {
    options.onStatus?.(`The app crashed (${end.signal}); waiting for its crash report…`);
  } catch {
    // The caller's own failure to show the status says nothing about the crash.
  }
  return { kind: "crashed", signal: end.signal, report: await crashReport(checked, options) };
}

/** The value as `schema` reads it, or an error naming the first field of `owner` that isn't valid. */
function valid<T>(schema: z.ZodType<T>, value: unknown, owner: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path.join(".") || "value";
  throw new Error(`The crash can't be checked: the ${owner} ${field} isn't valid.`);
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
    const summary = await crashSummary(found.report.body, launch.appPath, symbolicate);
    return { kind: "found", summary, text: found.report.text };
  } catch (error) {
    const reason = `The app crashed, but its crash report couldn't be looked for: ${pathlessErrorText(error)}`;
    return { kind: "not-found", reason: asSentence(reason) };
  }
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
