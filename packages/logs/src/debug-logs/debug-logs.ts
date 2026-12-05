import { errorText } from "../error-text.js";
import type { Tag } from "../tag.js";
import { checkEachFile } from "./check-each-file.js";
import type { DebugLogRequest } from "./debug-log-request.js";
import type { DebugLogList, DebugLogStatus } from "./debug-log-status.js";
import { insertDebugLog } from "./insert-debug-log.js";
import { LANGUAGE_NAMES, languageOf } from "./languages.js";
import { type DebugLog, debugLogKey, readLedger, updateLedger } from "./ledger.js";
import { lineHash } from "./line-hash.js";
import { type ProjectFile, projectFile, replayFolderInside } from "./project-file.js";
import { runOneAtATime } from "./run-one-at-a-time.js";
import { editText, readText } from "./text-file.js";
import { splitLines } from "./text-lines.js";

/** A debug log just added: the ledger entry, the line it went on, and the line's text without its indentation. */
export interface AddedDebugLog {
  debugLog: DebugLog;
  line: number;
  text: string;
}

/** Adds a tagged log line above `request.line` and lists it in `.replay/debug-logs.json`. */
export function addDebugLog(folder: string, request: DebugLogRequest): Promise<AddedDebugLog> {
  return runOneAtATime(folder, async () => {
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
      const reason = errorText(error);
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
  return checkEachFile(folder, await readLedger(folder), tag, async (file, find) =>
    find(await readText(file.path, file.name)),
  );
}

/**
 * Deletes the debug logs' lines that are still as added, for one tag or all of them, listed or found by their marker, and
 * stops listing them. A line edited since is left in place and stays listed; so do the debug logs in a file that can't be
 * checked.
 */
export function removeDebugLogs(folder: string, tag?: Tag): Promise<DebugLogList> {
  return runOneAtATime(folder, async () => {
    const drafts = await replayFolderInside(folder);
    const found = await checkEachFile(folder, await readLedger(folder), tag, (file, find) =>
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
