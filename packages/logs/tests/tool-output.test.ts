import { describe, expect, it, vi } from "vitest";
import { toolOutput } from "../src/tool-output.js";
import { tempFolder } from "./helpers/fake-tools.js";

describe("reading a tool's output", () => {
  it("fails when the tool runs out of time, even if it then exits cleanly", async () => {
    const quitsCleanlyWhenStopped = "trap 'exit 0' TERM; echo partial; while :; do sleep 0.05; done";
    await expect(toolOutput("sh", ["-c", quitsCleanlyWhenStopped], { timeoutMs: 300 })).rejects.toThrow(
      "sh -c took longer than 0.3 seconds",
    );
  });

  it("keeps the first 1,000 lines, or the last with keep last", async () => {
    const first = await toolOutput("seq", ["1", "1002"], { timeoutMs: 5_000 });
    const last = await toolOutput("seq", ["1", "1002"], { timeoutMs: 5_000, keep: "last" });
    expect([first.length, first[0], first.at(-1)]).toEqual([1_000, "1", "1000"]);
    expect([last.length, last[0], last.at(-1)]).toEqual([1_000, "3", "1002"]);
  });

  it("counts only the wanted lines toward the 1,000", async () => {
    const isWanted = (line: string) => line === "1" || Number(line) > 1_000;
    const lines = await toolOutput("seq", ["1", "3000"], { timeoutMs: 5_000, keep: "last", isWanted });
    expect([lines.length, lines[0], lines.at(-1)]).toEqual([1_000, "2001", "3000"]);
  });

  it("says to install Xcode when the tool isn't there", async () => {
    vi.stubEnv("PATH", await tempFolder());
    await expect(toolOutput("xcrun", ["atos"], { timeoutMs: 5_000 })).rejects.toThrow(
      new Error(
        "xcrun wasn't found. Xcode's command-line tools are needed: install Xcode, then run xcode-select --install.",
      ),
    );
  });
});
