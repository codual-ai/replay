import type { LogLine } from "../lines.js";
import { type RunEnd, saveRun } from "../runs.js";
import type { Tag } from "../tag.js";
import type { RecordOptions } from "./record-options.js";

/** A run keeps at most this many lines; the rest are left out, and counted. */
const MAX_RUN_LINES = 5_000;

export type Collector = ReturnType<typeof collectLines>;

/** Keeps the tagged lines, up to MAX_RUN_LINES, and the run's notes, passing each on as it comes. */
export function collectLines({ onLine, onStatus }: RecordOptions) {
  const lines: LogLine[] = [];
  const notes: string[] = [];
  let leftOut = 0;
  return {
    add: (line: LogLine | undefined) => {
      if (line === undefined) return;
      if (lines.length < MAX_RUN_LINES) {
        lines.push(line);
        onLine?.(line);
        return;
      }
      if (leftOut === 0)
        onStatus?.(`The run is full at ${MAX_RUN_LINES} lines; later lines are counted, not kept.`);
      leftOut++;
    },
    note: (text: string) => {
      notes.push(text);
      onStatus?.(text);
    },
    save: (folder: string, tag: Tag, end?: RunEnd) => {
      const full = `Kept the first ${MAX_RUN_LINES} lines and left out ${leftOut} more.`;
      return saveRun(folder, tag, lines, leftOut === 0 ? notes : [...notes, full], end);
    },
  };
}
