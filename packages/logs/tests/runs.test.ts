import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { LogLine } from "../src/lines.js";
import { listRuns, readRun, runPath, runsFolder, saveRun } from "../src/runs.js";
import { parseTag } from "../src/tag.js";
import { tempFolder } from "./helpers/fake-tools.js";

const tag = parseTag("TASK-123");
const other = parseTag("TASK-9");
const START = Date.parse("2026-11-29T12:00:00.000Z");
const lines: LogLine[] = [
  { time: START + 20, source: "log", text: "[TASK-123] paid" },
  { time: START, source: "print", text: "[TASK-123] cart total: 42" },
];
const ids = (listed: Awaited<ReturnType<typeof listRuns>>) =>
  listed.map((run) => (run.kind === "run" ? run.header.id : run.id));

describe("runs", () => {
  it("saves a header with the tag and line count, then the lines oldest first, as JSON lines", async () => {
    const folder = await tempFolder();
    const run = await saveRun(folder, tag, lines);
    expect(runPath(folder, run.id)).toBe(path.join(folder, ".replay", "runs", "1.log"));
    const saved = (await readFile(runPath(folder, run.id), "utf8"))
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(saved).toEqual([{ tag: "TASK-123", lineCount: 2, notes: [] }, lines[1], lines[0]]);
  });

  it("keeps runs out of git, but not the rest of .replay, and leaves an edited .gitignore as it is", async () => {
    const folder = await tempFolder();
    await saveRun(folder, tag, lines);
    const ignore = path.join(runsFolder(folder), ".gitignore");
    expect(await readFile(ignore, "utf8")).toBe("*\n");
    await expect(readFile(path.join(folder, ".replay", ".gitignore"))).rejects.toThrow("ENOENT");
    await writeFile(ignore, "*.log\n");
    await saveRun(folder, tag, lines);
    expect(await readFile(ignore, "utf8")).toBe("*.log\n");
  });

  it("leaves no run behind when saving it fails", async () => {
    const folder = await tempFolder();
    const failing = async () => {
      throw new Error("Disk full.");
    };
    await expect(saveRun(folder, tag, lines, [], failing)).rejects.toThrow("Disk full.");
    expect(await listRuns(folder)).toEqual([]);
    expect((await saveRun(folder, tag, lines)).id).toBe(1);
  });

  it("numbers runs one after another across tags", async () => {
    const folder = await tempFolder();
    const saved = [];
    for (const each of [tag, other, tag]) saved.push((await saveRun(folder, each, lines)).id);
    expect(saved).toEqual([1, 2, 3]);
  });

  it("gives runs for any tags saved at the same time their own numbers", async () => {
    const folder = await tempFolder();
    const tags = Array.from({ length: 8 }, (_, index) => parseTag(`TASK-${index % 2}`));
    await Promise.all(tags.map((each) => saveRun(folder, each, lines)));
    expect(ids(await listRuns(folder))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("reads back a run as saved, with newlines, backslashes and estimated times", async () => {
    const folder = await tempFolder();
    const tricky: LogLine[] = [
      { time: START, isTimeEstimated: true, source: "log", text: "[TASK-123] a\nb \\n c\\" },
    ];
    const { id } = await saveRun(folder, tag, tricky);
    expect(await readRun(folder, id)).toEqual({ id, tag, lineCount: 1, notes: [], lines: tricky });
  });

  it("lists runs from their headers, for one tag or all, and passes over files that aren't runs", async () => {
    const folder = await tempFolder();
    for (const each of [tag, other, tag]) await saveRun(folder, each, lines);
    await writeFile(path.join(runsFolder(folder), "notes.txt"), "");
    expect(await listRuns(folder, tag)).toEqual([
      { kind: "run", header: { id: 1, tag, lineCount: 2, notes: [] } },
      { kind: "run", header: { id: 3, tag, lineCount: 2, notes: [] } },
    ]);
    expect(ids(await listRuns(folder))).toEqual([1, 2, 3]);
  });

  it("lists a damaged run as unreadable and still lists the others", async () => {
    const folder = await tempFolder();
    for (const each of [tag, tag]) await saveRun(folder, each, lines);
    await writeFile(runPath(folder, 1), "garbled\n");
    expect(await listRuns(folder)).toEqual([
      { kind: "unreadable", id: 1, reason: "Run 1 can't be read." },
      { kind: "run", header: { id: 2, tag, lineCount: 2, notes: [] } },
    ]);
    await expect(readRun(folder, 1)).rejects.toThrow("Run 1 can't be read.");
  });

  it("keeps a run's notes, and notes lines cut off or damaged after saving", async () => {
    const folder = await tempFolder();
    const { id } = await saveRun(folder, tag, [...lines, ...lines], ["The app exited."]);
    const [header = "", first = "", , third = ""] = (await readFile(runPath(folder, id), "utf8")).split("\n");
    await writeFile(runPath(folder, id), `${header}\n${first}\n{broken\n${third}\n`);
    const run = await readRun(folder, id);
    expect(run.lines).toHaveLength(2);
    expect(run.notes).toEqual([
      "The app exited.",
      "The file holds 3 of the run's 4 lines; it was cut short or changed.",
      "1 saved lines couldn't be read and are left out.",
    ]);
  });

  it("lists nothing before the first run, and says when a run is missing", async () => {
    const folder = await tempFolder();
    expect(await listRuns(folder)).toEqual([]);
    await expect(readRun(folder, 4)).rejects.toThrow("There is no run 4.");
  });
});
