import { readFile } from "node:fs/promises";
import type { z } from "zod";
import { hasCode } from "../has-code.js";
import { parseJson } from "../json.js";

/** The lines of a file of JSON lines; undefined when there is no file. */
export async function readJsonLines(file: string): Promise<string[] | undefined> {
  const text = await readFile(file, "utf8").catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  });
  return text?.split("\n").filter((line) => line !== "");
}

/** The entries among the lines, one per line, as `schema` reads them, and how many lines aren't one. */
export function parseEntries<S extends z.ZodType>(
  lines: readonly string[],
  schema: S,
): { entries: z.infer<S>[]; unreadable: number } {
  const entries = lines.flatMap((line) => {
    const parsed = schema.safeParse(parseJson(line));
    return parsed.success ? [parsed.data] : [];
  });
  return { entries, unreadable: lines.length - entries.length };
}
