import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareRuns } from "../src/compare/compare-runs.js";
import { comparisonMarkdown, comparisonText } from "../src/compare/compare-text.js";
import { saveRun } from "../src/runs.js";
import { LABEL_HEIGHT, PADDING } from "../src/screenshots/layout.js";
import { blankImage, decodePng, encodePng } from "../src/screenshots/png.js";
import type { Moment } from "../src/screenshots/run-screenshots.js";
import { parseTag } from "../src/tag.js";
import { tempFolder } from "./helpers/fake-tools.js";
import { callText, connect } from "./helpers/mcp.js";

const tag = parseTag("TASK-123");
const BLACK = [0, 0, 0] as const;
const WHITE = [255, 255, 255] as const;

const screenshotPath = (folder: string, id: number, moment: Moment) =>
  path.join(folder, ".replay", "runs", String(id), `${moment}.png`);

/** Saves a run's screenshot: black at its first log, white at its end. */
async function saveScreenshot(folder: string, id: number, moment: Moment) {
  await mkdir(path.dirname(screenshotPath(folder, id, moment)), { recursive: true });
  const image = blankImage(40, 80, moment === "first-log" ? BLACK : WHITE);
  await writeFile(screenshotPath(folder, id, moment), encodePng(image));
}

/** Two runs of the tag, with these screenshots saved for each. */
async function runsWithScreenshots(before: readonly Moment[], after: readonly Moment[]) {
  const folder = await tempFolder();
  for (const [index, moments] of [before, after].entries()) {
    const text = `[TASK-123] total: ${index}`;
    const run = await saveRun(folder, tag, [{ time: index, source: "print", text }]);
    for (const moment of moments) await saveScreenshot(folder, run.id, moment);
  }
  return folder;
}

describe("comparing runs' screenshots", () => {
  it("puts both first-log screens side by side, labelled, and says where for a pull request", async () => {
    const folder = await runsWithScreenshots(["first-log", "end"], ["first-log", "end"]);
    const comparison = await compareRuns(folder);
    expect(comparison.image).toEqual({
      kind: "saved",
      file: ".replay/compare/1-2.png",
      moments: ["first-log", "first-log"],
    });
    const image = decodePng(await readFile(path.join(folder, ".replay", "compare", "1-2.png")));
    expect([image.width, image.height]).toEqual([PADDING * 3 + 80, PADDING * 2 + LABEL_HEIGHT + 80]);
    const panel = (image.width * (PADDING + LABEL_HEIGHT) + PADDING) * 3;
    expect([...image.pixels.subarray(panel, panel + 3)]).toEqual([...BLACK]);
    expect(comparisonText(comparison).split("\n")[2]).toBe(
      "Screenshots, before | after, at the first tagged log: .replay/compare/1-2.png",
    );
    expect(comparisonMarkdown(comparison).split("\n")[1]).toBe(
      "Screenshots, before \\| after, at the first tagged log: `.replay/compare/1-2.png`. A local path doesn't show as an image in a pull request, so drag `.replay/compare/1-2.png` into the pull request.",
    );
  });

  it("falls back to a run's end screen when its tag never logged", async () => {
    const comparison = await compareRuns(await runsWithScreenshots(["first-log", "end"], ["end"]));
    expect(comparison.image).toMatchObject({ kind: "saved", moments: ["first-log", "end"] });
    expect(comparisonText(comparison)).toContain(
      "Screenshots, before | after, run 1 at the first tagged log, run 2 at the end of the run: .replay/compare/1-2.png",
    );
  });

  it("names the run with no screenshot and still shows the lines", async () => {
    const comparison = await compareRuns(await runsWithScreenshots(["end"], []));
    expect(comparison.image).toEqual({ kind: "missing", runs: [2] });
    expect(comparisonMarkdown(comparison).split("\n")).toEqual([
      "**Run 1 → run 2 · TASK-123** · 1 line changed · 0 new · 0 gone · 0 unchanged",
      "> No screenshots side by side: run 2 has none (an older or attached run, or taking one failed).",
      "",
      "| Line | Before | After |",
      "| --- | --- | --- |",
      "| `total:` | `0` | `1` |",
    ]);
  });

  it("says when neither run has a screenshot", async () => {
    const comparison = await compareRuns(await runsWithScreenshots([], []));
    expect(comparison.image).toEqual({ kind: "missing", runs: [1, 2] });
    expect(comparisonText(comparison)).toContain("No screenshots side by side: runs 1 and 2 have none");
  });

  it("hands the agent the image's full path over MCP", async () => {
    const folder = await runsWithScreenshots(["first-log"], ["first-log"]);
    const { text } = await callText(await connect(folder), "compare_runs", {});
    expect(text.split("\n")[1]).toBe(`Screenshots: ${path.join(folder, ".replay", "compare", "1-2.png")}`);
  });

  it("shows the end screens of two runs whose tag never logged, rather than refusing them", async () => {
    const folder = await tempFolder();
    for (const id of [1, 2]) {
      await saveRun(folder, tag, []);
      await saveScreenshot(folder, id, "end");
    }
    const comparison = await compareRuns(folder);
    expect(comparison.image).toMatchObject({ kind: "saved", moments: ["end", "end"] });
  });

  it("says a screenshot that can't be read can't be read, rather than that there is none", async () => {
    const folder = await runsWithScreenshots(["first-log"], ["first-log"]);
    await writeFile(screenshotPath(folder, 2, "first-log"), "not a png");
    const comparison = await compareRuns(folder);
    expect(comparison.image).toEqual({
      kind: "failed",
      reason: "Run 2's screenshot at first-log.png can't be read: Not a PNG file.",
    });
    expect(comparisonText(comparison)).toContain(
      "Couldn't save the screenshots side by side: Run 2's screenshot",
    );
  });

  it("removes the image of an earlier comparison once a run's screenshot is gone", async () => {
    const folder = await runsWithScreenshots(["first-log"], ["first-log"]);
    await compareRuns(folder);
    await rm(screenshotPath(folder, 2, "first-log"));
    expect((await compareRuns(folder)).image).toEqual({ kind: "missing", runs: [2] });
    await expect(stat(path.join(folder, ".replay", "compare", "1-2.png"))).rejects.toThrow();
  });
});
