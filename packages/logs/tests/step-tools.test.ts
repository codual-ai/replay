import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { type FakeReply, fakeTools } from "./helpers/fake-tools.js";
import { callText, connect } from "./helpers/mcp.js";
import { app, button, element, helperElement } from "./helpers/screens.js";
import { buildableApp, logStream, OWN_UDID } from "./helpers/simulator.js";

const tablesScreen = app([button(["Create a table"], "action-create-a-table", [22, 231, 349, 71])]);
const sheetScreen = app([button(["Start playing"], "sheet-primary", [22, 664, 349, 54])]);
const deleteScreen = app([button(["Delete table"], "delete", [22, 664, 349, 54])]);

const lockHeld = () =>
  readFile(path.join(homedir(), "Library", "Caches", "codual-runner", "locks", "replay.lock"), "utf8").then(
    () => true,
    () => false,
  );

/** The app, its log, and a UI-test helper showing these screens in turn, one per tap. */
async function appWithHelper(screens: readonly ReturnType<typeof app>[], launch: Partial<FakeReply> = {}) {
  const { folder, replies } = await buildableApp();
  const calls = await fakeTools([
    ...replies,
    logStream([]),
    { call: ["xcrun", "simctl", "launch"], stdout: "[TASK-123] opened\r\n", hangMs: 60_000, ...launch },
    { call: ["xcodebuild", "build-for-testing"], makesTestPlan: true },
    { call: ["xcodebuild", "test-without-building"], helperScreens: screens.map(helperElement) },
    { call: ["xcrun", "simctl", "io"], writesLastArgument: "PNG" },
  ]);
  const helperCalls = async () => (await calls()).filter((call) => call[0] === "helper");
  return { folder, calls, helperCalls };
}

async function until(condition: () => Promise<boolean>, limitMs = 10_000): Promise<void> {
  const giveUpAt = Date.now() + limitMs;
  while (!(await condition())) {
    if (Date.now() > giveUpAt) throw new Error("Timed out waiting.");
    await delay(50);
  }
}

async function writeSteps(folder: string, steps: unknown[]): Promise<void> {
  await mkdir(path.join(folder, ".replay", "steps"), { recursive: true });
  await writeFile(path.join(folder, ".replay", "steps", "deck.json"), JSON.stringify({ version: 1, steps }));
}

// Each test launches the fake app, and the replay test twice.
describe("recording and replaying steps over MCP", { timeout: 30_000 }, () => {
  it("records the agent's taps by what they tapped, then replays them on a new launch", async () => {
    const { folder, helperCalls } = await appWithHelper([tablesScreen, sheetScreen]);
    const client = await connect(folder);
    const started = await callText(client, "start_recording", { tag: "TASK-123", name: "deck" });
    expect(started.text).toContain(`button "Create a table" #action-create-a-table`);
    expect(await callText(client, "tap", { name: "Create a table" })).toEqual({
      text: `Step 1: tapped "Create a table".`,
      isError: false,
    });
    expect(await callText(client, "tap", { name: "Start playing" })).toMatchObject({ isError: false });
    const stopped = await callText(client, "stop_recording", {});
    expect(stopped.text).toContain("Saved 2 steps in .replay/steps/deck.json");
    expect(stopped.text).toContain("Run 1 · 1 line · TASK-123");
    const saved = JSON.parse(await readFile(path.join(folder, ".replay", "steps", "deck.json"), "utf8"));
    expect(saved.steps[1]).toEqual({
      action: "tap",
      target: { role: "button", label: "Start playing", id: "sheet-primary" },
    });

    const replayed = await callText(client, "run_and_collect", { tag: "TASK-123", steps: "deck" });
    expect(replayed.isError).toBe(false);
    expect(replayed.text).toContain("Run 2 · 1 line · TASK-123");
    expect(replayed.text).toContain("Replayed all 2 steps.");
    const taps = (await helperCalls()).filter((call) => call[1] === "tap");
    expect(taps).toEqual([
      ["helper", "tap", "196.5", "266.5"],
      ["helper", "tap", "196.5", "691"],
      ["helper", "tap", "196.5", "266.5"],
      ["helper", "tap", "196.5", "691"],
    ]);
    expect(await lockHeld()).toBe(false);
  });

  it("records a password step without typing, and stops a replay there, since no one can type it", async () => {
    const field = element("secureTextField", { label: "Password", id: "password" }, [22, 300, 349, 44]);
    const { folder, helperCalls } = await appWithHelper([app([field])]);
    const client = await connect(folder);
    await callText(client, "start_recording", { tag: "TASK-123", name: "deck" });
    await callText(client, "tap", { name: "password" });
    expect(await callText(client, "type_text", { text: "hunter2-value" })).toMatchObject({ isError: true });
    expect(await callText(client, "start_sign_in", {})).toMatchObject({ isError: false });
    expect(await callText(client, "password_step", {})).toMatchObject({ isError: false });
    await callText(client, "stop_recording", {});
    const saved = await readFile(path.join(folder, ".replay", "steps", "deck.json"), "utf8");
    expect(JSON.parse(saved).steps[1]).toEqual({ action: "password" });
    expect(saved).not.toContain("hunter2-value");

    const replayed = await callText(client, "run_and_collect", { tag: "TASK-123", steps: "deck" });
    expect(replayed).toMatchObject({
      isError: true,
      text: expect.stringContaining("Step 2: this step needs you to sign in"),
    });
    expect((await helperCalls()).filter((call) => call[1] === "type")).toEqual([]);
  });

  it("fails a replay at a risky element recorded without --confirm, and taps nothing", async () => {
    const { folder, helperCalls } = await appWithHelper([deleteScreen]);
    await writeSteps(folder, [{ action: "tap", target: { role: "button", label: "Delete table" } }]);
    const { text, isError } = await callText(await connect(folder), "run_and_collect", {
      tag: "TASK-123",
      steps: "deck",
    });
    expect(isError).toBe(true);
    expect(text).toContain(
      `Step 1: "Delete table" looks risky ("delete") and the step wasn't recorded with --confirm`,
    );
    const shot = /\nScreenshot: (\.replay\/screenshots\/deck-step-1-\d+\.png)\n/.exec(text)?.[1];
    expect(shot).toBeDefined();
    expect(await readFile(path.join(folder, shot ?? ""), "utf8")).toBe("PNG");
    expect((await helperCalls()).some((call) => call[1] === "tap")).toBe(false);
    expect(await lockHeld()).toBe(false);
  });

  it("holds one recording at a time, and the simulator for it", async () => {
    const { folder } = await appWithHelper([tablesScreen]);
    const client = await connect(folder);
    await callText(client, "start_recording", { tag: "TASK-123", name: "deck" });
    expect(await callText(client, "start_recording", { tag: "TASK-123", name: "other" })).toEqual({
      text: "A recording is going already; call stop_recording first.",
      isError: true,
    });
    expect(await callText(client, "run_and_collect", { tag: "TASK-123", seconds: 1 })).toEqual({
      text: "Another Replay run is using the simulator. Let it finish, then try again.",
      isError: true,
    });
    const stopped = await callText(client, "stop_recording", {});
    expect(stopped).toMatchObject({
      isError: true,
      text: expect.stringContaining("No steps were recorded."),
    });
    expect(await lockHeld()).toBe(false);
    expect(await callText(client, "tap", { name: "x" })).toMatchObject({
      text: "No recording is going; call start_recording first.",
    });
  });

  it("saves the steps so far when the app exits, and says why the recording ended", async () => {
    const { folder, calls } = await appWithHelper([tablesScreen, sheetScreen], { hangMs: 3_000 });
    const client = await connect(folder);
    await callText(client, "start_recording", { tag: "TASK-123", name: "deck" });
    await callText(client, "tap", { name: "Create a table" });
    await until(async () => !(await lockHeld()));
    expect(await callText(client, "tap", { name: "Start playing" })).toMatchObject({ isError: true });
    const stopped = await callText(client, "stop_recording", {});
    expect(stopped.text).toContain("The recording ended early: The app exited.");
    expect(stopped.text).toContain("Saved 1 step in .replay/steps/deck.json");
    expect((await calls()).some((call) => call[0] === "helper" && call[1] === "stop")).toBe(true);
    expect((await calls()).some((call) => call[2] === "terminate" && call[3] === OWN_UDID)).toBe(true);
  });

  it("cancels the recording when the agent hangs up, saving nothing and freeing the simulator", async () => {
    const { folder, calls } = await appWithHelper([tablesScreen, sheetScreen]);
    const client = await connect(folder);
    await callText(client, "start_recording", { tag: "TASK-123", name: "deck" });
    await callText(client, "tap", { name: "Create a table" });
    await client.close();
    await until(async () => !(await lockHeld()));
    expect((await calls()).some((call) => call[0] === "helper" && call[1] === "stop")).toBe(true);
    await expect(readFile(path.join(folder, ".replay", "steps", "deck.json"))).rejects.toThrow("ENOENT");
  });

  it("ends a recording whose screen never showed, so the next one can start", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([
      ...replies,
      logStream([]),
      { call: ["xcrun", "simctl", "launch"], stdout: "Cards: 42\r\n", hangMs: 60_000 },
      { call: ["xcodebuild", "build-for-testing"], makesTestPlan: true },
      { call: ["xcodebuild", "test-without-building"], exitCode: 65 },
    ]);
    const client = await connect(folder);
    const first = await callText(client, "start_recording", { tag: "TASK-123", name: "deck" });
    expect(first.isError).toBe(true);
    expect(await lockHeld()).toBe(false);
    const second = await callText(client, "start_recording", { tag: "TASK-123", name: "deck" });
    expect(second.text).not.toContain("A recording is going already");
  });

  it("frees the simulator and quits the app when the helper can't start", async () => {
    const { folder, replies } = await buildableApp();
    const calls = await fakeTools([
      ...replies,
      logStream([]),
      { call: ["xcrun", "simctl", "launch"], stdout: "Cards: 42\r\n", hangMs: 60_000 },
    ]);
    const { text, isError } = await callText(await connect(folder), "start_recording", {
      tag: "TASK-123",
      name: "deck",
    });
    // The runner's own message, about the helper's missing build.
    expect({ isError, isAboutHelper: text.includes("helper") }).toEqual({
      isError: true,
      isAboutHelper: true,
    });
    expect((await calls()).some((call) => call[2] === "terminate")).toBe(true);
    expect(await lockHeld()).toBe(false);
  });
});
