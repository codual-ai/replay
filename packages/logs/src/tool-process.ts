import { spawn } from "node:child_process";
import { KILL_NOW, STOP_GRACE_MS, supervisedArgs } from "@codual/replay-runner";

/** A long-running tool whose output is read line by line. */
export interface ToolProcess {
  /** Settles when the tool exits, with its exit code (null when a signal ended it) and the end of its stderr. */
  exited: Promise<ToolExit>;
  /**
   * Stops the tool and waits for it to exit; when `hurry` aborts, the tool is killed at once instead of given time.
   * Safe to call more than once, and after it exited.
   */
  stop(hurry?: AbortSignal): Promise<void>;
}

export interface ToolExit {
  code: number | null;
  stderr: string;
}

// Far above any one log event, so only endless output is ever cut.
const MAX_LINE_LENGTH = 1_000_000;
const MAX_STDERR_LENGTH = 2_000;
/** Starts `tool` without a shell and calls `onLine` with each line it writes to stdout. */
export function startTool(
  tool: string,
  args: readonly string[],
  onLine: (line: string) => void,
): ToolProcess {
  const child = spawn(process.execPath, supervisedArgs(tool, args), { stdio: ["pipe", "pipe", "pipe"] });
  const lines = lineSplitter(onLine);
  child.stdout.setEncoding("utf8").on("data", lines.write).on("end", lines.end);
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-MAX_STDERR_LENGTH);
  });
  const exited = new Promise<ToolExit>((resolve) => {
    child.on("close", (code) => resolve({ code, stderr: stderr.trim() }));
    child.on("error", (error) => resolve({ code: null, stderr: error.message }));
  });
  const isRunning = () => child.exitCode === null && child.signalCode === null;
  const killNow = () => isRunning() && child.kill(KILL_NOW);
  const stop = async (hurry?: AbortSignal) => {
    if (isRunning()) child.kill("SIGTERM");
    if (hurry?.aborted) killNow();
    hurry?.addEventListener("abort", killNow, { once: true });
    // The supervisor stops the tool within its own grace period; this only covers a supervisor that hangs.
    const timer = setTimeout(() => child.kill("SIGKILL"), 2 * STOP_GRACE_MS);
    await exited;
    clearTimeout(timer);
    hurry?.removeEventListener("abort", killNow);
  };
  return { exited, stop };
}

/** Splits a text stream into lines; a line longer than MAX_LINE_LENGTH is cut into pieces. */
export function lineSplitter(onLine: (line: string) => void): { write(chunk: string): void; end(): void } {
  let pending = "";
  return {
    write: (chunk) => {
      const parts = (pending + chunk).split("\n");
      pending = parts.pop() ?? "";
      for (const part of parts) onLine(part);
      while (pending.length > MAX_LINE_LENGTH) {
        onLine(pending.slice(0, MAX_LINE_LENGTH));
        pending = pending.slice(MAX_LINE_LENGTH);
      }
    },
    end: () => {
      if (pending !== "") onLine(pending);
      pending = "";
    },
  };
}
