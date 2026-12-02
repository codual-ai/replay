import { mkdir, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { hasCode } from "./has-code.js";
import { parseJson } from "./json.js";
import { type LogLine, mergeByTime } from "./lines.js";
import { type RunOutcome, runOutcomeSchema } from "./run-outcome.js";
import { type Tag, tagSchema } from "./tag.js";

// A run file is JSON lines: a header first, then one log line each, oldest first.
const headerSchema = z.object({
  tag: tagSchema,
  lineCount: z.number().int().nonnegative(),
  notes: z.array(z.string()),
  outcome: runOutcomeSchema.optional(),
});
const lineSchema = z.object({
  time: z.number(),
  isTimeEstimated: z.boolean().optional(),
  source: z.enum(["print", "log"]),
  text: z.string(),
});

/**
 * What a run's header says: its number, its tag, how many lines it holds, what went wrong while capturing, and how
 * the app's run ended; attached runs and runs saved before Replay kept it have no outcome.
 */
export interface RunHeader {
  id: number;
  tag: Tag;
  lineCount: number;
  notes: string[];
  outcome?: RunOutcome | undefined;
}

/** One capture of a tag's lines, saved as `.replay/runs/<id>.log` in the app's folder. */
export interface Run extends RunHeader {
  lines: LogLine[];
}

/** A saved run as listed: its header, or why the file couldn't be read. */
export type ListedRun =
  | { kind: "run"; header: RunHeader }
  | { kind: "unreadable"; id: number; reason: string };

const RUN_FILE = /^(\d+)\.log$/;
const MAX_SAVE_ATTEMPTS = 100;
// Room for the notes and a crash's outcome.
const HEADER_BYTES = 16_384;

/** Where a folder's runs are kept. */
export const runsFolder = (folder: string) => path.join(folder, ".replay", "runs");

/** The file a run is saved in. */
export const runPath = (folder: string, id: number) => path.join(runsFolder(folder), `${id}.log`);

/** What goes in a run's header once it has its number: how the app's run ended, and notes on saving its files. */
export type RunEnd = (id: number) => Promise<{ outcome?: RunOutcome | undefined; notes?: readonly string[] }>;

/**
 * Saves the lines, oldest first, as the folder's next run, with the header `end` gives once the run has its number.
 * Two runs saving at once each get their own number.
 */
export async function saveRun(
  folder: string,
  tag: Tag,
  lines: readonly LogLine[],
  notes: readonly string[] = [],
  end: RunEnd = async () => ({}),
): Promise<Run> {
  await mkdir(runsFolder(folder), { recursive: true });
  await keepOutOfGit(runsFolder(folder));
  const merged = mergeByTime(lines);
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    const id = Math.max(0, ...(await runIds(folder))) + 1;
    // Creating the file claims the number; until its header is written, the run lists as unreadable, and a run that
    // fails to save gives its number back.
    const file = await open(runPath(folder, id), "wx").catch((error: unknown) => {
      if (hasCode(error, "EEXIST")) return undefined;
      throw error;
    });
    if (file === undefined) continue;
    try {
      const ending = await end(id);
      const header = {
        tag,
        lineCount: merged.length,
        notes: [...notes, ...(ending.notes ?? [])],
        outcome: ending.outcome,
      };
      await file.writeFile([header, ...merged].map((entry) => `${JSON.stringify(entry)}\n`).join(""));
      await file.close();
      return { id, ...header, lines: merged };
    } catch (error) {
      await file.close().catch(() => undefined);
      await rm(runPath(folder, id), { force: true });
      throw error;
    }
  }
  throw new Error("Couldn't save the run: too many runs were saving at once.");
}

/**
 * Keeps runs out of git, since a crash report names the Mac's user in its paths; saved steps, in `.replay/steps`,
 * stay committable. A `.gitignore` already there is left as it is.
 */
async function keepOutOfGit(runs: string): Promise<void> {
  await writeFile(path.join(runs, ".gitignore"), "*\n", { flag: "wx" }).catch((error: unknown) => {
    if (!hasCode(error, "EEXIST")) throw error;
  });
}

/** The folder's saved runs, oldest first, for one tag or all of them; a file that can't be read is listed as such. */
export async function listRuns(folder: string, tag?: Tag): Promise<ListedRun[]> {
  const listed = await Promise.all((await runIds(folder)).map((id) => listRun(folder, id)));
  return listed.filter((run) => tag === undefined || run.kind === "unreadable" || run.header.tag === tag);
}

/**
 * The run with this number; fails when there is none or its header can't be read. Lines that can't be read are left
 * out, and a run with lines missing or unreadable says so in its notes.
 */
export async function readRun(folder: string, id: number): Promise<Run> {
  const text = await readFile(runPath(folder, id), "utf8").catch((error: unknown) => {
    throw hasCode(error, "ENOENT") ? new Error(`There is no run ${id}.`) : error;
  });
  const [first = "", ...rest] = text.split("\n").filter((line) => line !== "");
  const header = readable(id, () => headerSchema.parse(JSON.parse(first)));
  const lines = rest.flatMap((line) => {
    const parsed = lineSchema.safeParse(parseJson(line));
    return parsed.success ? [parsed.data] : [];
  });
  return {
    id,
    ...header,
    notes: [...header.notes, ...damageNotes(header.lineCount, rest.length, lines.length)],
    lines,
  };
}

function damageNotes(expected: number, found: number, readableCount: number): string[] {
  const notes: string[] = [];
  if (found !== expected)
    notes.push(`The file holds ${found} of the run's ${expected} lines; it was cut short or changed.`);
  if (readableCount < found)
    notes.push(`${found - readableCount} saved lines couldn't be read and are left out.`);
  return notes;
}

/** The heading for a run, such as `Run 3 · 14 lines · TASK-123`. */
export const runTitle = ({ id, lineCount, tag }: RunHeader) =>
  `Run ${id} · ${lineCount} ${lineCount === 1 ? "line" : "lines"} · ${tag}`;

async function runIds(folder: string): Promise<number[]> {
  const names = await readdir(runsFolder(folder)).catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return [];
    throw error;
  });
  // Other files in the folder aren't runs, so they're passed over.
  return names
    .flatMap((name) => RUN_FILE.exec(name)?.[1] ?? [])
    .map(Number)
    .sort((left, right) => left - right);
}

async function listRun(folder: string, id: number): Promise<ListedRun> {
  try {
    return { kind: "run", header: await readHeader(folder, id) };
  } catch (error) {
    return { kind: "unreadable", id, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** Reads only the header line, so listing runs doesn't read every line of every run. */
async function readHeader(folder: string, id: number): Promise<RunHeader> {
  const file = await open(runPath(folder, id));
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
    const [first = ""] = buffer.subarray(0, bytesRead).toString("utf8").split("\n");
    return readable(id, () => ({ id, ...headerSchema.parse(JSON.parse(first)) }));
  } finally {
    await file.close();
  }
}

function readable<T>(id: number, read: () => T): T {
  try {
    return read();
  } catch {
    throw new Error(`Run ${id} can't be read.`);
  }
}
