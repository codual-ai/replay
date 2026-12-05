import { type Tag, tagSchema } from "../tag.js";
import type { DebugLogState, DebugLogStatus } from "./debug-log-status.js";
import { type DebugLog, debugLogKey } from "./ledger.js";
import { lineHash } from "./line-hash.js";
import type { MarkedLine } from "./marked-lines.js";
import { TAG_IN_DEBUG_LOG } from "./marker.js";

export const gone = (debugLog: DebugLog): DebugLogStatus => ({ debugLog, state: { kind: "gone" } });

/** Where each listed debug log is: found once and as added, changed or found more than once, or not found. */
export function listedStates(
  marked: ReadonlyMap<string, MarkedLine[]>,
  debugLogs: readonly DebugLog[],
): DebugLogStatus[] {
  return debugLogs.map((debugLog) => ({
    debugLog,
    state: stateOf(marked.get(debugLog.id) ?? [], debugLog.hash),
  }));
}

/** The debug logs found in the file by their marker that the list doesn't hold there, for the tag if one is given. */
export function unlistedStates(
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
