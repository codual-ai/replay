import path from "node:path";
import { outcomeLine, type Run, runPath, runTitle } from "@codual/replay-logs";

/** Tells the person where the run was saved, how it ended when that is news, and its notes. */
export function writeSavedRun(folder: string, run: Run): void {
  const saved = path.relative(process.cwd(), runPath(folder, run.id));
  const ended = outcomeLine(run.id, run.outcome);
  const lines = [
    `${runTitle(run)} · saved in ${saved}`,
    ...(ended === undefined ? [] : [ended]),
    ...run.notes,
  ];
  process.stderr.write(`\n${lines.join("\n")}\n`);
}
