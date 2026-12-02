import { z } from "zod";

/** What a crash report says: the exception, the app's own top frames on the crashed thread, and when. */
const crashSummarySchema = z.object({
  exception: z.string(),
  frames: z.array(z.string()),
  time: z.string(),
});
export type CrashSummary = z.infer<typeof crashSummarySchema>;

/** Whether the simulator's crash report for the crash was saved with the run, or why not. */
const crashReportSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("saved"), summary: crashSummarySchema }),
  z.object({ kind: z.literal("not-saved"), summary: crashSummarySchema, reason: z.string() }),
  z.object({ kind: z.literal("not-found"), reason: z.string() }),
]);
export type CrashReport = z.infer<typeof crashReportSchema>;

/**
 * How a launched app's run ended: it quit, it crashed from `signal`, Replay stopped it, the time ran out, Replay
 * couldn't check whether it crashed, or checked and couldn't tell.
 */
export const runOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("exited") }),
  z.object({ kind: z.literal("crashed"), signal: z.string(), report: crashReportSchema }),
  z.object({ kind: z.literal("stopped") }),
  z.object({ kind: z.literal("timed-out") }),
  z.object({ kind: z.literal("unknown"), reason: z.string() }),
  z.object({ kind: z.literal("unclear"), reason: z.string() }),
]);
export type RunOutcome = z.infer<typeof runOutcomeSchema>;

export const CRASH_REPORT_NAME = "crash.ips";

/** Where a run's crash report is saved, relative to the app's folder. */
export const crashReportFile = (id: number) => `.replay/runs/${id}/${CRASH_REPORT_NAME}`;

/**
 * The line saying how the run ended, when that is news: `The app crashed: EXC_BAD_ACCESS in CartView.total
 * (CartView.swift:42). Crash report saved with run 9.`, `Crash not checked. …`,
 * or `Couldn't tell whether the app crashed. …`, each followed by the reason, a sentence of its own.
 */
export function outcomeLine(id: number, outcome: RunOutcome | undefined): string | undefined {
  if (outcome?.kind === "unknown") return `Crash not checked. ${outcome.reason}`;
  if (outcome?.kind === "unclear") return `Couldn't tell whether the app crashed. ${outcome.reason}`;
  if (outcome?.kind !== "crashed") return undefined;
  const { report } = outcome;
  if (report.kind === "not-found") return report.reason;
  // The reason a report wasn't saved is in the run's notes.
  const saved =
    report.kind === "saved" ? `Crash report saved with run ${id}.` : "The crash report wasn't saved.";
  return `${crashLine(report.summary)} ${saved}`;
}

/** A crash in one line: `The app crashed: EXC_BAD_ACCESS in CartView.total (CartView.swift:42).` */
export function crashLine({ exception, frames: [topFrame] }: CrashSummary): string {
  return `The app crashed: ${exception}${topFrame === undefined ? "" : ` in ${topFrame}`}.`;
}

/** How the run ended for the agent: the line above, then a crash's signal, time, the app's top frames and report. */
export function outcomeDetails(id: number, outcome: RunOutcome | undefined): string[] {
  const line = outcomeLine(id, outcome);
  if (line === undefined) return [];
  if (outcome?.kind !== "crashed") return [line];
  const { report, signal } = outcome;
  if (report.kind === "not-found") return [line, `Signal: ${signal}.`];
  const where = report.kind === "saved" ? ` Report: ${crashReportFile(id)}.` : "";
  return [
    line,
    `Signal: ${signal}, at ${report.summary.time}.${where}`,
    ...report.summary.frames.map((frame) => `  at ${frame}`),
  ];
}
