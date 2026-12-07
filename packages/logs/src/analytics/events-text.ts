import { timeOfDay, withoutControlCharacters } from "../lines.js";
import type { AnalyticsEvent } from "./analytics-event.js";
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
 * The run's events grouped by name, in the order each name first came, with its count and the requests it came in:
 * `app.search:cancel ×2  #5 #9`. Notes come first. With `maxLines`, the rest are counted, not shown.
 */
export function eventGroups(run: RunEvents, filter: EventFilter, maxLines = Infinity): string[] {
  const groups = new Map<string, { count: number; requests: Set<number> }>();
  for (const { name, from } of matchingEvents(run, filter)) {
    const group = groups.get(name) ?? { count: 0, requests: new Set<number>() };
    group.count++;
    group.requests.add(from.request);
    groups.set(name, group);
  }
  let width = 0;
  for (const name of groups.keys()) width = Math.min(MAX_PADDED_NAME, Math.max(width, oneLine(name).length));
  const lines = [...groups].map(([name, { count, requests }]) => {
    const numbers = [...requests].map((request) => `#${request}`).join(" ");
    return `${oneLine(name).padEnd(width)} ×${count}  ${numbers}`;
  });
  return withNotes(run, lines, maxLines);
}

/**
 * One line per event, oldest first: request, time, name and its properties, each value shortened. Notes come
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
  return events.length === 0 && notes.length === 0 ? [`Run ${id} sent no analytics events.`] : notes;
}

const noMatch = ({ id, events }: RunEvents, shown: number) =>
  events.length > 0 && shown === 0 ? [`No event in run ${id} matches.`] : [];

function eventLine({ name, properties, sentAt, from }: AnalyticsEvent): string {
  const values = Object.entries(properties).map(
    ([key, value]) => `${oneLine(key)}=${shortened(oneLine(valueText(value)))}`,
  );
  return shortened(
    [`#${from.request}`, timeOfDay(sentAt), oneLine(name), ...values].join(" "),
    MAX_LINE_LENGTH,
  );
}

/** The text on one line: newlines, returns and tabs written as `\\n`, `\\r` and `\\t`. */
export const oneLine = (text: string) =>
  text.replace(/[\n\r\t]/g, (found) => JSON.stringify(found).slice(1, -1));

const valueText = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

const shortened = (text: string, max = MAX_VALUE_LENGTH) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** The checks' results, one line each, `pass`, `FAIL` or `UNSURE` first, then how many passed. Notes come first. */
export function checkLines(run: RunEvents, results: readonly CheckResult[]): string[] {
  const passed = results.filter(({ outcome }) => outcome === "passed").length;
  const unsure = results.filter(({ outcome }) => outcome === "unsure").length;
  return [
    ...eventNotes(run),
    ...results.map(({ outcome, sentence }) => `${OUTCOME_MARK[outcome]}  ${sentence}`),
    `${passed} of ${results.length} ${results.length === 1 ? "check" : "checks"} passed${unsure === 0 ? "" : `; ${unsure} unsure`}.`,
  ].map(withoutControlCharacters);
}

const OUTCOME_MARK = { passed: "pass", failed: "FAIL", unsure: "UNSURE" } as const satisfies Record<
  CheckResult["outcome"],
  string
>;
