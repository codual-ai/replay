import { execFile } from "node:child_process";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { compareRuns } from "../src/compare/compare-runs.js";
import { saveRun } from "../src/runs.js";
import { blankImage, encodePng } from "../src/screenshots/png.js";
import { replayLaunch } from "../src/steps/replay-launch.js";
import { parseStepName } from "../src/steps/step-file.js";
import { parseTag } from "../src/tag.js";
import { fakeTools } from "./helpers/fake-tools.js";
import { app, button, helperElement } from "./helpers/screens.js";
import { buildableApp, logStream } from "./helpers/simulator.js";

/** A git repository holding an app whose saved steps stop at a risky tap, so each replay saves that screen. */
async function makeRepositoryWithFailingSteps(): Promise<string> {
  const { folder, replies } = await buildableApp();
  const screen = encodePng(blankImage(40, 80, [10, 20, 30])).toString("base64");
  await fakeTools([
    ...replies,
    logStream([]),
    { call: ["xcrun", "simctl", "launch"], stdout: "[TASK-123] opened\r\n", hangMs: 60_000 },
    { call: ["xcodebuild", "build-for-testing"], makesTestPlan: true },
    {
      call: ["xcodebuild", "test-without-building"],
      helperScreens: [helperElement(app([button(["Delete table"])]))],
    },
    { call: ["xcrun", "simctl", "io"], writesLastArgumentBase64: screen },
  ]);
  const steps = [{ action: "tap", target: { role: "button", label: "Delete table" } }];
  await mkdir(path.join(folder, ".replay", "steps"), { recursive: true });
  await writeFile(path.join(folder, ".replay", "steps", "deck.json"), JSON.stringify({ version: 1, steps }));
  await promisify(execFile)("git", ["init", "-q"], { cwd: folder });
  return folder;
}

async function readGitStatus(folder: string): Promise<string> {
  const args = ["status", "--porcelain", "--untracked-files=all"];
  return (await promisify(execFile)("git", args, { cwd: folder })).stdout;
}

describe("keeping what Replay saves out of git", () => {
  // Launches the fake app twice.
  it("shows git only the saved steps after two replays with screenshots and a comparison", {
    timeout: 30_000,
  }, async () => {
    const folder = await makeRepositoryWithFailingSteps();
    const tag = parseTag("TASK-123");
    await replayLaunch(folder, tag, parseStepName("deck"));
    await replayLaunch(folder, tag, parseStepName("deck"));
    expect((await compareRuns(folder)).image).toMatchObject({
      kind: "saved",
      file: ".replay/compare/1-2.png",
    });
    expect(await readdir(path.join(folder, ".replay", "runs", "2"))).toContain("end.png");
    const failedSteps = await readdir(path.join(folder, ".replay", "screenshots"));
    expect(failedSteps.filter((name) => name.endsWith(".png"))).toHaveLength(2);
    expect(await readGitStatus(folder)).toBe("?? .replay/steps/deck.json\n");
  });

  it("ignores the pictures a project already had, once a run is saved", async () => {
    const folder = await makeRepositoryWithFailingSteps();
    for (const name of ["screenshots", "compare"]) {
      await mkdir(path.join(folder, ".replay", name));
      await writeFile(path.join(folder, ".replay", name, "earlier.png"), "PNG");
    }
    expect(await readGitStatus(folder)).toContain(".replay/screenshots/earlier.png");
    await saveRun(folder, parseTag("TASK-123"), []);
    expect(await readGitStatus(folder)).toBe("?? .replay/steps/deck.json\n");
  });

  it("ignores the pictures a project already had, once two runs are compared", async () => {
    const folder = await makeRepositoryWithFailingSteps();
    await mkdir(path.join(folder, ".replay", "runs"));
    for (const id of [1, 2]) {
      const header = { tag: "TASK-123", lineCount: 1, notes: [] };
      const line = { time: id, source: "print", text: `[TASK-123] total: ${id}` };
      const saved = `${JSON.stringify(header)}\n${JSON.stringify(line)}\n`;
      await writeFile(path.join(folder, ".replay", "runs", `${id}.log`), saved);
    }
    await mkdir(path.join(folder, ".replay", "screenshots"));
    await writeFile(path.join(folder, ".replay", "screenshots", "earlier.png"), "PNG");
    await compareRuns(folder);
    expect(await readGitStatus(folder)).toBe("?? .replay/steps/deck.json\n");
  });
});
