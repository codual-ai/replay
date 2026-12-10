import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { replaySubfolderInside } from "../debug-logs/project-file.js";
import { errorText, pathlessErrorText } from "../error-text.js";
import { CRASH_REPORT_NAME, type CrashSummary, type RunOutcome } from "../run-outcome.js";
import {
  type LaunchOutcome,
  type LaunchOutcomeOptions,
  launchOutcome,
  STOPPED_BEFORE_CHECK,
} from "./launch-outcome.js";

/** How capturing saw a launched app's run end: the app quit, Replay stopped it, or the time ran out. */
export type CaptureEnding = "exited" | "stopped" | "timed-out";

/** A launched app's run, once the app has quit. */
export interface AppRun {
  udid: string;
  bundleId: string;
  /** The built app on this Mac. */
  appPath: string;
  pid: number | undefined;
  launchedAt: number;
  exitedAt: number;
  ending: CaptureEnding;
  /** The app still ran when Replay quit it, so a SIGTERM exit was Replay's quit. */
  quitByReplay: boolean;
}

/** How the run ended, or a crash whose report was found and still has to be saved with the run. */
type AppOutcome =
  | { kind: "decided"; outcome: RunOutcome }
  | { kind: "report-found"; signal: string; summary: CrashSummary; text: string };

/** What goes in the run's header once its number is known: how it ended, and what went wrong saving its report. */
interface SavedOutcome {
  outcome: RunOutcome;
  notes: string[];
}

/**
 * Whether the app crashed, and if so its crash report and summary. The run ends as capturing saw it only when the
 * app is known not to have crashed; a check that can't finish, such as once `signal` aborts, ends it as unknown.
 */
export async function appOutcome(app: AppRun, options: LaunchOutcomeOptions): Promise<AppOutcome> {
  if (options.signal?.aborted) return unknown(STOPPED_BEFORE_CHECK);
  if (app.pid === undefined) return unknown("simctl didn't name the app's process.");
  let outcome: LaunchOutcome;
  try {
    outcome = await launchOutcome({ ...app, pid: app.pid }, { ...options, quitByCaller: app.quitByReplay });
  } catch (error) {
    return unknown(errorText(error));
  }
  // The one place a run is said not to have crashed.
  if (outcome.kind === "not-crashed") return decided({ kind: app.ending });
  if (outcome.kind !== "crashed") return decided(outcome);
  const { signal, report } = outcome;
  if (report.kind === "not-found") return decided({ kind: "crashed", signal, report });
  return { kind: "report-found", signal, summary: report.summary, text: report.text };
}

/**
 * The outcome for run `id`, saving a found crash report as `.replay/runs/<id>/crash.ips` first, and removing one an
 * earlier run of this number left; a report that can't be saved is said so, in the outcome and a note.
 */
export async function savedOutcome(folder: string, id: number, found: AppOutcome): Promise<SavedOutcome> {
  try {
    await saveCrashReport(folder, id, found.kind === "report-found" ? found.text : undefined);
  } catch (error) {
    const reason = `Couldn't save the crash report: ${pathlessErrorText(error)}`;
    if (found.kind === "decided") return { outcome: found.outcome, notes: [reason] };
    const report = { kind: "not-saved", summary: found.summary, reason } as const;
    return { outcome: { kind: "crashed", signal: found.signal, report }, notes: [reason] };
  }
  if (found.kind === "decided") return { outcome: found.outcome, notes: [] };
  const report = { kind: "saved", summary: found.summary } as const;
  return { outcome: { kind: "crashed", signal: found.signal, report }, notes: [] };
}

async function saveCrashReport(folder: string, id: number, text: string | undefined): Promise<void> {
  const runFolder = await replaySubfolderInside(folder, path.join("runs", String(id)));
  const file = path.join(runFolder, CRASH_REPORT_NAME);
  // A link left in its place would have the report written wherever it points.
  await rm(file, { force: true });
  if (text !== undefined) await writeFile(file, text, { flag: "wx" });
}

const decided = (outcome: RunOutcome): AppOutcome => ({ kind: "decided", outcome });

const unknown = (reason: string) => decided({ kind: "unknown", reason });
