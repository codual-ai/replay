import { bootedSimulator } from "../booted-simulator.js";
import type { Run } from "../runs.js";
import type { Tag } from "../tag.js";
import { timeoutSignal } from "../timeout-signal.js";
import { anySignal, whenAborted } from "./abort-signals.js";
import { collectLines } from "./collect-lines.js";
import type { RecordOptions } from "./record-options.js";
import { drainLog, logStoppedNote, startUnifiedLog } from "./unified-log-stream.js";

export interface AttachOptions extends RecordOptions {
  /** The booted simulator's name or UDID, when several are booted. */
  device?: string | undefined;
}

/** Saves the unified log lines holding `tag` from the booted simulator, until `seconds` pass or `signal` aborts. */
export async function recordAttached(folder: string, tag: Tag, options: AttachOptions = {}): Promise<Run> {
  const udid = await bootedSimulator(options.device);
  const lines = collectLines(options);
  const log = await startUnifiedLog(udid, tag, lines.add, options.signal);
  try {
    options.onStatus?.(`Showing unified log lines with [${tag}] from simulator ${udid}.`);
    const exit = await Promise.race([log.exited, whenAborted(endOfCapture(options.signal, options.seconds))]);
    if (exit === undefined) await drainLog(options.hurry);
    else lines.note(logStoppedNote(exit));
  } finally {
    await log.stop(options.hurry);
  }
  return lines.save(folder, tag);
}

/** A signal that aborts when the user stops or, with `seconds`, when the time is up. */
const endOfCapture = (signal: AbortSignal | undefined, seconds: number | undefined) =>
  anySignal(signal, seconds === undefined ? undefined : timeoutSignal(seconds * 1000));
