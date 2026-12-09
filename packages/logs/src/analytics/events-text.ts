import { timeOfDay, withoutControlCharacters } from "../lines.js";
import { type AnalyticsEvent, originText } from "./analytics-event.js";
import type { CheckResult } from "./event-checks.js";
import type { RunEvents } from "./read-events.js";

/** Which events to show: those whose name holds `nameContains`, or all. */
export interface EventFilter {
  nameContains?: string | undefined;
}

/** Each property's value is cut to about this many characters in a list line. */
const MAX_VALUE_LENGTH = 40;
/** A list line is cut to about this many characters; `--json` has the rest. */
const MAX_LINE_LENGTH = 200;
/** Names are padded to line up the counts, up to this length. */
const MAX_PADDED_NAME = 40;

/** The events that meet the filter, oldest first, for a program to read. */
export const matchingEvents = ({ events }: RunEvents, { nameContains }: EventFilter) =>
  events.filter((event) => nameContains === undefined || event.name.includes(nameContains));

/**
 * The run's events grouped by name, in the order each name first came, with its count and the requests or lines it
 * came from: `app.search:cancel ×2  #5 #9`. Notes come first. With `maxLines`, the rest are counted, not shown.
 */
export function eventGroups(run: RunEvents, filter: EventFilter, maxLines = Infinity): string[] {
  const groups = new Map<string, { count: number; origins: Set<string> }>();
  for (const { name, from } of matchingEvents(run, filter)) {
    const group = groups.get(name) ?? { count: 0, origins: new Set<string>() };
    group.count++;
    group.origins.add(originText(from));
    groups.set(name, group);
  }
  let width = 0;
  for (const name of groups.keys())
    width = Math.min(MAX_PADDED_NAME, Math.max(width, withEscapedBreaks(name).length));
  const lines = [...groups].map(
    ([name, { count, origins }]) =>
      `${withEscapedBreaks(name).padEnd(width)} ×${count}  ${[...origins].join(" ")}`,
  );
  return withNotes(run, lines, maxLines);
}

/**
 * One line per event, oldest first: where it came from, time, name and its properties, each value shortened. Notes come
 * first. With `maxLines`, the rest are counted, not shown.
 */
export function eventList(run: RunEvents, filter: EventFilter, maxLines = Infinity): string[] {
  return withNotes(run, matchingEvents(run, filter).map(eventLine), maxLines);
}

function withNotes(run: RunEvents, lines: readonly string[], maxLines: number): string[] {
  const shown = lines.slice(0, maxLines);
  const hidden = lines.length - shown.length;
  return [
    ...eventNotes(run),
    ...noMatch(run, lines.length),
    ...shown,
    ...(hidden === 0
      ? []
      : [`${hidden} more not shown; narrow them by name, or replay events <run> --list shows them all.`]),
  ].map(withoutControlCharacters);
}

/** What to know before reading the events: why some couldn't be read, or that the run sent none. */
export function eventNotes({ id, events, notes }: RunEvents): string[] {
  return events.length === 0 && notes.length === 0
    ? [`Run ${id} sent no analytics events.`]
    : notes.map(({ text }) => text);
}

const noMatch = ({ id, events }: RunEvents, shown: number) =>
  events.length > 0 && shown === 0 ? [`No event in run ${id} matches.`] : [];

function eventLine({ name, properties, sentAt, from }: AnalyticsEvent): string {
  const values = Object.entries(properties).map(
    ([key, value]) => `${withEscapedBreaks(key)}=${shortened(withEscapedBreaks(valueText(value)))}`,
  );
  return shortened(
    [originText(from), timeOfDay(sentAt), withEscapedBreaks(name), ...values].join(" "),
    MAX_LINE_LENGTH,
  );
}

const LINE_BREAKS = /[\n\r\t]/g;

/** The text on one line: newlines, returns and tabs written as `\\n`, `\\r` and `\\t`. */
export const withEscapedBreaks = (text: string) =>
  text.replace(LINE_BREAKS, (found) => JSON.stringify(found).slice(1, -1));

const valueText = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

const shortened = (text: string, max = MAX_VALUE_LENGTH) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** The checks' results, one line each, `pass`, `FAIL` or `UNSURE` first, then how many passed. Notes come first. */
export function checkLines(run: RunEvents, results: readonly CheckResult[]): string[] {
  return [
    ...eventNotes(run),
    ...results.map(({ outcome, sentence }) => `${OUTCOME_MARK[outcome]}  ${sentence}`),
    checksSummary(results),
  ].map(withoutControlCharacters);
}

/** `1 of 2 checks passed; 1 unsure.` */
function checksSummary(results: readonly CheckResult[]): string {
  const passed = results.filter(({ outcome }) => outcome === "passed").length;
  const unsure = results.filter(({ outcome }) => outcome === "unsure").length;
  const checks = results.length === 1 ? "check" : "checks";
  const unsureText = unsure === 0 ? "" : `; ${unsure} unsure`;
  return `${passed} of ${results.length} ${checks} passed${unsureText}.`;
}

const OUTCOME_MARK = { passed: "pass", failed: "FAIL", unsure: "UNSURE" } as const satisfies Record<
  CheckResult["outcome"],
  string
>;
