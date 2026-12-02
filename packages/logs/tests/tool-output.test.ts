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

  it("says to install Xcode when the tool isn't there", async () => {
    vi.stubEnv("PATH", await tempFolder());
    await expect(toolOutput("xcrun", ["atos"], { timeoutMs: 5_000 })).rejects.toThrow(
      new Error(
        "xcrun wasn't found. Xcode's command-line tools are needed: install Xcode, then run xcode-select --install.",
      ),
    );
  });
});
