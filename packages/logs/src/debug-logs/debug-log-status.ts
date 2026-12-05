import type { Tag } from "../tag.js";
import type { DebugLog } from "./ledger.js";

/** Where a debug log is now: still as added, changed since, or no longer there. */
export type DebugLogState =
  | { kind: "placed"; line: number }
  | { kind: "edited"; lines: readonly number[] }
  | { kind: "gone" };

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
