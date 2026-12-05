import type { DebugLogList, DebugLogState, DebugLogStatus } from "./debug-log-status.js";
import type { AddedDebugLog } from "./debug-logs.js";

const where = ({ debugLog, state }: DebugLogStatus) => {
  if (state.kind === "placed") return `${debugLog.file}:${state.line}`;
  if (state.kind === "edited") return `${debugLog.file}:${state.lines.join(",")}`;
  return debugLog.file;
};

const STATE_NOTES: Record<DebugLogState["kind"], string> = {
  placed: "",
  edited: " · left in place, edited since",
  gone: " · no longer in the file",
};

/** What adding did: the debug log's id, where it went and its line. */
export const addedReport = ({ debugLog, line, text }: AddedDebugLog) =>
  `Added debug log ${debugLog.id} to ${debugLog.file}:${line}: ${text}`;

/** One line per debug log: its id, tag and place, and a note when it isn't as added. */
export function debugLogList(statuses: readonly DebugLogStatus[]): string {
  if (statuses.length === 0) return "No debug logs.";
  return statuses
    .map((status) => {
      return `${status.debugLog.id} · ${status.debugLog.tag ?? "untagged"} · ${where(status)}${STATE_NOTES[status.state.kind]}`;
    })
    .join("\n");
}

/** The debug logs found, then the files that couldn't be checked, then what couldn't be looked through. */
export const listReport = ({ statuses, unchecked, notes }: DebugLogList) =>
  [debugLogList(statuses), ...unchecked, ...notes].join("\n");

/** What removing did: how many lines it deleted, the debug logs it left in place and why, and what it couldn't check. */
export function removalReport({ statuses, unchecked, notes }: DebugLogList): string {
  const removed = statuses.filter(({ state }) => state.kind === "placed").length;
  const left = statuses.filter(({ state }) => state.kind === "edited");
  const heading = `Removed ${removed} ${removed === 1 ? "debug log" : "debug logs"}.`;
  const leftText = left.length === 0 ? [] : ["Remove these by hand:", debugLogList(left)];
  return [heading, ...leftText, ...unchecked, ...notes].join("\n");
}
