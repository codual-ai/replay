import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { replaySubfolderInside } from "../debug-logs/project-file.js";
import { runSubfolder } from "../runs.js";
import type { NetworkEntry } from "./network-entry.js";
import { redactEntry } from "./redact-entry.js";

const NETWORK_FILE = "network.jsonl";

/** Where a run's requests are saved. */
export const networkFile = (folder: string, id: number) =>
  path.join(folder, ".replay", runSubfolder(id), NETWORK_FILE);

/** What saving hides: exact values as `[secret]`, and the values of these fields as `[hidden]`. */
export interface Hiding {
  secrets: readonly string[];
  hideFields: readonly string[];
}

/** Saves the run's requests, redacted as `hiding` says, as JSON lines in `.replay/runs/<id>/network.jsonl`. */
export async function saveNetwork(
  folder: string,
  id: number,
  entries: readonly NetworkEntry[],
  { secrets, hideFields }: Hiding,
): Promise<void> {
  const file = path.join(await replaySubfolderInside(folder, runSubfolder(id)), NETWORK_FILE);
  // A link, or a file left by an earlier run of this number, would otherwise stay in its place.
  await rm(file, { force: true });
  if (entries.length === 0) return;
  const lines = entries.map((entry) => `${JSON.stringify(redactEntry(entry, secrets, hideFields))}\n`);
  await writeFile(file, lines.join(""), { flag: "wx" });
}
