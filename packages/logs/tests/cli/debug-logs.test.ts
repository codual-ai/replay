import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { debugLogs, isDebugLogCommand } from "../../src/cli/debug-logs.js";
import { logs } from "../../src/cli/logs.js";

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

describe("replay logs", () => {
  it("adds a debug log at <file>:<line>, fails check while it's there, and removes it", async () => {
    await debugLogs(["add", "CDL-2", "TablesScreen.swift:3", "tables appeared"], folder);
    expect(await source()).toContain('        let _ = print("[CDL-2] tables appeared") // replay-log:');
    await expect(debugLogs(["check"], folder)).rejects.toThrow(
      /^Replay's debug logs are still in the code:\n/,
    );
    await debugLogs(["remove", "CDL-2"], folder);
    expect(await source()).toBe(SOURCE);
    await expect(debugLogs(["check"], folder)).resolves.toBeUndefined();
  });

  it("fails remove when a debug log was edited since, so the commit doesn't go ahead", async () => {
    await debugLogs(["add", "CDL-2", "TablesScreen.swift:3", "--expression", "count"], folder);
    await writeFile(path.join(folder, "TablesScreen.swift"), (await source()).replace("count", "total"));
    await expect(debugLogs(["remove"], folder)).rejects.toThrow(
      /^Removed 0 debug logs\.\nRemove these by hand:\n[0-9a-f]{16} · CDL-2 · TablesScreen.swift:3 · left in place, edited since$/,
    );
    await expect(debugLogs(["check"], folder)).rejects.toThrow("still in the code");
  });

  it("adds, finds, checks and removes a Dart log with a literal dollar and interpolated expression", async () => {
    const original = "void pay(Cart cart) {\n  charge(cart);\n}\n";
    const file = path.join(folder, "cart.dart");
    await writeFile(file, original);
    await debugLogs(["add", "CDL-2", "cart.dart:2", "total $USD", "--expression", "cart.total"], folder);
    expect(await readFile(file, "utf8")).toContain(
      `  print("[CDL-2] total \\$USD: \${cart.total}"); // replay-log:`,
    );

    await rm(path.join(folder, ".replay"), { recursive: true });
    const stdout = vi.mocked(process.stdout.write);
    stdout.mockClear();
    await debugLogs(["list", "CDL-2"], folder);
    expect(stdout.mock.calls.map(([chunk]) => chunk).join("")).toContain("CDL-2 · cart.dart:2");
    await expect(debugLogs(["check"], folder)).rejects.toThrow("still in the code");
    await debugLogs(["remove", "CDL-2"], folder);
    expect(await readFile(file, "utf8")).toBe(original);
    await expect(debugLogs(["check"], folder)).resolves.toBeUndefined();
  });

  it.each([
    [["add", "CDL-2", "TablesScreen.swift"]],
    [["add", "CDL-2", "TablesScreen.swift:x"]],
    [["list", "CDL-2", "extra"]],
    [["undo"]],
  ])("refuses %j", async (args) => {
    await expect(debugLogs(args, folder)).rejects.toThrow();
    expect(await source()).toBe(SOURCE);
  });

  it("fails check when a file holding the marker can't be read", async () => {
    await writeFile(
      path.join(folder, "broken.ts"),
      Buffer.from([0xff, 0x0a, ...Buffer.from("// replay-log:\n")]),
    );
    await expect(debugLogs(["check"], folder)).rejects.toThrow(
      "Couldn't check broken.ts: broken.ts isn't a text file.",
    );
  });

  it("takes add, list, remove and check under replay logs, and anything else as a tag", async () => {
    expect(["add", "list", "remove", "check"].every(isDebugLogCommand)).toBe(true);
    expect(isDebugLogCommand("CDL-2")).toBe(false);
    await expect(logs(["list", "CDL-2", "extra"])).rejects.toThrow("Unknown arguments: extra.");
    await expect(logs(["CDL-2", ".", "--attach", "--no-network"])).rejects.toThrow(
      "--no-network goes with a launch, not --attach.",
    );
  });
});
