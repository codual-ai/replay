import { describe, expect, it } from "vitest";
import { toolOutput } from "../src/tool-output.js";

describe("reading a tool's output", () => {
  it("fails when the tool runs out of time, even if it then exits cleanly", async () => {
    const quitsCleanlyWhenStopped = "trap 'exit 0' TERM; echo partial; while :; do sleep 0.05; done";
    await expect(toolOutput("sh", ["-c", quitsCleanlyWhenStopped], { timeoutMs: 300 })).rejects.toThrow(
      "sh -c took longer than 0.3 seconds",
    );
  });
});
