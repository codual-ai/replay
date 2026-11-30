import { startTool } from "@codual/runner";

/** Output past this many lines is left out; the tools run here print a handful. */
const MAX_LINES = 1_000;

/**
 * Runs `tool` under the runner's supervisor, so it stops if Replay is killed, and returns the lines it printed. Fails
 * when it exits with an error, and stops it after `timeoutMs` or once `signal` aborts.
 */
export async function toolOutput(
  tool: string,
  args: readonly string[],
  { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal | undefined },
): Promise<string[]> {
  signal?.throwIfAborted();
  const lines: string[] = [];
  const running = startTool(tool, args, (line) => {
    if (lines.length < MAX_LINES) lines.push(line);
  });
  const stop = () => void running.stop();
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const { code, stderr } = await running.exited;
    signal?.throwIfAborted();
    if (code !== 0) throw new Error(`${tool} ${args[0]} failed: ${stderr || `exit code ${code ?? "none"}`}`);
    return lines;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
