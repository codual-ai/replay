import type { RunRef } from "../compare/compare-runs.js";
import { listRuns, type RunHeader } from "../runs.js";
import { parseEntries, readJsonLines } from "./entries-file.js";
import { NETWORK_NOTE } from "./network-capture.js";
import { type NetworkEntry, networkEntrySchema } from "./network-entry.js";
import { networkFile } from "./network-file.js";

/** A saved run's requests, oldest first, and why there are none when they couldn't be recorded. */
export interface RunNetwork {
  id: number;
  entries: NetworkEntry[];
  /** Saved lines that aren't a request. */
  unreadable: number;
  /** The run's notes about recording its requests. */
  notes: string[];
  /** Runs `last` or `previous` passed over, as they can't be read. */
  passedOver: string[];
}

/** The requests of a run, named by its number, or the newest run (`last`) or the one before it (`previous`). */
export async function readNetwork(folder: string, ref: RunRef): Promise<RunNetwork> {
  const { header, passedOver } = await findRun(folder, ref);
  const lines = (await readJsonLines(networkFile(folder, header.id))) ?? [];
  const runNotes = header.notes.filter((note) => note.startsWith(NETWORK_NOTE));
  return {
    id: header.id,
    ...parseEntries(lines, networkEntrySchema),
    notes: runNotes,
    passedOver: passedOver.map((id) => `Run ${id} can't be read, so ${ref} passed over it.`),
  };
}

/** The run, and the unreadable runs newer than it that `last` or `previous` passed over. */
async function findRun(folder: string, ref: RunRef): Promise<{ header: RunHeader; passedOver: number[] }> {
  const listed = await listRuns(folder);
  const runs = listed.flatMap((run) => (run.kind === "run" ? [run.header] : []));
  if (typeof ref === "number") {
    const unreadable = listed.find((run) => run.kind === "unreadable" && run.id === ref);
    if (unreadable?.kind === "unreadable") throw new Error(unreadable.reason);
    const run = runs.find((each) => each.id === ref);
    if (run === undefined) throw new Error(`There is no run ${ref}.`);
    return { header: run, passedOver: [] };
  }
  const run = runs.at(ref === "last" ? -1 : -2);
  const unreadable = listed.flatMap((each) => (each.kind === "unreadable" ? [each.id] : []));
  if (run !== undefined) return { header: run, passedOver: unreadable.filter((id) => id > run.id) };
  throw new Error(
    runs.length === 0 ? "There are no runs yet." : "There is only one run, so no previous one.",
  );
}
