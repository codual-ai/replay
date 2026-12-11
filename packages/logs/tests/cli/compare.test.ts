import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compare } from "../../src/cli/compare.js";

let folder = "";

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "replay-cli-test-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

async function saveRun(id: number, tag: string, texts: readonly string[]) {
  const header = { tag, lineCount: texts.length, notes: [] };
  const lines = texts.map((text, index) => ({ time: index, source: "print", text }));
  await mkdir(path.join(folder, ".replay", "runs"), { recursive: true });
  const content = [header, ...lines].map((entry) => `${JSON.stringify(entry)}\n`).join("");
  await writeFile(path.join(folder, ".replay", "runs", `${id}.log`), content);
}

function captured() {
  const output = { stdout: "", stderr: "" };
  vi.spyOn(process.stdout, "write").mockImplementation((text) => {
    output.stdout += String(text);
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((text) => {
    output.stderr += String(text);
    return true;
  });
  return output;
}

describe("replay compare", () => {
  it("prints the markdown for the folder's last two runs of a tag", async () => {
    await saveRun(1, "TASK-123", ["[TASK-123] subtotal: 0.0", "[TASK-123] items: 2"]);
    await saveRun(2, "TASK-123", ["[TASK-123] subtotal: 42.0", "[TASK-123] items: 2"]);
    const output = captured();
    await compare(["last", "previous", folder, "--markdown", "--all"]);
    expect(output.stdout).toBe(
      [
        "**Run 1 → run 2 · TASK-123** · 1 line changed · 0 new · 0 gone · 1 unchanged",
        "> No screenshots side by side: runs 1 and 2 have none (an older or attached run, or taking one failed).",
        "",
        "| Line | Before | After |",
        "| --- | --- | --- |",
        "| `subtotal:` | `0.0` | `42.0` |",
        "| `items:` | `2` | `2` |",
        "",
      ].join("\n"),
    );
  });

  it("writes warnings to stderr, apart from the comparison", async () => {
    await saveRun(1, "TASK-123", ["[TASK-123] a: 1"]);
    await saveRun(2, "TASK-9", ["[TASK-9] a: 2"]);
    const output = captured();
    await compare(["1", "2", folder]);
    expect(output.stderr).toBe("Run 1 is for TASK-123 and run 2 for TASK-9; compared all the same.\n");
    expect(output.stdout).toContain("Changed:\n  a: 1 → 2\n");
  });

  it.each([
    [["last"], "Name two runs"],
    [["last", "previous", ".", "extra"], "Unknown arguments: extra."],
    [["newest", "last"], "Name a run by its number, or last or previous, not newest."],
    [["previous", "last", ".", "--tag", "add"], "can't be tags"],
  ])("refuses %j", async (args, message) => {
    await expect(compare(args)).rejects.toThrow(message);
  });
});
