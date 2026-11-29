import path from "node:path";
import { parseArgs } from "node:util";
import {
  ATTACH_NOTE,
  displayLine,
  type LogLine,
  parseTag,
  recordAttached,
  recordLaunch,
  runPath,
  runTitle,
} from "@codual/replay-logs";
import { debugLogs, isDebugLogCommand } from "./debug-logs.js";

const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * `replay logs <tag> [folder]`: shows and saves the app's lines holding the tag, launched or attached to. `replay logs
 * add|list|remove|check` manage debug logs instead.
 */
export async function logs(args: readonly string[]): Promise<void> {
  if (isDebugLogCommand(args[0])) return debugLogs(args);
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { attach: { type: "boolean", default: false }, device: { type: "string" } },
  });
  const [tagText, folderText = ".", ...extra] = positionals;
  if (tagText === undefined) throw new Error("Name the tag to show, such as replay logs TASK-123.");
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  if (values.device !== undefined && !values.attach) throw new Error("--device only goes with --attach.");
  const tag = parseTag(tagText);
  const folder = path.resolve(folderText);
  const stop = new AbortController();
  const hurry = new AbortController();
  // The first Ctrl+C stops capturing and saves the run; a second one cuts the waits while stopping short.
  const interrupt = () => {
    if (stop.signal.aborted) hurry.abort();
    else stop.abort(new Error("Stopped."));
  };
  for (const signal of STOP_SIGNALS) process.on(signal, interrupt);
  const options = {
    signal: stop.signal,
    hurry: hurry.signal,
    onLine: (line: LogLine) => process.stdout.write(`${displayLine(line)}\n`),
    onStatus: (text: string) => process.stderr.write(`${text}\n`),
  };
  try {
    if (values.attach) process.stderr.write(`${ATTACH_NOTE} Or run without --attach to catch print() too.\n`);
    const run = values.attach
      ? await recordAttached(folder, tag, { ...options, device: values.device })
      : await recordLaunch(folder, tag, options);
    const saved = path.relative(process.cwd(), runPath(folder, run.id));
    process.stderr.write(`\n${[`${runTitle(run)} · saved in ${saved}`, ...run.notes].join("\n")}\n`);
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, interrupt);
  }
}
