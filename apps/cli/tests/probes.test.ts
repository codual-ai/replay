import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probes } from "../src/probes.js";

const SOURCE = 'struct TablesScreen: View {\n    var body: some View {\n        Text("Tables")\n    }\n}\n';
let folder = "";

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "replay-cli-test-"));
  await writeFile(path.join(folder, "TablesScreen.swift"), SOURCE);
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

const source = () => readFile(path.join(folder, "TablesScreen.swift"), "utf8");

describe("replay probes", () => {
  it("adds a probe at <file>:<line>, fails check while it's there, and removes it", async () => {
    await probes(["add", "CDL-2", "TablesScreen.swift:3", "tables appeared"], folder);
    expect(await source()).toContain('        let _ = print("[CDL-2] tables appeared") // replay-probe:');
    await expect(probes(["check"], folder)).rejects.toThrow(/^Replay's probes are still in the code:\n/);
    await probes(["remove", "CDL-2"], folder);
    expect(await source()).toBe(SOURCE);
    await expect(probes(["check"], folder)).resolves.toBeUndefined();
  });

  it("fails remove when a probe was edited since, so the commit doesn't go ahead", async () => {
    await probes(["add", "CDL-2", "TablesScreen.swift:3", "--expression", "count"], folder);
    await writeFile(path.join(folder, "TablesScreen.swift"), (await source()).replace("count", "total"));
    await expect(probes(["remove"], folder)).rejects.toThrow(
      /^Removed 0 probes\.\nRemove these by hand:\n[0-9a-f]{16} · CDL-2 · TablesScreen.swift:3 · left in place, edited since$/,
    );
    await expect(probes(["check"], folder)).rejects.toThrow("still in the code");
  });

  it.each([
    [["add", "CDL-2", "TablesScreen.swift"]],
    [["add", "CDL-2", "TablesScreen.swift:x"]],
    [["list", "CDL-2", "extra"]],
    [["undo"]],
  ])("refuses %j", async (args) => {
    await expect(probes(args, folder)).rejects.toThrow();
    expect(await source()).toBe(SOURCE);
  });

  it("fails check when a file holding the marker can't be read", async () => {
    await writeFile(
      path.join(folder, "broken.ts"),
      Buffer.from([0xff, 0x0a, ...Buffer.from("// replay-probe:\n")]),
    );
    await expect(probes(["check"], folder)).rejects.toThrow(
      "Couldn't check broken.ts: broken.ts isn't a text file.",
    );
  });
});
