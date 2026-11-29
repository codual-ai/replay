import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { type Tag, tagSchema } from "../tag.js";
import { lineCommentStart, placesOf } from "./constructs.js";
import { withDebugLogLock } from "./debug-log-lock.js";
import { nearestAllowed, refusals } from "./insertion-points.js";
import { LANGUAGE_NAMES, type Language, languageOf } from "./languages.js";
import { type DebugLog, readLedger, updateLedger } from "./ledger.js";
import { markedFiles } from "./marked-files.js";
import { debugLogId, MARKER_TEXT, markerComment, readMarker, TAG_IN_DEBUG_LOG } from "./marker.js";
import { type ProjectFile, projectFile, replayFolderInside } from "./project-file.js";
import { editText, readText } from "./text-file.js";
import { lineEnding, splitLines } from "./text-lines.js";

const CONTROL_CHARACTERS = /\p{Cc}/u;

const debugLogText = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .refine((text) => !CONTROL_CHARACTERS.test(text), "Keep it on one line, without control characters.")
    .refine((text) => !text.includes(MARKER_TEXT), `It can't hold ${MARKER_TEXT}.`);

const messageSchema = debugLogText(200);

/** What add_debug_log and `replay logs add` take; a debug log prints its tag, the message, then the expression's value. */
export const debugLogRequestSchema = z.strictObject({
  tag: tagSchema,
  file: z.string().min(1).describe("The source file, from the project folder."),
  line: z
    .number()
    .int()
    .positive()
    .describe("The line, from 1, that the debug log goes above, taking its indentation."),
  expression: debugLogText(300).optional().describe("Code in the file's language whose value is logged."),
  message: messageSchema.optional(),
});
export type DebugLogRequest = z.infer<typeof debugLogRequestSchema>;

/** Where a debug log is now: still as added, changed since, or no longer there. */
export type DebugLogState =
  | { kind: "placed"; line: number }
  | { kind: "edited"; lines: readonly number[] }
  | { kind: "gone" };

/** A debug log just added: the ledger entry, the line it went on, and the line's text without its indentation. */
export interface AddedDebugLog {
  debugLog: DebugLog;
  line: number;
  text: string;
}

/** A debug log as found: listed, or found by its marker alone, when its tag is read from its line if it can be. */
export type FoundDebugLog = Omit<DebugLog, "tag"> & { tag: Tag | undefined };

export interface DebugLogStatus {
  debugLog: FoundDebugLog;
  state: DebugLogState;
}

/** The debug logs found, the files that couldn't be checked and why, and what couldn't be looked through. */
export interface DebugLogList {
  statuses: DebugLogStatus[];
  unchecked: string[];
  notes: string[];
}

/** A line carrying a debug log's marker as its trailing comment. */
interface MarkedLine {
  id: string;
  line: number;
  content: string;
  /** Whether the code before the marker is exactly the statement Replay wrote with it. */
  isAsWritten: boolean;
}

const LEADING_SPACE = /^[ \t]*/;

/** The hash a debug log's line is checked against; indentation is left out, so reindenting isn't an edit. */
const lineHash = (line: string) => createHash("sha256").update(line.trim()).digest("hex");

/** A debug log's key in a project: its file and id, so a copy in another file is a debug log of its own. */
const debugLogKey = ({ file, id }: { file: string; id: string }) => `${file}\0${id}`;

/** Adds a tagged log line above `request.line` and lists it in `.replay/debug-logs.json`. */
export function addDebugLog(folder: string, request: DebugLogRequest): Promise<AddedDebugLog> {
  return exclusively(folder, async () => {
    const file = await projectFile(folder, request.file);
    if (file === undefined) throw new Error(`There is no file ${request.file} in the project.`);
    const language = languageOf(file.name);
    if (language === undefined) throw new Error(`${file.name} isn't ${LANGUAGE_NAMES}.`);
    const taken = new Set((await readLedger(folder)).map((debugLog) => debugLog.id));
    let id = "";
    let added = "";
    await editText(file.path, file.name, await replayFolderInside(folder), (text) => {
      const inserted = insertDebugLog(text, { ...request, file: file.name }, language, taken);
      ({ id, line: added } = inserted);
      return inserted.text;
    });
    const text = added.trim();
    const debugLog = { id, tag: request.tag, file: file.name, hash: lineHash(added) };
    await updateLedger(folder, (debugLogs) => [...debugLogs, debugLog]).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${reason} The debug log's line stays in ${file.name}:${request.line}: ${text}`, {
        cause: error,
      });
    });
    return { debugLog, line: request.line, text };
  });
}

/**
 * The debug logs, for one tag or all of them, and where each one is now: the listed ones, and any line in the project
 * carrying Replay's marker that the list is missing.
 */
export async function listDebugLogs(folder: string, tag?: Tag): Promise<DebugLogList> {
  return inEachFile(folder, await readLedger(folder), tag, async (file, find) =>
    find(await readText(file.path, file.name)),
  );
}

/**
 * Deletes the debug logs' lines that are still as added, for one tag or all of them, listed or found by their marker, and
 * stops listing them. A line edited since is left in place and stays listed; so do the debug logs in a file that can't be
 * checked.
 */
export function removeDebugLogs(folder: string, tag?: Tag): Promise<DebugLogList> {
  return exclusively(folder, async () => {
    const drafts = await replayFolderInside(folder);
    const found = await inEachFile(folder, await readLedger(folder), tag, (file, find) =>
      removeFrom(file, drafts, find),
    );
    const finished = new Set(
      found.statuses
        .filter(({ state }) => state.kind === "placed" || state.kind === "gone")
        .map(({ debugLog }) => debugLogKey(debugLog)),
    );
    await updateLedger(folder, (listed) => listed.filter((debugLog) => !finished.has(debugLogKey(debugLog))));
    return found;
  });
}

/** Runs `work` on each file with listed debug logs or Replay's marker, with a way to find the debug logs in its text. */
async function inEachFile(
  folder: string,
  ledger: readonly DebugLog[],
  tag: Tag | undefined,
  work: (file: ProjectFile, find: (text: string) => DebugLogStatus[]) => Promise<DebugLogStatus[]>,
): Promise<DebugLogList> {
  const listed = groupBy(
    ledger.filter((debugLog) => tag === undefined || debugLog.tag === tag),
    (debugLog) => debugLog.file,
  );
  const ledgerKeys: ReadonlySet<string> = new Set(ledger.map(debugLogKey));
  const marked = await markedFiles(folder);
  const names = new Set([...listed.keys(), ...marked.files]);
  const results = await Promise.all(
    [...names].map(async (name) => {
      const debugLogs = listed.get(name) ?? [];
      try {
        const file = await projectFile(folder, name);
        if (file === undefined) return { statuses: debugLogs.map(gone) };
        const language = languageOf(file.name);
        if (language === undefined) throw new Error(`${file.name} isn't ${LANGUAGE_NAMES}.`);
        const statuses = await work(file, (text) => {
          const lines = markedLines(text, language);
          return [...listedStates(lines, debugLogs), ...unlistedStates(lines, file.name, ledgerKeys, tag)];
        });
        return { statuses };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return { statuses: [], unchecked: `Couldn't check ${name}: ${reason}` };
      }
    }),
  );
  return {
    statuses: results.flatMap(({ statuses }) => statuses),
    unchecked: results.flatMap((result) => ("unchecked" in result ? [result.unchecked] : [])),
    notes: marked.notes,
  };
}

const gone = (debugLog: DebugLog): DebugLogStatus => ({ debugLog, state: { kind: "gone" } });

/** The text with the debug log's line added above line `request.line`, and that line. */
function insertDebugLog(
  text: string,
  request: DebugLogRequest,
  language: Language,
  taken: ReadonlySet<string>,
): { text: string; line: string; id: string } {
  const lines = splitLines(text);
  const target = lines[request.line - 1];
  if (target === undefined) throw new Error(`${request.file} has no line ${request.line}.`);
  const refused = refusals(text, lines, language.constructs);
  const refusal = refused[request.line - 1];
  if (refusal !== undefined) {
    const nearest = nearestAllowed(refused, request.line);
    const suggestion =
      nearest === undefined ? "a line where a statement can go" : `line ${nearest}, the nearest`;
    throw new Error(`Line ${request.line} of ${request.file} ${refusal}; pick ${suggestion}.`);
  }
  const label = `[${request.tag}] ${request.message ?? request.expression ?? fallbackMessage(request)}`;
  const indentation = LEADING_SPACE.exec(target.content)?.[0] ?? "";
  const statement = language.statement(label, request.expression);
  const id = debugLogId(statement, taken);
  const line = `${indentation}${statement} ${markerComment(id)}`;
  return {
    text: `${text.slice(0, target.start)}${line}${lineEnding(text)}${text.slice(target.start)}`,
    line,
    id,
  };
}

/** The file and line, or just the line when the file's name can't go in a message. */
function fallbackMessage({ file, line }: DebugLogRequest): string {
  const place = `${path.basename(file)}:${line}`;
  return messageSchema.safeParse(place).success ? place : `line ${line}`;
}

/** Deletes the lines of the debug logs `find` says are still as added, and says where each debug log is. */
async function removeFrom(
  file: ProjectFile,
  drafts: string,
  find: (text: string) => DebugLogStatus[],
): Promise<DebugLogStatus[]> {
  let statuses: DebugLogStatus[] = [];
  await editText(file.path, file.name, drafts, (text) => {
    statuses = find(text);
    const placed = new Set(statuses.flatMap(({ state }) => (state.kind === "placed" ? [state.line] : [])));
    return splitLines(text)
      .filter((_, index) => !placed.has(index + 1))
      .map((line) => text.slice(line.start, line.end))
      .join("");
  });
  return statuses;
}

/**
 * The text's lines of code whose trailing comment is a debug log's marker, by the debug log's id; a marker inside a string or
 * a comment doesn't count.
 */
function markedLines(text: string, language: Language): Map<string, MarkedLine[]> {
  const lines = splitLines(text);
  const candidates = lines.flatMap((line, index) => {
    const marker = readMarker(line.content);
    return marker === undefined ? [] : [{ ...marker, index, line }];
  });
  if (candidates.length === 0) return new Map();
  const places = placesOf(
    text,
    lines.map(({ start }) => start),
    language.constructs,
  );
  const marked = candidates.filter(({ id, index, line }) => {
    if (places[index] !== "code") return false;
    const commentStart = lineCommentStart(
      text,
      line.start,
      line.start + line.content.length,
      language.constructs,
    );
    return (
      commentStart !== undefined &&
      text.slice(commentStart, line.start + line.content.length).trimEnd() === markerComment(id)
    );
  });
  return groupBy(
    marked.map(({ id, index, line, isAsWritten }) => ({
      id,
      line: index + 1,
      content: line.content,
      isAsWritten,
    })),
    ({ id }) => id,
  );
}

/** Where each listed debug log is: found once and as added, changed or found more than once, or not found. */
function listedStates(
  marked: ReadonlyMap<string, MarkedLine[]>,
  debugLogs: readonly DebugLog[],
): DebugLogStatus[] {
  return debugLogs.map((debugLog) => ({
    debugLog,
    state: stateOf(marked.get(debugLog.id) ?? [], debugLog.hash),
  }));
}

/** The debug logs found in the file by their marker that the list doesn't hold there, for the tag if one is given. */
function unlistedStates(
  marked: ReadonlyMap<string, MarkedLine[]>,
  name: string,
  ledgerKeys: ReadonlySet<string>,
  tag: Tag | undefined,
): DebugLogStatus[] {
  return [...marked].flatMap(([id, found]) => {
    const [first] = found;
    if (first === undefined || ledgerKeys.has(debugLogKey({ file: name, id }))) return [];
    const parsedTag = tagSchema.safeParse(TAG_IN_DEBUG_LOG.exec(first.content)?.[1]);
    const foundTag = parsedTag.success ? parsedTag.data : undefined;
    if (tag !== undefined && foundTag !== tag) return [];
    return [
      { debugLog: { id, tag: foundTag, file: name, hash: lineHash(first.content) }, state: stateOf(found) },
    ];
  });
}

/**
 * Placed when the marker is on one line holding exactly the statement Replay wrote, and matching `hash` when the debug log
 * is listed; edited when it doesn't, or is on several lines; gone when it's on none.
 */
function stateOf(found: readonly MarkedLine[], hash?: string): DebugLogState {
  const [only] = found;
  if (only === undefined) return { kind: "gone" };
  const isAsAdded = only.isAsWritten && (hash === undefined || lineHash(only.content) === hash);
  if (found.length === 1 && isAsAdded) return { kind: "placed", line: only.line };
  return { kind: "edited", lines: found.map(({ line }) => line) };
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group === undefined) groups.set(key(item), [item]);
    else group.push(item);
  }
  return groups;
}

const queues = new Map<string, Promise<unknown>>();

/** Runs a project's debug log edits one at a time: in this process by a queue, and across processes by a lock. */
const exclusively = <T>(folder: string, work: () => Promise<T>) =>
  oneAtATime(folder, () => withDebugLogLock(folder, work));

async function oneAtATime<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const project = await realpath(folder);
  const result = (queues.get(project) ?? Promise.resolve()).then(work, work);
  queues.set(
    project,
    result.catch(() => undefined),
  );
  return result;
}
