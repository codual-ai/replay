import { createHash, randomBytes } from "node:crypto";

/** What every probe's marker comment holds, before its id. */
export const MARKER_TEXT = "replay-probe:";

/** A probe's id: 8 random hex digits, then 8 that check the statement the probe was written with. */
export const PROBE_ID = /^[0-9a-f]{16}$/;

/** A line ending in a probe's marker comment: the code before it, and the probe's id. */
const MARKED = /^(.*) \/\/ replay-probe:([0-9a-f]{16})$/;

/** A probe's tag, as its message starts. */
export const TAG_IN_PROBE = /"\[([A-Za-z0-9._-]{1,64})\] /;

const check = (nonce: string, statement: string) =>
  createHash("sha256").update(`${nonce} ${statement}`).digest("hex").slice(0, 8);

/** A new probe id for `statement`, other than the `taken` ones. */
export function probeId(statement: string, taken: ReadonlySet<string>): string {
  let id: string;
  do {
    const nonce = randomBytes(4).toString("hex");
    id = `${nonce}${check(nonce, statement)}`;
  } while (taken.has(id));
  return id;
}

/** The comment that marks a probe's line, so it is always found and removed exactly. */
export const markerComment = (id: string) => `// ${MARKER_TEXT}${id}`;

/** The id in a line's trailing marker comment, and whether the code before it is exactly the statement Replay wrote. */
export function readMarker(content: string): { id: string; isAsWritten: boolean } | undefined {
  const [, statement = "", id = ""] = MARKED.exec(content.trim()) ?? [];
  if (id === "") return undefined;
  return { id, isAsWritten: check(id.slice(0, 8), statement.trim()) === id.slice(8) };
}
