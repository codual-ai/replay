import { parseArgs } from "node:util";
import { eventGroups, eventList, eventNotes, matchingEvents, parseRunRef, readEvents } from "@codual/replay";
import { resolveAppFolder } from "./app-folder.js";

/**
 * `replay events <run> [folder]`: the analytics events a launched run's app sent, grouped by name with counts and
 * request numbers; `--list` shows one line per event, `--json` prints the events in full, and `--name` filters.
 */
export async function events(args: readonly string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      name: { type: "string" },
      list: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
  });
  const [runText, folderText, ...extra] = positionals;
  if (runText === undefined) throw new Error("Name a run, such as replay events last or replay events 3.");
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  if (values.list && values.json) throw new Error("Pick one of --list and --json.");
  const filter = { nameContains: values.name };
  const run = await readEvents(await resolveAppFolder(folderText), parseRunRef(runText));
  if (!values.json) {
    const lines = values.list ? eventList(run, filter) : eventGroups(run, filter);
    process.stdout.write(`${lines.join("\n")}\n`);
    return;
  }
  for (const note of eventNotes(run)) process.stderr.write(`${note}\n`);
  for (const event of matchingEvents(run, filter)) process.stdout.write(`${JSON.stringify(event)}\n`);
}
