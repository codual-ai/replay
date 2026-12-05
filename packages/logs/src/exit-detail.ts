import type { ToolExit } from "@codual/runner";

/** Why a tool failed: what it wrote to stderr, or else its exit code. Empty when it exited with 0. */
export const exitDetail = ({ code, stderr }: ToolExit) =>
  code === 0 ? "" : stderr || `Exit code ${code ?? "none"}.`;
