import { z } from "zod";
import { compareEvents, type EventComparison } from "../analytics/compare-events.js";
import { errorText } from "../error-text.js";
import { listRuns, type Run, type RunHeader, readRun } from "../runs.js";
import { marker, type Tag } from "../tag.js";
import { type ComparisonImage, compareImage } from "./compare-image.js";
import { compareLines, type LineComparison } from "./pair-lines.js";

/** A run by its number, or a tag's newest run (`last`) or the one before it (`previous`). */
export const runRefSchema = z.union([z.number().int().positive(), z.enum(["last", "previous"])]);
export type RunRef = z.infer<typeof runRefSchema>;

export interface CompareRequest {
  runA?: RunRef | undefined;
  runB?: RunRef | undefined;
  /** The tag `last` and `previous` count in; without it, a numbered run's tag, or else the newest run's. */
  tag?: Tag | undefined;
}

/** Two runs, the older one first, their lines paired, their screenshots side by side, and what to know before trusting the comparison. */
export interface RunComparison {
  before: RunHeader;
  after: RunHeader;
  lines: LineComparison;
  image: ComparisonImage;
  /** How often each analytics event fired; undefined when the project has no analytics section. */
  events?: EventComparison | undefined;
  warnings: string[];
}

const DIGITS = /^\d+$/;

/** Reads a run typed by the user: a number, `last` or `previous`. */
export function parseRunRef(text: string): RunRef {
  const parsed = runRefSchema.safeParse(DIGITS.test(text) ? Number(text) : text);
  if (!parsed.success) throw new Error(`Name a run by its number, or last or previous, not ${text}.`);
  return parsed.data;
}

/** Compares two saved runs, by default the tag's last two; the older run is always the one before. */
export async function compareRuns(folder: string, request: CompareRequest = {}): Promise<RunComparison> {
  const refs = [request.runA ?? "previous", request.runB ?? "last"] as const;
  const { ids, unreadable } = await resolveIds(folder, refs, request.tag);
  const [first, second] = ids;
  if (first === second) throw new Error(`Both name run ${first}; pick two different runs.`);
  const [older, newer] = first < second ? [first, second] : [second, first];
  const [before, after] = await Promise.all([readRun(folder, older), readRun(folder, newer)]);
  const image = await compareImage(folder, before.id, after.id);
  const { events, eventWarnings } = await eventsOf(folder, before.id, after.id);
  const hasCrash = before.outcome?.kind === "crashed" || after.outcome?.kind === "crashed";
  const hasEvents = (events?.counts.length ?? 0) > 0;
  if (
    before.lines.length === 0 &&
    after.lines.length === 0 &&
    image.kind !== "saved" &&
    !hasCrash &&
    !hasEvents
  )
    throw new Error(`Runs ${before.id} and ${after.id} have no lines, so there's nothing to compare.`);
  const lines = compareLines(bodies(before), bodies(after));
  return {
    before,
    after,
    lines,
    image,
    events,
    warnings: [
      ...passedOver(unreadable),
      ...warnings(before, after),
      ...pairingWarnings(lines),
      ...eventWarnings,
    ],
  };
}

/** The runs' events compared; a project whose events can't be read, such as for a bad `replay.json`, gets a warning. */
async function eventsOf(
  folder: string,
  beforeId: number,
  afterId: number,
): Promise<{ events: EventComparison | undefined; eventWarnings: string[] }> {
  try {
    return { events: await compareEvents(folder, beforeId, afterId), eventWarnings: [] };
  } catch (error) {
    return { events: undefined, eventWarnings: [`Events not compared: ${errorText(error)}`] };
  }
}

interface ResolvedIds {
  ids: [number, number];
  /** Runs that couldn't be read, so `last` and `previous` couldn't count them. */
  unreadable: number[];
}

async function resolveIds(
  folder: string,
  refs: readonly [RunRef, RunRef],
  tag: Tag | undefined,
): Promise<ResolvedIds> {
  const [refA, refB] = refs;
  if (typeof refA === "number" && typeof refB === "number") return { ids: [refA, refB], unreadable: [] };
  const listed = await listRuns(folder);
  const runs = listed.flatMap((run) => (run.kind === "run" ? [run.header] : []));
  const unreadable = listed.flatMap((run) => (run.kind === "unreadable" ? [run.id] : []));
  const numbered = refs.find((ref) => typeof ref === "number");
  const forTag = tag ?? runs.find((run) => run.id === numbered)?.tag ?? runs.at(-1)?.tag;
  if (forTag === undefined) throw new Error("There are no runs yet; capture one with replay logs <tag>.");
  const ids = runs.filter((run) => run.tag === forTag).map((run) => run.id);
  return { ids: [idOf(refA, ids, forTag), idOf(refB, ids, forTag)], unreadable };
}

function idOf(ref: RunRef, ids: readonly number[], tag: Tag): number {
  if (typeof ref === "number") return ref;
  const id = ids.at(ref === "last" ? -1 : -2);
  if (id !== undefined) return id;
  if (ids.length === 0) throw new Error(`There are no runs for ${tag} yet.`);
  throw new Error(`There is only one run for ${tag}, run ${ids[0]}; run it again after the fix to compare.`);
}

function passedOver(unreadable: readonly number[]): string[] {
  const [only, ...more] = unreadable;
  if (only === undefined) return [];
  if (more.length === 0) return [`Run ${only} can't be read, so last and previous passed over it.`];
  return [`${unreadable.length} runs can't be read, so last and previous passed over them.`];
}

/** The lines without the tag and what comes before it, so a renamed tag or a timestamp doesn't unpair them. */
function bodies({ lines, tag }: Run): string[] {
  const tagMarker = marker(tag);
  return lines.map(({ text }) => {
    const at = text.indexOf(tagMarker);
    return at === -1 ? text.trim() : text.slice(at + tagMarker.length).trim();
  });
}

function warnings(before: Run, after: Run): string[] {
  const tagWarning =
    before.tag === after.tag
      ? []
      : [
          `Run ${before.id} is for ${before.tag} and run ${after.id} for ${after.tag}; compared all the same.`,
        ];
  const empty = [before, after].flatMap((run) =>
    run.lines.length === 0 ? [`Run ${run.id} has no lines holding [${run.tag}]; check that it ran.`] : [],
  );
  const notes = [before, after].flatMap((run) => run.notes.map((note) => `Run ${run.id}: ${note}`));
  return [...tagWarning, ...empty, ...notes];
}

/** When every one of several pairs changed, the values likely hold something that changes every run. */
function pairingWarnings({ changed, unchanged }: LineComparison): string[] {
  if (changed.length < 2 || unchanged.length > 0) return [];
  return ["Every paired line changed; the values may include ids or times."];
}
