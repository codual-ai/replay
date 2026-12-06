import { parseArgs } from "node:util";
import {
  matchingEntries,
  networkList,
  networkNotes,
  parseRunRef,
  parseStatusFilter,
  readNetwork,
} from "@codual/replay";
import { resolveAppFolder } from "./app-folder.js";

/**
 * `replay network <run> [folder]`: the requests a launched run's app made, one line each, filtered by `--url`,
 * `--status` and `--method`; `--json` prints the matching entries in full, one JSON line each.
 */
export async function network(args: readonly string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      url: { type: "string" },
      status: { type: "string" },
      method: { type: "string" },
      json: { type: "boolean", default: false },
    },
  });
  const [runText, folderText, ...extra] = positionals;
  if (runText === undefined) throw new Error("Name a run, such as replay network last or replay network 3.");
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  const filter = {
    urlContains: values.url,
    status: values.status === undefined ? undefined : parseStatusFilter(values.status),
    method: values.method,
  };
  const saved = await readNetwork(await resolveAppFolder(folderText), parseRunRef(runText));
  if (!values.json) {
    process.stdout.write(`${networkList(saved, filter).join("\n")}\n`);
    return;
  }
  for (const note of networkNotes(saved)) process.stderr.write(`${note}\n`);
  for (const entry of matchingEntries(saved, filter)) process.stdout.write(`${JSON.stringify(entry)}\n`);
}
