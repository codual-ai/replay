import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseJson } from "../json.js";
import { readSettings, SETTINGS_FILE } from "../settings/project-settings.js";
import { isObject } from "./field-path.js";
import { type RunEvents, readEvents } from "./read-events.js";

/** How many times one event name fired in each run. */
export interface EventCount {
  name: string;
  before: number;
  after: number;
}

/** Two runs' events by name, before's names first, and what to know about reading them. */
export interface EventComparison {
  counts: EventCount[];
  notes: string[];
}

/** Each run shows at most this many of its notes; `replay events` shows them all. */
const MAX_NOTES_PER_RUN = 3;

/**
 * How often each event fired in the two runs; undefined when `replay.json` has no analytics section. Property
 * values aren't compared: events carry values that change every run, such as times and event ids, so every event
 * would show as changed. Checks (`replay events --expect`) test exact values.
 */
export async function compareEvents(
  folder: string,
  beforeId: number,
  afterId: number,
): Promise<EventComparison | undefined> {
  if ((await analyticsSettings(folder)) === undefined) return undefined;
  const [before, after] = await Promise.all([readEvents(folder, beforeId), readEvents(folder, afterId)]);
  const counts = new Map<string, EventCount>();
  const countOf = (name: string) => {
    const found = counts.get(name) ?? { name, before: 0, after: 0 };
    counts.set(name, found);
    return found;
  };
  for (const { name } of before.events) countOf(name).before++;
  for (const { name } of after.events) countOf(name).after++;
  return { counts: [...counts.values()], notes: [...runNotes(before), ...runNotes(after)] };
}

/**
 * The analytics section; undefined without one. A `replay.json` that isn't valid fails only when it has an analytics
 * section, so a comparison of a project without one stays as it was.
 */
async function analyticsSettings(folder: string) {
  try {
    return (await readSettings(folder)).analytics;
  } catch (error) {
    const text = await readFile(path.join(folder, SETTINGS_FILE), "utf8").catch(() => undefined);
    const json = text === undefined ? undefined : parseJson(text);
    if (isObject(json) && Object.hasOwn(json, "analytics")) throw error;
    return undefined;
  }
}

function runNotes({ id, notes }: RunEvents): string[] {
  const shown = notes.slice(0, MAX_NOTES_PER_RUN).map((note) => `Run ${id}: ${note}`);
  const hidden = notes.length - shown.length;
  return hidden === 0
    ? shown
    : [...shown, `Run ${id}: ${hidden} more notes; replay events ${id} shows them.`];
}
