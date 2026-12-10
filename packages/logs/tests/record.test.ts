import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { recordAttached } from "../src/record/record-attached.js";
import { recordLaunch } from "../src/record/record-launch.js";
import { readRun } from "../src/runs.js";
import { parseTag } from "../src/tag.js";
import { fakeTools, tempFolder } from "./helpers/fake-tools.js";
import {
  buildableApp,
  LOG_BANNER,
  listedDevices,
  logEvent,
  logStream,
  NETWORK_WATCHED,
  OWN_UDID,
} from "./helpers/simulator.js";

const tag = parseTag("TASK-123");
const SETTINGS_APP = "com.apple.Preferences";
const ANALYTICS = { analytics: { lines: [{ marker: "[analytics]", format: "name-json" }] } };
const QUIET_SINCE_LONG_AGO = {
  variable: "SIMCTL_CHILD_CODUAL_REPLAY_NETLOG_ACTIVITY",
  text: '{"inFlight":0,"changedAt":1}',
};
const LOCK_HELD = () =>
  readFile(path.join(homedir(), "Library", "Caches", "codual-runner", "locks", "replay.lock"), "utf8").then(
    () => true,
    () => false,
  );

describe("recording a launch", () => {
  it("saves the lines so far on Ctrl+C, then quits the app and frees the simulator", async () => {
    const { folder, replies } = await buildableApp();
    const calls = await fakeTools([
      ...replies,
      logStream([logEvent("[TASK-123] paid", "2026-11-29 04:26:44.414000-0800")]),
      { call: ["xcrun", "simctl", "launch"], stdout: "[TASK-123] cart total: 42\r\n", hangMs: 60_000 },
    ]);
    const stop = new AbortController();
    const shown: string[] = [];
    const run = await recordLaunch(folder, tag, {
      signal: stop.signal,
      onLine: (line) => {
        shown.push(line.text);
        if (shown.length === 2) stop.abort();
      },
    });
    expect(run.lines.map((line) => line.source).sort()).toEqual(["log", "print"]);
    expect((await calls()).some((call) => call[2] === "terminate" && call[3] === OWN_UDID)).toBe(true);
    expect(await LOCK_HELD()).toBe(false);
  });

  it("fails plainly when the log can't be read, and frees the simulator", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([
      ...replies,
      { call: ["xcrun", "simctl", "spawn"], stderr: "Invalid device", exitCode: 1 },
    ]);
    await expect(recordLaunch(folder, tag)).rejects.toThrow(
      "Couldn't read the simulator's log. Invalid device",
    );
    expect(await LOCK_HELD()).toBe(false);
  });

  it("fails plainly when the app doesn't launch, and frees the simulator", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([
      ...replies,
      logStream([]),
      { call: ["xcrun", "simctl", "launch"], stderr: "The app couldn't be launched.", exitCode: 1 },
    ]);
    await expect(recordLaunch(folder, tag)).rejects.toThrow(
      "Couldn't launch the app. The app couldn't be launched.",
    );
    expect(await LOCK_HELD()).toBe(false);
  });

  it("counts the lines it leaves out once a run is full", async () => {
    const { folder, replies } = await buildableApp();
    const events = Array.from({ length: 5_002 }, (_, index) =>
      logEvent(`[TASK-123] step ${index}`, "2026-11-29 04:26:44.414000-0800"),
    );
    await fakeTools([
      ...replies,
      logStream(events),
      { call: ["xcrun", "simctl", "launch"], stdout: "Shop: 42\n", writesFileNamedBy: NETWORK_WATCHED },
    ]);
    const statuses: string[] = [];
    const run = await recordLaunch(folder, tag, { onStatus: (text) => statuses.push(text) });
    expect(run.lines.length).toBe(5_000);
    expect(run.notes).toEqual(["Kept the first 5000 lines and left out 2 more."]);
    expect((await readRun(folder, run.id)).notes).toEqual(run.notes);
    expect(statuses.filter((text) => text.startsWith("The run is full"))).toEqual([
      "The run is full at 5000 lines; later lines are counted, not kept.",
    ]);
  });

  it("saves the app's requests with the run, with the listed secrets hidden", async () => {
    const { folder, replies } = await buildableApp();
    const request = {
      startedAt: 1,
      durationMs: 2,
      method: "POST",
      url: "https://shop.example/pay?key=sk_live_1",
      request: { headers: { Authorization: "[secret]" } },
      outcome: { kind: "response", status: 201, headers: {} },
    };
    await fakeTools([
      ...replies,
      logStream([]),
      {
        call: ["xcrun", "simctl", "launch"],
        stdout: "Shop: 42\n",
        writesFileNamedBy: {
          variable: "SIMCTL_CHILD_CODUAL_REPLAY_NETLOG",
          text: `{"netlog":"watching"}\n${JSON.stringify(request)}\n`,
        },
      },
    ]);
    const run = await recordLaunch(folder, tag, { secrets: ["sk_live_1"] });
    const saved = await readFile(
      path.join(folder, ".replay", "runs", String(run.id), "network.jsonl"),
      "utf8",
    );
    expect(JSON.parse(saved)).toEqual({ ...request, url: "https://shop.example/pay?key=[secret]" });
    expect(run.notes).toEqual([]);
  });

  it("notes in the run when the app's requests couldn't be watched on its iOS", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([
      ...replies,
      logStream([]),
      {
        call: ["xcrun", "simctl", "launch"],
        stdout: "Shop: 42\n",
        writesFileNamedBy: {
          variable: "SIMCTL_CHILD_CODUAL_REPLAY_NETLOG",
          text: '{"netlog":"unsupported"}\n',
        },
      },
    ]);
    const run = await recordLaunch(folder, tag);
    expect((await readRun(folder, run.id)).notes).toEqual([
      "Network log unavailable: this iOS version isn't supported yet.",
    ]);
  });

  it("records no requests when replay.json or the run turns it off, and says so", async () => {
    for (const [settings, network, note] of [
      ['{ "network": false }', true, "Network log off for this project."],
      [undefined, false, "Network log off for this run."],
    ] as const) {
      const { folder, replies } = await buildableApp();
      if (settings !== undefined) await writeFile(path.join(folder, "replay.json"), settings);
      const calls = await fakeTools([
        ...replies,
        logStream([]),
        { call: ["xcrun", "simctl", "launch"], stdout: "Shop: 42\n" },
      ]);
      const run = await recordLaunch(folder, tag, { network });
      expect((await readRun(folder, run.id)).notes).toEqual([note]);
      expect((await calls()).some((call) => call.includes("clang"))).toBe(false);
    }
  });

  it("with analytics set up, sends the app to the background and waits for its requests before quitting it", async () => {
    const { folder, replies } = await buildableApp();
    await writeFile(path.join(folder, "replay.json"), JSON.stringify(ANALYTICS));
    const calls = await fakeTools([
      ...replies,
      logStream([]),
      { call: ["xcrun", "simctl", "launch", OWN_UDID, SETTINGS_APP] },
      {
        call: ["xcrun", "simctl", "launch"],
        stdout: "Shop: 42\n",
        hangMs: 60_000,
        writesFileNamedBy: [NETWORK_WATCHED, QUIET_SINCE_LONG_AGO],
      },
    ]);
    const run = await recordLaunch(folder, tag, { seconds: 1 });
    const made = await calls();
    const backgrounded = made.findIndex((call) => call.includes(SETTINGS_APP));
    const quit = made.findIndex((call) => call[2] === "terminate");
    expect(backgrounded).toBeGreaterThanOrEqual(0);
    expect(quit).toBeGreaterThan(backgrounded);
    expect(run.notes).toEqual([
      expect.stringMatching(
        /^Sent the app to the background and waited 3\.\d s for its requests to finish\.$/,
      ),
    ]);
  });

  it("without analytics set up, or when the user stops the run, quits the app without sending it to the background", async () => {
    for (const [settings, stops] of [
      [undefined, false],
      [ANALYTICS, true],
    ] as const) {
      const { folder, replies } = await buildableApp();
      if (settings !== undefined) await writeFile(path.join(folder, "replay.json"), JSON.stringify(settings));
      const calls = await fakeTools([
        ...replies,
        logStream([]),
        {
          call: ["xcrun", "simctl", "launch"],
          stdout: "Shop: 42\n",
          hangMs: 60_000,
          writesFileNamedBy: [NETWORK_WATCHED, QUIET_SINCE_LONG_AGO],
        },
      ]);
      const stop = new AbortController();
      const run = await recordLaunch(
        folder,
        tag,
        stops
          ? { signal: stop.signal, onStatus: (text) => text.startsWith("Showing") && stop.abort() }
          : { seconds: 1 },
      );
      expect((await calls()).some((call) => call.includes(SETTINGS_APP))).toBe(false);
      expect(run.notes).toEqual([]);
    }
  });

  it("refuses a replay.json that isn't valid before building", async () => {
    const { folder, replies } = await buildableApp();
    await writeFile(path.join(folder, "replay.json"), '{ "network": "off" }');
    const calls = await fakeTools(replies);
    await expect(recordLaunch(folder, tag)).rejects.toThrow("replay.json isn't valid:\n- network:");
    expect((await calls()).some((call) => call[1] === "build")).toBe(false);
  });

  it("stops before capturing when aborted during the build", async () => {
    const { folder, replies } = await buildableApp();
    const calls = await fakeTools([...replies, { call: ["xcodebuild", "build"], hangMs: 60_000 }]);
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("Stopped.")), 300);
    await expect(recordLaunch(folder, tag, { signal: stop.signal })).rejects.toThrow("Stopped.");
    expect((await calls()).some((call) => call[2] === "spawn" || call[2] === "launch")).toBe(false);
    expect(await LOCK_HELD()).toBe(false);
  });

  it("notes in the run when the unified log stops while capturing", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([
      ...replies,
      {
        call: ["xcrun", "simctl", "spawn"],
        stdout: `${LOG_BANNER}\n`,
        stderr: "Log stream lost",
        exitCode: 1,
        hangMs: 500,
      },
      {
        call: ["xcrun", "simctl", "launch"],
        stdout: "[TASK-123] cart total: 42\r\n",
        hangMs: 60_000,
        writesFileNamedBy: NETWORK_WATCHED,
      },
    ]);
    const statuses: string[] = [];
    const run = await recordLaunch(folder, tag, { onStatus: (text) => statuses.push(text) });
    const note =
      "The unified log stopped early, so later Logger, os_log and NSLog lines are missing. Log stream lost";
    expect(run.notes).toEqual([note]);
    expect(statuses).toContain(note);
    expect(run.lines.map((line) => line.text)).toEqual(["[TASK-123] cart total: 42"]);
  });

  it("stops at once when hurried, and still saves the run", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([
      ...replies,
      logStream([]),
      { call: ["xcrun", "simctl", "launch"], stdout: "[TASK-123] cart total: 42\r\n", hangMs: 60_000 },
    ]);
    const stop = new AbortController();
    const hurry = new AbortController();
    const started = Date.now();
    const run = await recordLaunch(folder, tag, {
      signal: stop.signal,
      hurry: hurry.signal,
      onLine: () => {
        stop.abort();
        hurry.abort();
      },
    });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(run.lines).toHaveLength(1);
    expect((await readRun(folder, run.id)).lines).toHaveLength(1);
  });

  it("stops while finding the simulator, before building", async () => {
    const { folder, replies } = await buildableApp();
    const calls = await fakeTools([{ call: ["xcrun", "simctl", "list"], hangMs: 60_000 }, ...replies]);
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("Stopped.")), 300);
    await expect(recordLaunch(folder, tag, { signal: stop.signal })).rejects.toThrow("Stopped.");
    expect((await calls()).some((call) => call[1] === "build")).toBe(false);
    expect(await LOCK_HELD()).toBe(false);
  });

  it("builds the project in the folder iosFolder names, and keeps the run in the app's folder", async () => {
    const { folder, replies } = await buildableApp();
    await rename(path.join(folder, "Shop.xcodeproj"), path.join(folder, "iosApp.tmp"));
    await mkdir(path.join(folder, "iosApp"));
    await rename(path.join(folder, "iosApp.tmp"), path.join(folder, "iosApp", "Shop.xcodeproj"));
    await writeFile(path.join(folder, "replay.json"), JSON.stringify({ iosFolder: "iosApp" }));
    const calls = await fakeTools([
      ...replies,
      logStream([]),
      { call: ["xcrun", "simctl", "launch"], stdout: "[TASK-123] cart total: 42\r\n" },
    ]);
    const run = await recordLaunch(folder, tag);
    expect(await calls()).toContainEqual([
      "xcodebuild",
      "-list",
      "-json",
      "-project",
      path.join(folder, "iosApp", "Shop.xcodeproj"),
    ]);
    expect((await readRun(folder, run.id)).id).toBe(run.id);
  });

  it("looks for the app before it runs any tool", async () => {
    const { replies } = await buildableApp();
    const calls = await fakeTools(replies);
    await expect(recordLaunch(await tempFolder(), tag)).rejects.toThrow(
      "There's no app in this folder or its ios folder: no .xcodeproj or .xcworkspace.",
    );
    expect(await calls()).toEqual([]);
  });
});

describe("recording attached", () => {
  it("still takes the lines the log hands over just after the time is up", async () => {
    await fakeTools([
      listedDevices([{ udid: "ONE", name: "iPhone 16", state: "Booted" }]),
      {
        call: ["xcrun", "simctl", "spawn"],
        stdout: `${LOG_BANNER}\n`,
        laterStdout: `${logEvent("[TASK-123] paid", "2026-11-29 04:26:44.414000-0800")}\n`,
        laterMs: 600,
        hangMs: 60_000,
      },
    ]);
    const run = await recordAttached(await tempFolder(), tag, { seconds: 0.3 });
    expect(run.lines.map((line) => line.text)).toEqual(["[TASK-123] paid"]);
  });

  it("reads the named booted simulator", async () => {
    const calls = await fakeTools([
      listedDevices([
        { udid: "ONE", name: "iPhone 16", state: "Booted" },
        { udid: "TWO", name: "iPhone 16 Pro", state: "Booted" },
      ]),
      logStream([], "TWO"),
    ]);
    await recordAttached(await tempFolder(), tag, { device: "iPhone 16 Pro", seconds: 0.2 });
    expect((await calls()).filter((call) => call[2] === "spawn").map((call) => call[3])).toEqual(["TWO"]);
  });

  it("refuses a simulator that isn't booted", async () => {
    await fakeTools([listedDevices([{ udid: "ONE", name: "iPhone 16", state: "Shutdown" }])]);
    await expect(recordAttached(await tempFolder(), tag, { device: "ONE" })).rejects.toThrow(
      "No booted simulator is called ONE.",
    );
  });

  it("says to install Xcode when xcrun isn't there", async () => {
    vi.stubEnv("PATH", await tempFolder());
    await expect(recordAttached(await tempFolder(), tag)).rejects.toThrow(
      new Error(
        "xcrun wasn't found. Xcode's command-line tools are needed: install Xcode, then run xcode-select --install.",
      ),
    );
  });

  it("says to select the full Xcode when the log can't start with only its command-line tools", async () => {
    await fakeTools([
      listedDevices([{ udid: "ONE", name: "iPhone 16", state: "Booted" }]),
      {
        call: ["xcrun", "simctl", "spawn"],
        stderr: `xcrun: error: unable to find utility "simctl", not a developer tool or in PATH`,
        exitCode: 72,
      },
    ]);
    await expect(recordAttached(await tempFolder(), tag)).rejects.toThrow(
      new Error(
        "xcrun needs the full Xcode, not only its command-line tools. Install Xcode, then run sudo xcode-select -s /Applications/Xcode.app.",
      ),
    );
  });
});
