import type { EventComparison, EventCount } from "../analytics/compare-events.js";
import { oneLine as eventOneLine } from "../analytics/events-text.js";
import { withoutControlCharacters } from "../lines.js";
import type { RunHeader } from "../runs.js";
import { MOMENT_TEXT, type Moment } from "../screenshots/run-screenshots.js";
import type { ComparisonImage } from "./compare-image.js";
import type { RunComparison } from "./compare-runs.js";

export interface CompareTextOptions {
  /** Lists the unchanged lines too, not only their count. */
  showAll?: boolean;
}

/** `2 lines changed · 1 new · 0 gone · 5 unchanged`. */
function comparisonSummary({ lines }: RunComparison): string {
  const changed = lines.changed.length;
  return [
    `${changed} ${changed === 1 ? "line" : "lines"} changed`,
    `${lines.onlyAfter.length} new`,
    `${lines.onlyBefore.length} gone`,
    `${lines.unchanged.length} unchanged`,
  ].join(" · ");
}

/** The comparison for the terminal: a heading, then each group of lines under its own title. */
export function comparisonText(
  comparison: RunComparison,
  { showAll = false }: CompareTextOptions = {},
): string {
  const { before, after, lines } = comparison;
  return [
    heading(comparison),
    comparisonSummary(comparison),
    ...crashText(comparison),
    imageText(comparison),
    ...section(
      "Changed:",
      lines.changed.map((line) => `${line.label} ${line.before.value} → ${line.after.value}`),
    ),
    ...section(
      `Only in run ${before.id}:`,
      lines.onlyBefore.map(({ text }) => text),
    ),
    ...section(
      `Only in run ${after.id}:`,
      lines.onlyAfter.map(({ text }) => text),
    ),
    ...(showAll
      ? section(
          "Unchanged:",
          lines.unchanged.map(({ text }) => text),
        )
      : unchangedCount(lines.unchanged.length)),
    ...eventsText(comparison, showAll),
  ].join("\n");
}

/** Events grouped as lines are: counts that changed, names only in one run, and the unchanged ones on request. */
function eventCountGroups({ counts }: EventComparison) {
  return {
    changed: counts.filter(({ before, after }) => before > 0 && after > 0 && before !== after),
    onlyBefore: counts.filter(({ after }) => after === 0),
    onlyAfter: counts.filter(({ before }) => before === 0),
    unchanged: counts.filter(({ before, after }) => before === after),
  };
}

type EventGroups = ReturnType<typeof eventCountGroups>;

/** `Events: 1 changed · 0 new · 1 gone · 3 unchanged`. */
const eventsSummary = (groups: EventGroups) =>
  [
    `${groups.changed.length} changed`,
    `${groups.onlyAfter.length} new`,
    `${groups.onlyBefore.length} gone`,
    `${groups.unchanged.length} unchanged`,
  ].join(" · ");

const times = (count: number) => `×${count}`;

/** An event's name as the app sent it, safe for the terminal and on one line. */
const shownName = ({ name }: EventCount) => withoutControlCharacters(eventOneLine(name));

const unchangedEvents = (count: number) =>
  count === 0 ? [] : ["", `${count} ${count === 1 ? "event" : "events"} unchanged; --all lists them.`];

function eventsText({ before, after, events }: RunComparison, showAll: boolean): string[] {
  if (events === undefined) return [];
  const groups = eventCountGroups(events);
  const counted = (list: readonly EventCount[], side: "before" | "after") =>
    list.map((count) => `${shownName(count)} ${times(count[side])}`);
  return [
    "",
    `Events: ${eventsSummary(groups)}`,
    ...events.notes.map((note) => `  ${note}`),
    ...section(
      "Events changed:",
      groups.changed.map((count) => `${shownName(count)} ${times(count.before)} → ${times(count.after)}`),
    ),
    ...section(`Events only in run ${before.id}:`, counted(groups.onlyBefore, "before")),
    ...section(`Events only in run ${after.id}:`, counted(groups.onlyAfter, "after")),
    ...(showAll
      ? section("Events unchanged:", counted(groups.unchanged, "after"))
      : unchangedEvents(groups.unchanged.length)),
  ];
}

/** The markdown's events part takes at most this many characters, so the lines' table still shows. */
const MAX_EVENTS_MARKDOWN_LENGTH = 5_000;

function eventsMarkdown({ events }: RunComparison, showAll: boolean): string[] {
  if (events === undefined) return [];
  const groups = eventCountGroups(events);
  const top = ["", `**Events** · ${eventsSummary(groups)}`];
  const notes = itemsThatFit(
    events.notes.map((note) => `> ${codeSpan(shortened(oneLine(note)))}`),
    MAX_EVENTS_MARKDOWN_LENGTH / 4,
  );
  const rows = [
    ...groups.changed.map((count) => row(shownName(count), times(count.before), times(count.after))),
    ...groups.onlyAfter.map((count) => row(shownName(count), undefined, times(count.after))),
    ...groups.onlyBefore.map((count) => row(shownName(count), times(count.before), undefined)),
    ...(showAll
      ? groups.unchanged.map((count) => row(shownName(count), times(count.before), times(count.after)))
      : []),
  ];
  if (rows.length === 0) return [...top, ...notes, "", "No event count changed."];
  const table = ["| Event | Before | After |", "| --- | --- | --- |"];
  const budget =
    MAX_EVENTS_MARKDOWN_LENGTH - HIDDEN_NOTE_LENGTH - [...top, ...notes, ...table].join("\n").length;
  const shown = itemsThatFit(rows, budget);
  const hiddenRows = hiddenNote(rows.length - shown.length, "events");
  return [...top, ...notes, "", ...table, ...shown, ...(hiddenRows.length === 0 ? [] : ["", ...hiddenRows])];
}

/** The markdown stays under about this many characters, well inside a pull request description. */
const MAX_MARKDOWN_LENGTH = 20_000;
/** Warnings take at most this share of it, so the table still shows. */
const MAX_WARNINGS_LENGTH = 5_000;
const HIDDEN_NOTE_LENGTH = 40;

/** The comparison as markdown for a pull request: a summary, then a table of what changed, trimmed to fit. */
export function comparisonMarkdown(
  comparison: RunComparison,
  { showAll = false }: CompareTextOptions = {},
): string {
  const { lines } = comparison;
  const quoted = comparison.warnings.map((warning) => `> ${codeSpan(shortened(oneLine(warning)))}`);
  const warnings = itemsThatFit(quoted, MAX_WARNINGS_LENGTH);
  const top = [
    `**${escapeMarkdown(heading(comparison))}** · ${comparisonSummary(comparison)}`,
    ...crashText(comparison).map(escapeMarkdown),
    imageMarkdown(comparison),
    ...warnings,
    ...hiddenNote(quoted.length - warnings.length, "warnings").map((note) => `> ${note}`),
  ];
  const rows = [
    ...lines.changed.map((line) => row(line.label, line.before.value, line.after.value)),
    ...lines.onlyAfter.map((line) => row(line.label, undefined, line.value)),
    ...lines.onlyBefore.map((line) => row(line.label, line.value, undefined)),
    ...(showAll ? lines.unchanged.map((line) => row(line.label, line.value, line.value)) : []),
  ];
  const events = eventsMarkdown(comparison, showAll);
  if (rows.length === 0) return [...top, "", "No line changed.", ...events].join("\n");
  const table = ["| Line | Before | After |", "| --- | --- | --- |"];
  const budget = MAX_MARKDOWN_LENGTH - HIDDEN_NOTE_LENGTH - [...top, ...table, ...events].join("\n").length;
  const shown = itemsThatFit(rows, budget);
  const hiddenRows = hiddenNote(rows.length - shown.length, "rows");
  return [
    ...top,
    "",
    ...table,
    ...shown,
    ...(hiddenRows.length === 0 ? [] : ["", ...hiddenRows]),
    ...events,
  ].join("\n");
}

/** `Run 2 → run 3 · TASK-123`, naming both tags when they differ. */
function heading({ before, after }: RunComparison): string {
  const tags = before.tag === after.tag ? before.tag : `${before.tag} → ${after.tag}`;
  return `Run ${before.id} → run ${after.id} · ${tags}`;
}

/**
 * `Crashed in run 9 · didn't crash in run 10`; a run saved without how it ended, attached or older, has no crash
 * recorded. Then a line for each run whose crash couldn't be checked or told, such as `Run 10: The simulator's log
 * couldn't be read.` Nothing when neither run has an ending.
 */
function crashText({ before, after }: RunComparison): string[] {
  if (before.outcome === undefined && after.outcome === undefined) return [];
  const text = [before, after].map(crashWords).join(" · ");
  return [`${text.charAt(0).toUpperCase()}${text.slice(1)}`, ...[before, after].flatMap(crashReason)];
}

function crashReason({ id, outcome }: RunHeader): string[] {
  return outcome?.kind === "unknown" || outcome?.kind === "unclear" ? [`Run ${id}: ${outcome.reason}`] : [];
}

function crashWords({ id, outcome }: RunHeader): string {
  switch (outcome?.kind) {
    case undefined:
      return `no crash recorded in run ${id}`;
    case "unknown":
      return `crash not checked in run ${id}`;
    case "unclear":
      return `couldn't tell whether run ${id} crashed`;
    case "crashed":
      return `crashed in run ${id}`;
    // Saved only once the simulator's log confirmed a normal exit.
    case "exited":
    case "stopped":
    case "timed-out":
      return `didn't crash in run ${id}`;
  }
}

/** Where the before | after screenshot is, or why there is none. */
function imageText({ before, after, image }: RunComparison): string {
  if (image.kind !== "saved") return noImageText(before, after, image);
  return `Screenshots, before | after, ${momentsText(before, after, image.moments)}: ${image.file}`;
}

/** The screenshot line for a pull request, saying how to get the image into it. */
function imageMarkdown({ before, after, image }: RunComparison): string {
  if (image.kind !== "saved") return `> ${escapeMarkdown(noImageText(before, after, image))}`;
  return [
    `Screenshots, before \\| after, ${momentsText(before, after, image.moments)}: ${codeSpan(image.file)}.`,
    `A local path doesn't show as an image in a pull request, so drag ${codeSpan(image.file)} into the pull request.`,
  ].join(" ");
}

function noImageText(
  before: RunHeader,
  after: RunHeader,
  image: Exclude<ComparisonImage, { kind: "saved" }>,
) {
  if (image.kind === "failed") return `Couldn't save the screenshots side by side: ${image.reason}`;
  const runs =
    image.runs.length === 1 ? `run ${image.runs[0]} has none` : `runs ${before.id} and ${after.id} have none`;
  return `No screenshots side by side: ${runs} (an older or attached run, or taking one failed).`;
}

function momentsText(before: RunHeader, after: RunHeader, [beforeMoment, afterMoment]: [Moment, Moment]) {
  if (beforeMoment === afterMoment) return `at ${MOMENT_TEXT[beforeMoment]}`;
  return `run ${before.id} at ${MOMENT_TEXT[beforeMoment]}, run ${after.id} at ${MOMENT_TEXT[afterMoment]}`;
}

const section = (title: string, items: readonly string[]) =>
  items.length === 0 ? [] : ["", title, ...items.map((item) => `  ${item}`)];

const unchangedCount = (count: number) => (count === 0 ? [] : ["", `${count} unchanged; --all lists them.`]);

const hiddenNote = (count: number, things: string) =>
  count === 0 ? [] : [`${count} more ${things} not shown.`];

const NEWLINES = /\r?\n/g;

const oneLine = (text: string) => text.replace(NEWLINES, " ");

const row = (label: string, before: string | undefined, after: string | undefined) =>
  `| ${[label, before, after].map(cell).join(" | ")} |`;

const NONE = "—";
const PIPES = /\|/g;

const cell = (text: string | undefined) => {
  if (text === undefined) return NONE;
  return text === "" ? "(empty)" : codeSpan(shortened(oneLine(text)).replace(PIPES, "\\|"));
};

/** A table cell shows at most this many characters of a value. */
const MAX_CELL_LENGTH = 200;

function shortened(text: string): string {
  const characters = [...text];
  return characters.length > MAX_CELL_LENGTH ? `${characters.slice(0, MAX_CELL_LENGTH).join("")}…` : text;
}

const BACKTICK_RUNS = /`+/g;

/**
 * The text as code, so nothing in it is markdown, a link or an @mention: its fence is longer than any run of
 * backticks in it. In a table cell, escape its pipes first, as a cell needs even in code.
 */
function codeSpan(text: string): string {
  const longestRun = Math.max(0, ...(text.match(BACKTICK_RUNS) ?? []).map((run) => run.length));
  const fence = "`".repeat(longestRun + 1);
  const padding = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${padding}${text}${padding}${fence}`;
}

// Characters that would end a table cell, open a code span, or start emphasis, a link, an HTML tag, an entity or
// an @mention.
const MARKDOWN_SPECIAL = /[\\`*_[\]<>|~&@]/g;

/** Text made by Replay, such as the heading, as itself in markdown, on one line. */
export const escapeMarkdown = (text: string) =>
  text.replace(NEWLINES, " ").replace(MARKDOWN_SPECIAL, (character) => `\\${character}`);

/** The lines, in order, that fit in `maxLength`; one too long is skipped, so the lines after it still show. */
function itemsThatFit(lines: readonly string[], maxLength: number): string[] {
  const shown: string[] = [];
  let length = 0;
  for (const each of lines) {
    if (length + each.length + 1 > maxLength) continue;
    length += each.length + 1;
    shown.push(each);
  }
  return shown;
}
