import { errorText } from "../error-text.js";
import { groupBy } from "../group-by.js";
import type { Tag } from "../tag.js";
import { gone, listedStates, unlistedStates } from "./debug-log-states.js";
import type { DebugLogList, DebugLogStatus } from "./debug-log-status.js";
import { LANGUAGE_NAMES, languageOf } from "./languages.js";
import { type DebugLog, debugLogKey } from "./ledger.js";
import { markedFiles } from "./marked-files.js";
import { markedLines } from "./marked-lines.js";
import { type ProjectFile, projectFile } from "./project-file.js";

/** Runs `work` on each file with listed debug logs or Replay's marker, with a way to find the debug logs in its text. */
export async function checkEachFile(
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
        const reason = errorText(error);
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
