import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRecordLine } from "../../src/cli/record-line.js";
import { replayCommand, run } from "../../src/cli/run.js";
import { parseStepName, parseTag } from "../../src/index.js";

describe("replay run", () => {
  it("takes a tag and exactly one of --record and --steps", async () => {
    await expect(run([])).rejects.toThrow("Name the tag to capture.");
    const usage =
      "Record steps with replay run <tag> --record <name>, or replay them with replay run <tag> --steps <name>.";
    await expect(run(["TASK-1"])).rejects.toThrow(usage);
    await expect(run(["TASK-1", "--record", "a", "--steps", "b"])).rejects.toThrow(usage);
    await expect(run(["TASK-1", "--steps", "../deck"])).rejects.toThrow("A steps name is 1 to 64 letters");
  });

  it("suggests a replay command that quotes a folder the shell would split", () => {
    const command = (folder: string) =>
      replayCommand(parseTag("TASK-1"), path.resolve(folder), parseStepName("deck"));
    expect(command(".")).toBe("replay run TASK-1 --steps deck");
    expect(command("../MyApp")).toBe(
      `replay run TASK-1 ${path.sep === "/" ? "../MyApp" : "'..\\MyApp'"} --steps deck`,
    );
    expect(command("../My App")).toBe(`replay run TASK-1 '..${path.sep}My App' --steps deck`);
    expect(command("../Bob's App")).toBe(`replay run TASK-1 '..${path.sep}Bob'\\''s App' --steps deck`);
  });

  it("puts a dash-prefixed tag after the option delimiter", () => {
    const command = (folder: string) =>
      replayCommand(parseTag("-demo"), path.resolve(folder), parseStepName("deck"));
    expect(command(".")).toBe("replay run --steps deck -- -demo");
    expect(command("../My App")).toBe(`replay run --steps deck -- -demo '..${path.sep}My App'`);
  });
});

describe("a line typed while recording", () => {
  it("reads taps, quoted or not, with --confirm before the name", () => {
    expect(parseRecordLine("tap Create a table")).toEqual({
      ok: true,
      command: { kind: "tap", name: "Create a table", confirm: false },
    });
    expect(parseRecordLine(`tap "Start playing"`)).toMatchObject({ command: { name: "Start playing" } });
    expect(parseRecordLine("tap --confirm Delete table")).toEqual({
      ok: true,
      command: { kind: "tap", name: "Delete table", confirm: true },
    });
  });

  it("reads typing, password steps, swipes, screen and done", () => {
    expect(parseRecordLine("password")).toEqual({ ok: true, command: { kind: "sign-in" } });
    expect(parseRecordLine("type  hello world")).toMatchObject({
      command: { kind: "type", text: "hello world" },
    });
    expect(parseRecordLine("swipe left Cards")).toEqual({
      ok: true,
      command: { kind: "swipe", direction: "left", name: "Cards", confirm: false },
    });
    expect(parseRecordLine("swipe up")).toMatchObject({
      command: { kind: "swipe", direction: "up", name: undefined },
    });
    expect(parseRecordLine(" done ")).toEqual({ ok: true, command: { kind: "done" } });
    expect(parseRecordLine("screen")).toEqual({ ok: true, command: { kind: "screen" } });
  });

  it("explains what it can't read", () => {
    expect(parseRecordLine("tap")).toEqual({ ok: false, error: "Name what to tap: tap <name>." });
    expect(parseRecordLine("swipe sideways")).toMatchObject({ ok: false });
    expect(parseRecordLine("press Deck")).toMatchObject({
      ok: false,
      error: expect.stringContaining(`Unknown command "press"`),
    });
  });
});
