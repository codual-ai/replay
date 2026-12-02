import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { replaySubfolderInside } from "../debug-logs/project-file.js";
import { errorText, pathlessErrorText } from "../error-text.js";
import { CRASH_REPORT_NAME, type CrashSummary, type RunOutcome } from "../run-outcome.js";
import { atos } from "./atos.js";
import { crashSummary } from "./crash-summary.js";
import { diagnosticReportsFolder, type FoundReport, waitForCrashReport } from "./find-crash-report.js";
import { type ProcessEnd, processEnd } from "./process-end.js";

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

// The simulator writes a crash report some seconds after the crash; it took 25 seconds on a real run.
const REPORT_WAIT_MS = 60_000;

/**
 * Whether the app crashed, from how its process ended, and if so its crash report and summary. The run ends as
 * capturing saw it only when the simulator's log confirms a normal exit; a check that can't finish, such as once
 * `signal` aborts, ends it as unknown.
 */
export async function appOutcome(
  app: AppRun,
  { signal, onStatus }: { signal?: AbortSignal | undefined; onStatus?: ((text: string) => void) | undefined },
): Promise<AppOutcome> {
  const unchecked = unknown("Replay was stopped before checking for a crash");
  if (signal?.aborted) return unchecked;
  if (app.pid === undefined) return unknown("simctl didn't name the app's process");
  let end: ProcessEnd;
  try {
    end = await processEnd(app, app.pid, signal);
  } catch (error) {
    return signal?.aborted ? unchecked : unknown(`couldn't read the simulator's log: ${errorText(error)}`);
  }
  if (end.kind === "unknown") return decided({ kind: "unclear", reason: end.reason });
  // The one place a run is said not to have crashed.
  if (end.kind === "not-crashed") return decided({ kind: app.ending });
  onStatus?.(`The app crashed (${end.signal}); waiting for its crash report…`);
  try {
    const found = await waitForCrashReport(
      diagnosticReportsFolder(),
      { ...app, pid: app.pid },
      {
        timeoutMs: REPORT_WAIT_MS,
        signal,
      },
    );
    if (found.kind !== "found") return notFound(end.signal, notFoundText(found, signal));
    const symbolicate = (binary: string, loadAddress: number, address: number) =>
      atos(binary, loadAddress, address, signal);
    const summary = await crashSummary(found.report.body, app.appPath, symbolicate);
    return { kind: "report-found", signal: end.signal, summary, text: found.report.text };
  } catch (error) {
    return notFound(
      end.signal,
      `The app crashed, but Replay couldn't look for its crash report: ${pathlessErrorText(error)}`,
    );
  }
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

const notFound = (signal: string, reason: string) =>
  decided({ kind: "crashed", signal, report: { kind: "not-found", reason } });

function notFoundText(
  found: Exclude<FoundReport, { kind: "found" }>,
  signal: AbortSignal | undefined,
): string {
  if (found.kind === "ambiguous")
    return `The app crashed, but ${found.count} crash reports match the run, so none was saved.`;
  if (signal?.aborted) return "Replay stopped waiting for the crash report.";
  const unreadable =
    found.unreadable === 0 ? "" : ` ${found.unreadable} of the app's reports couldn't be read.`;
  return `The app crashed, but no crash report was found.${unreadable}`;
}
