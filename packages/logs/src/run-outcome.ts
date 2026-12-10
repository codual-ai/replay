import { z } from "zod";

/**
 * What a crash report says: the exception, what stopped the app (`failure`, when known: what Swift's runtime said,
 * such as `Index out of range`, or an uncaught exception's reason from the simulator's log, such as `Error: boom`),
 * the library function it crashed inside (`crashedInside`, such as `SwiftUICore: ForEachState.item(at:offset:)`,
 * when it crashed outside its own code), the app's own top frames on the crashed thread, and when.
 */
const crashSummarySchema = z.object({
  exception: z.string(),
  failure: z.string().optional(),
  crashedInside: z.string().optional(),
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
const crashReportFile = (id: number) => `.replay/runs/${id}/${CRASH_REPORT_NAME}`;

/**
 * The line saying how the run ended, when that is news: `The app crashed: EXC_BAD_ACCESS at CartView.total
 * (CartView.swift:42). Crash report saved with run 9.`, `Crash not checked. …`,
 * or `Couldn't tell whether the app crashed. …`, each followed by the reason, a sentence of its own.
 */
export function outcomeLine(id: number, outcome: RunOutcome | undefined): string | undefined {
  if (outcome?.kind === "unknown" || outcome?.kind === "unclear") return undecidedLine(outcome);
  if (outcome?.kind !== "crashed") return undefined;
  const { report } = outcome;
  if (report.kind === "not-found") return report.reason;
  // The reason a report wasn't saved is in the run's notes.
  const saved =
    report.kind === "saved" ? `Crash report saved with run ${id}.` : "The crash report wasn't saved.";
  return `${crashLine(report.summary)} ${saved}`;
}

/** A check that didn't settle whether the app crashed, in one line ending with its reason. */
export function undecidedLine({ kind, reason }: { kind: "unknown" | "unclear"; reason: string }): string {
  return `${kind === "unknown" ? "Crash not checked." : "Couldn't tell whether the app crashed."} ${reason}`;
}

// The end of a frame that names its source's line, as in `(CartView.swift:42)`.
const ENDS_WITH_LINE = /:\d+\)$/;

/**
 * A crash in one line, at the app's first frame that names its source's line: `The app crashed: Index out of range
 * at CartView.total (CartView.swift:42).` With no such frame, it names the top frame: `… in CartView.total.`
 */
export function crashLine({ exception, failure, frames }: CrashSummary): string {
  const what = failure ?? exception;
  const lineFrame = frames.find((frame) => ENDS_WITH_LINE.test(frame));
  if (lineFrame !== undefined) return `The app crashed: ${what} at ${lineFrame}.`;
  const [topFrame] = frames;
  return `The app crashed: ${what}${topFrame === undefined ? "" : ` in ${topFrame}`}.`;
}

/** How the run ended for the agent: the line above, then a crash's signal, time, the app's top frames and report. */
export function outcomeDetails(id: number, outcome: RunOutcome | undefined): string[] {
  const line = outcomeLine(id, outcome);
  if (line === undefined) return [];
  if (outcome?.kind !== "crashed") return [line];
  const { report, signal } = outcome;
  if (report.kind === "not-found") return [line, signalLine(signal)];
  const where = report.kind === "saved" ? ` Report: ${crashReportFile(id)}.` : "";
  return [line, `${signalLine(signal, report.summary.time)}${where}`, ...frameLines(report.summary)];
}

/** `Signal: SIGSEGV, at 2026-11-29 12:00:00 -0800.`, or the signal alone when no report gave the time. */
export const signalLine = (signal: string, time?: string) =>
  `Signal: ${signal}${time === undefined ? "" : `, at ${time}`}.`;

/** The library function the app crashed inside, when it did, then the app's top frames, one to a line. */
export const frameLines = ({ crashedInside, frames }: CrashSummary) => [
  ...(crashedInside === undefined ? [] : [`  inside ${crashedInside}`]),
  ...frames.map((frame) => `  at ${frame}`),
];
