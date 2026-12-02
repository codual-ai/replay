import { parseArgs } from "node:util";
import { compareRuns, comparisonMarkdown, comparisonText, parseRunRef, parseTag } from "@codual/replay";
import { resolveAppFolder } from "./app-folder.js";

/**
 * `replay compare <runA> <runB> [folder]`: the lines that changed between two runs, paired by label. Runs are numbers,
 * or `last` and `previous` for a tag; `--markdown` prints it for a pull request.
 */
export async function compare(args: readonly string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      tag: { type: "string" },
      markdown: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
    },
  });
  const [runA, runB, folderText, ...extra] = positionals;
  if (runA === undefined || runB === undefined)
    throw new Error("Name two runs, such as replay compare previous last or replay compare 2 3.");
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  const comparison = await compareRuns(await resolveAppFolder(folderText), {
    runA: parseRunRef(runA),
    runB: parseRunRef(runB),
    tag: values.tag === undefined ? undefined : parseTag(values.tag),
  });
  const options = { showAll: values.all };
  if (values.markdown) {
    process.stdout.write(`${comparisonMarkdown(comparison, options)}\n`);
    return;
  }
  for (const warning of comparison.warnings) process.stderr.write(`${warning}\n`);
  process.stdout.write(`${comparisonText(comparison, options)}\n`);
}
