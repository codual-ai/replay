import { startTool } from "@codual/runner";
import { adviseOnXcode } from "./xcode-advice.js";

/** Output past this many lines is left out; the tools run here print a handful. */
const MAX_LINES = 1_000;

/**
 * Runs `tool` under the runner's supervisor, so it stops if Replay is killed, and returns the lines it printed that
 * `isWanted` accepts (all unless given): the first 1,000, or with `keep: "last"` the last 1,000. Fails when it exits
 * with an error, or is stopped after `timeoutMs` or once `signal` aborts.
 */
export async function toolOutput(
  tool: string,
  args: readonly string[],
  {
    timeoutMs,
    signal,
    keep = "first",
    isWanted = () => true,
  }: {
    timeoutMs: number;
    signal?: AbortSignal | undefined;
    keep?: "first" | "last";
    isWanted?: (line: string) => boolean;
  },
): Promise<string[]> {
  signal?.throwIfAborted();
  const lines: string[] = [];
  const running = startTool(tool, args, (line) => {
    if (!isWanted(line)) return;
    if (lines.length === MAX_LINES) {
      if (keep === "first") return;
      lines.shift();
    }
    lines.push(line);
  });
  const stop = () => void running.stop();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const { code, stderr } = await running.exited;
    signal?.throwIfAborted();
    // A stopped tool may still exit 0, with only part of its output.
    if (timedOut) throw new Error(`${tool} ${args[0]} took longer than ${timeoutMs / 1000} seconds`);
    if (code !== 0) {
      const failure = `${tool} ${args[0]} failed: ${stderr || `exit code ${code ?? "none"}`}`;
      throw new Error(adviseOnXcode(tool, stderr) ?? failure);
    }
    return lines;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
