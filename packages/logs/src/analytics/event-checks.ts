import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { hasCode } from "../has-code.js";
import { parseJson } from "../json.js";
import { HIDDEN_MARK } from "../network/personal-text.js";
import { describeIssues, SETTINGS_FILE } from "../settings/project-settings.js";
import { type AnalyticsEvent, originsText, originText } from "./analytics-event.js";
import { fieldPath } from "./analytics-settings.js";
import { valueAt } from "./field-path.js";
import type { RunEvents } from "./read-events.js";

const MAX_CHECKS = 100;
/** A checks file is a few dozen lines; a bigger one is refused before it is read. */
const MAX_FILE_BYTES = 64 * 1024;
const MAX_PROPERTIES = 20;
/** Events that fired with other values are listed up to this many. */
const MAX_OTHERS_SHOWN = 5;

const timesSchema = z.number().int().min(1, 'has to be 1 or more; for 0, write "count": "never"');

const countSchema = z.union(
  [z.literal("never"), z.strictObject({ exactly: timesSchema }), z.strictObject({ atLeast: timesSchema })],
  { error: 'has to be "never", {"exactly": n} or {"atLeast": n}' },
);

const eventCheckSchema = z.strictObject({
  /** The event's name, exactly as `replay events` shows it. */
  event: z.string().min(1).max(200),
  count: countSchema,
  /** Values the event's properties must equal, by field path. */
  properties: z
    .record(fieldPath, z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .refine(
      (properties) => Object.keys(properties).length <= MAX_PROPERTIES,
      `lists more than ${MAX_PROPERTIES}`,
    )
    .optional(),
});

/** Checks, as a checks file and the agent tool take them. */
export const eventCheckListSchema = z.array(eventCheckSchema).min(1).max(MAX_CHECKS);

const eventChecksSchema = z.strictObject({ checks: eventCheckListSchema });

/** One expectation about a run's events: how often one fired with the values given. */
export type EventCheck = z.infer<typeof eventCheckSchema>;

/**
 * A check's result, with one plain sentence saying what was expected and what was seen. `unsure` when it could go
 * either way: a value it names is hidden in some of the events, or some events couldn't be read (the run's notes).
 */
export interface CheckResult {
  check: EventCheck;
  outcome: "passed" | "failed" | "unsure";
  sentence: string;
}

/** Reads checks written as JSON, `{"checks": [...]}`; fails naming each bad field, with `source` saying where. */
export function parseEventChecks(text: string, source: string): EventCheck[] {
  const json = parseJson(text);
  if (json === undefined) throw new Error(`${source} isn't valid JSON.`);
  const parsed = eventChecksSchema.safeParse(json);
  if (!parsed.success) throw new Error(`${source} isn't valid:\n${describeIssues(parsed.error)}`);
  return parsed.data.checks;
}

/** Reads a checks file; fails when there is none, it's too big, or it isn't valid. */
export async function readEventChecks(file: string): Promise<EventCheck[]> {
  const found = await stat(file).catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  });
  if (found?.isFile() !== true) throw new Error(`There's no checks file at ${file}.`);
  if (found.size > MAX_FILE_BYTES) throw new Error(`${file} is too big for a checks file.`);
  return parseEventChecks(await readFile(file, "utf8"), file);
}

/** Each check against the run's events, in the order given. */
export const checkEvents = (run: RunEvents, checks: readonly EventCheck[]): CheckResult[] =>
  checks.map((check) => checkOne(run, check));

type Expected = [path: string, value: string | number | boolean | null][];

const MAYBE_MISSING = " Some events may be missing (see the notes above), so this can't be confirmed.";

function checkOne({ events, notes }: RunEvents, check: EventCheck): CheckResult {
  const expected: Expected = Object.entries(check.properties ?? {});
  const named = events.filter((event) => event.name === check.event);
  const matching = new Set(named.filter((event) => hasValues(event, expected)));
  const mismatched = named.filter((event) => !matching.has(event));
  // An event whose value for the check is hidden may or may not match.
  const unknown = mismatched.filter((event) => hasHiddenValue(event, expected)).length;
  const { count } = check;
  const [fewest, most] = [matching.size, matching.size + unknown];
  const isSure = isCountMet(count, fewest) && isCountMet(count, most);
  const isPossible = isCountPossible(count, fewest, most);
  const isIncomplete = notes.length > 0;
  const outcome = outcomeOf({ isSure, isPossible, isIncomplete });
  const expectation = outcome === "passed" ? "" : `, expected ${countText(count)}`;
  const seen = `${check.event} fired ${times(matching.size)}${withValues(expected)}${expectation}`;
  const detail = outcome === "passed" ? "" : mismatchText(mismatched, expected);
  const missing = isSure && isIncomplete ? MAYBE_MISSING : "";
  return { check, outcome, sentence: `${seen}${originList([...matching])}.${detail}${missing}` };
}

const hasValues = (event: AnalyticsEvent, expected: Expected) =>
  expected.every(([path, value]) => valueAt(event.properties, path) === value);

function outcomeOf(facts: {
  isSure: boolean;
  isPossible: boolean;
  isIncomplete: boolean;
}): CheckResult["outcome"] {
  if (!facts.isPossible) return "failed";
  return facts.isSure && !facts.isIncomplete ? "passed" : "unsure";
}

/** Whether some number of matching events from `fewest` to `most` meets the count. */
function isCountPossible(count: EventCheck["count"], fewest: number, most: number): boolean {
  if (count === "never") return fewest === 0;
  return "exactly" in count ? fewest <= count.exactly && count.exactly <= most : most >= count.atLeast;
}

function isCountMet(count: EventCheck["count"], seen: number): boolean {
  if (count === "never") return seen === 0;
  return "exactly" in count ? seen === count.exactly : seen >= count.atLeast;
}

const countText = (count: EventCheck["count"]) => {
  if (count === "never") return "never";
  return "exactly" in count ? `exactly ${count.exactly}` : `at least ${count.atLeast}`;
};

const times = (count: number) => (count === 1 ? "1 time" : `${count} times`);

const withValues = (expected: Expected) =>
  expected.length === 0
    ? ""
    : ` with ${expected.map(([path, value]) => `${path}=${JSON.stringify(value)}`).join(", ")}`;

const originList = (events: readonly AnalyticsEvent[]) =>
  events.length === 0 ? "" : ` (${originsText(events.map(({ from }) => from))})`;

/** The same event fired with other values: which, and whether a value was hidden, so it couldn't be compared. */
function mismatchText(mismatched: readonly AnalyticsEvent[], expected: Expected): string {
  if (mismatched.length === 0) return "";
  const shown = mismatched.slice(0, MAX_OTHERS_SHOWN).map((event) => {
    const values = expected
      .filter(([path, value]) => valueAt(event.properties, path) !== value)
      .map(([path]) => valueText(path, valueAt(event.properties, path)));
    return `${values.join(", ")} (${originText(event.from)})`;
  });
  const more = mismatched.length > shown.length ? `, and ${mismatched.length - shown.length} more` : "";
  return ` It fired ${times(mismatched.length)} with other values: ${shown.join("; ")}${more}.${hiddenNote(hiddenPaths(mismatched, expected))}`;
}

const hasHiddenValue = (event: AnalyticsEvent, expected: Expected) =>
  expected.some(([path, value]) => isHidden(valueAt(event.properties, path), value));

/** The expected paths whose value is hidden in any of the events. */
const hiddenPaths = (events: readonly AnalyticsEvent[], expected: Expected) =>
  expected
    .filter(([path, value]) => events.some((event) => isHidden(valueAt(event.properties, path), value)))
    .map(([path]) => path);

function hiddenNote(paths: readonly string[]): string {
  if (paths.length === 0) return "";
  const [verb, pronoun] = paths.length === 1 ? ["is", "it"] : ["are", "they"];
  return ` ${paths.join(", ")} ${verb} hidden as personal data, so ${pronoun} can't be compared; check another property, or the hiding rules in ${SETTINGS_FILE}.`;
}

const isHidden = (seen: unknown, expected: unknown) =>
  typeof seen === "string" && seen.includes(HIDDEN_MARK) && seen !== expected;

const valueText = (path: string, value: unknown) =>
  value === undefined ? `no ${path}` : `${path}=${JSON.stringify(value)}`;
