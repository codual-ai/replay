import { createHash } from "node:crypto";

/** The hash a debug log's line is checked against; indentation is left out, so reindenting isn't an edit. */
export const lineHash = (line: string) => createHash("sha256").update(line.trim()).digest("hex");
