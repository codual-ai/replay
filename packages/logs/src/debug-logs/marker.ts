import { createHash, randomBytes } from "node:crypto";

/** What every debug log's marker comment holds, before its id. */
export const MARKER_TEXT = "replay-log:";

/** A debug log's id: 8 random hex digits, then 8 that check the statement the debug log was written with. */
export const DEBUG_LOG_ID = /^[0-9a-f]{16}$/;

/** A line ending in a debug log's marker comment: the code before it, and the debug log's id. */
const MARKED = /^(.*) \/\/ replay-log:([0-9a-f]{16})$/;

/** A debug log's tag, as its message starts. */
export const TAG_IN_DEBUG_LOG = /"\[([A-Za-z0-9._-]{1,64})\] /;

const check = (nonce: string, statement: string) =>
  createHash("sha256").update(`${nonce} ${statement}`).digest("hex").slice(0, 8);

/** A new debug log id for `statement`, other than the `taken` ones. */
export function debugLogId(statement: string, taken: ReadonlySet<string>): string {
  let id: string;
  do {
    const nonce = randomBytes(4).toString("hex");
    id = `${nonce}${check(nonce, statement)}`;
  } while (taken.has(id));
  return id;
}

/** The comment that marks a debug log's line, so it is always found and removed exactly. */
export const markerComment = (id: string) => `// ${MARKER_TEXT}${id}`;

/** The id in a line's trailing marker comment, and whether the code before it is exactly the statement Replay wrote. */
export function readMarker(content: string): { id: string; isAsWritten: boolean } | undefined {
  const [, statement = "", id = ""] = MARKED.exec(content.trim()) ?? [];
  if (id === "") return undefined;
  return { id, isAsWritten: check(id.slice(0, 8), statement.trim()) === id.slice(8) };
}
