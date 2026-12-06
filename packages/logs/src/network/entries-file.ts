import { readFile } from "node:fs/promises";
import { hasCode } from "../has-code.js";
import { parseJson } from "../json.js";
import { type NetworkEntry, networkEntrySchema } from "./network-entry.js";

/** The lines of a file of JSON lines; undefined when there is no file. */
export async function readJsonLines(file: string): Promise<string[] | undefined> {
  const text = await readFile(file, "utf8").catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  });
  return text?.split("\n").filter((line) => line !== "");
}

/** The entries among the lines, one per line, and how many lines aren't one. */
export function parseEntries(lines: readonly string[]): { entries: NetworkEntry[]; unreadable: number } {
  const entries = lines.flatMap((line) => {
    const parsed = networkEntrySchema.safeParse(parseJson(line));
    return parsed.success ? [parsed.data] : [];
  });
  return { entries, unreadable: lines.length - entries.length };
}
