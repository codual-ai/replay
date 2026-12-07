import { parseArgs } from "node:util";
import {
  ATTACH_NOTE,
  displayLine,
  type LogLine,
  parseTag,
  recordAttached,
  recordLaunch,
} from "@codual/replay";
import { resolveAppFolder } from "./app-folder.js";
import { debugLogs, isDebugLogCommand } from "./debug-logs.js";
import { writeSavedRun } from "./saved-run.js";
import { listenForStops } from "./stop-signals.js";

/**
 * `replay logs <tag> [folder]`: shows and saves the app's lines holding the tag, launched or attached to. `replay logs
 * add|list|remove|check` manage debug logs instead.
 */
export async function logs(args: readonly string[]): Promise<void> {
  if (isDebugLogCommand(args[0])) return debugLogs(args);
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    allowNegative: true,
    options: {
      attach: { type: "boolean", default: false },
      device: { type: "string" },
      network: { type: "boolean", default: true },
    },
  });
  const [tagText, folderText, ...extra] = positionals;
  if (tagText === undefined) throw new Error("Name the tag to show, such as replay logs TASK-123.");
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  if (values.device !== undefined && !values.attach) throw new Error("--device only goes with --attach.");
  if (!values.network && values.attach) throw new Error("--no-network goes with a launch, not --attach.");
  const tag = parseTag(tagText);
  const folder = await resolveAppFolder(folderText);
  // The first Ctrl+C stops capturing and saves the run; a second one cuts the waits while stopping short.
  const stops = listenForStops();
  const options = {
    signal: stops.stop,
    hurry: stops.hurry,
    onLine: (line: LogLine) => process.stdout.write(`${displayLine(line)}\n`),
    onStatus: (text: string) => process.stderr.write(`${text}\n`),
  };
  try {
    if (values.attach) process.stderr.write(`${ATTACH_NOTE} Or run without --attach to catch print() too.\n`);
    const run = values.attach
      ? await recordAttached(folder, tag, { ...options, device: values.device })
      : await recordLaunch(folder, tag, { ...options, network: values.network });
    writeSavedRun(folder, run);
  } finally {
    stops.dispose();
  }
}
