import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { recordLaunch } from "../src/record/record-launch.js";
import { listRuns, readRun } from "../src/runs.js";
import { startRecording } from "../src/steps/recording-session.js";
import { parseStepName } from "../src/steps/step-file.js";
import { parseTag } from "../src/tag.js";
import { formatForAgent } from "../src/tool-replies.js";
import { placeReport, processExited, reportTime } from "./helpers/crash-reports.js";
import { type FakeReply, fakeTools, tempFolder } from "./helpers/fake-tools.js";
import { app, button, helperElement } from "./helpers/screens.js";
import { BUNDLE_ID, buildableApp, logStream, OWN_UDID } from "./helpers/simulator.js";

const tag = parseTag("TASK-123");
const PID = 4242;
const SEGFAULT = "domain:signal(2) code:SIGSEGV(11)";
const WAITING = "The app crashed (SIGSEGV); waiting for its crash report…";

/**
 * An app that launches as process PID and quits at once, and the log line saying how its process ended. simctl names
 * the process as it exits, after the app's own lines.
 */
const quittingApp = (exitStatus: string, launch: Omit<FakeReply, "call"> = {}): FakeReply[] => [
  {
    call: ["xcrun", "simctl", "spawn", OWN_UDID, "log", "show"],
    stdout: `${processExited(PID, exitStatus)}\n`,
  },
  logStream([]),
  {
    call: ["xcrun", "simctl", "launch"],
    stdout: `Fatal error: Index out of range\r\n${BUNDLE_ID}: ${PID}\n`,
    ...launch,
  },
];

const reportsFolder = async () => {
  const folder = path.join(homedir(), "Library", "Logs", "DiagnosticReports");
  await mkdir(folder, { recursive: true });
  return folder;
};

describe("capturing a crash", () => {
  it("saves the crash report and its summary with the run", async () => {
    const { folder, replies } = await buildableApp();
    const calls = await fakeTools([...replies, ...quittingApp(SEGFAULT)]);
    const reports = await reportsFolder();
    const started = Math.floor(Date.now() / 1000);
    let placed = Promise.resolve("");
    const run = await recordLaunch(folder, tag, {
      onStatus: (text) => {
        if (text === WAITING)
          placed = placeReport(reports, "shop-crash", "Shop-2026-11-29-120025.ips", {
            captureTime: reportTime(Date.now()),
          });
      },
    });
    const line =
      "The app crashed: EXC_BAD_ACCESS at CartView.total.getter (CartView.swift:42). Crash report saved with run 1.";
    expect(run.outcome).toMatchObject({ kind: "crashed", signal: "SIGSEGV", report: { kind: "saved" } });
    expect((await readRun(folder, run.id)).outcome).toEqual(run.outcome);
    expect(formatForAgent(folder, run)).toContain(line);
    expect(formatForAgent(folder, run)).toContain("  at CartView.body.getter (CartView.swift:17)");
    const saved = await readFile(path.join(folder, ".replay", "runs", "1", "crash.ips"), "utf8");
    expect(saved).toBe(await readFile(await placed, "utf8"));
    const exitQuery = (await calls()).find((call) => call[5] === "show") ?? [];
    expect(exitQuery.at(-1)).toContain(`"<${BUNDLE_ID}>:${PID}] Process exited"`);
    expect(Number(exitQuery[exitQuery.indexOf("--start") + 1]?.slice(1))).toBeGreaterThanOrEqual(started);
  });

  it("keeps the run readable when the crash report's exception is huge", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([...replies, ...quittingApp(SEGFAULT)]);
    const reports = await reportsFolder();
    const huge = "EXC_".repeat(5_000);
    let placed = Promise.resolve();
    const run = await recordLaunch(folder, tag, {
      onStatus: (text) => {
        if (text !== WAITING) return;
        placed = (async () => {
          const file = path.join(reports, "Shop-huge.ips");
          await placeReport(reports, "shop-crash", "Shop-huge.tmp", { captureTime: reportTime(Date.now()) });
          const report = await readFile(path.join(reports, "Shop-huge.tmp"), "utf8");
          await writeFile(file, report.replace('"type":"EXC_BAD_ACCESS"', `"type":"${huge}"`));
        })();
      },
    });
    await placed;
    expect(run.outcome).toMatchObject({ kind: "crashed", report: { kind: "saved" } });
    expect(await listRuns(folder)).toMatchObject([{ kind: "run", header: { outcome: run.outcome } }]);
  });

  it("keeps the run when the crash reports can't be looked through", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([...replies, ...quittingApp(SEGFAULT)]);
    await mkdir(path.join(homedir(), "Library", "Logs"), { recursive: true });
    await writeFile(path.join(homedir(), "Library", "Logs", "DiagnosticReports"), "not a folder");
    const { outcome } = await recordLaunch(folder, tag);
    expect(outcome?.kind === "crashed" && outcome.report).toMatchObject({
      kind: "not-found",
      reason: expect.stringContaining("its crash report couldn't be looked for"),
    });
  });

  it("says the wait was stopped when hurried while waiting for the crash report", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([...replies, ...quittingApp(SEGFAULT)]);
    await reportsFolder();
    const hurry = new AbortController();
    const run = await recordLaunch(folder, tag, {
      hurry: hurry.signal,
      onStatus: (text) => {
        if (text === WAITING) hurry.abort();
      },
    });
    expect(run.outcome).toEqual({
      kind: "crashed",
      signal: "SIGSEGV",
      report: {
        kind: "not-found",
        reason: "The app crashed, but the wait for its crash report was stopped.",
      },
    });
  });

  it("ends as exited, not crashed, when the app quit or was quit, and keeps no earlier run's report", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([...replies, ...quittingApp("domain:frontboard(10) code:force-quit(0xfbfbfbfb)")]);
    const stale = path.join(folder, ".replay", "runs", "1", "crash.ips");
    await mkdir(path.dirname(stale), { recursive: true });
    await writeFile(stale, "left by a run 1 since deleted");
    expect((await recordLaunch(folder, tag)).outcome).toEqual({ kind: "exited" });
    await expect(readFile(stale)).rejects.toThrow("ENOENT");
  });

  it("ends as timed out, or stopped, after a check, while the app still runs", async () => {
    const { folder, replies } = await buildableApp();
    const forceQuit = "domain:frontboard(10) code:force-quit(0xfbfbfbfb)";
    await fakeTools([...replies, ...quittingApp(forceQuit, { hangMs: 60_000 })]);
    expect((await recordLaunch(folder, tag, { seconds: 0.5 })).outcome).toEqual({ kind: "timed-out" });
    const stop = new AbortController();
    const onStatus = (text: string) => {
      if (text.startsWith("Showing lines")) stop.abort();
    };
    const stopped = await recordLaunch(folder, tag, { signal: stop.signal, onStatus });
    expect(stopped.outcome).toEqual({ kind: "stopped" });
    expect(formatForAgent(folder, stopped)).not.toMatch(/crash/i);
  });

  it("counts a SIGTERM as Replay's quit only when the app still ran as Replay quit it, as on iOS 27", async () => {
    const { folder, replies } = await buildableApp();
    const sigterm = "domain:signal(2) code:SIGTERM(15)";
    await fakeTools([...replies, ...quittingApp(sigterm, { hangMs: 60_000 })]);
    expect((await recordLaunch(folder, tag, { seconds: 0.5 })).outcome).toEqual({ kind: "timed-out" });
    await fakeTools([...replies, ...quittingApp(sigterm)]);
    expect((await recordLaunch(folder, tag)).outcome).toEqual({
      kind: "unclear",
      reason: "The simulator's log names an exit that is neither a crash nor a normal exit (signal SIGTERM).",
    });
  });

  it("checks for a crash when simctl names the app's process only as Replay stops it", async () => {
    const { folder, replies } = await buildableApp();
    const namedOnStop = { stdout: "", hangMs: 60_000, stdoutOnStop: `${BUNDLE_ID}: ${PID}\n` };
    await fakeTools([...replies, ...quittingApp(SEGFAULT, namedOnStop)]);
    await reportsFolder();
    const statuses: string[] = [];
    const hurry = new AbortController();
    const run = await recordLaunch(folder, tag, {
      seconds: 0.5,
      hurry: hurry.signal,
      onStatus: (text) => {
        statuses.push(text);
        if (text === WAITING) hurry.abort();
      },
    });
    expect(statuses).toContain(WAITING);
    expect(run.outcome?.kind).toBe("crashed");
  });

  it("says the crash wasn't checked when the simulator's log can't be read", async () => {
    const { folder, replies } = await buildableApp();
    const logFails = {
      call: ["xcrun", "simctl", "spawn", OWN_UDID, "log", "show"],
      stderr: "Bad predicate",
      exitCode: 1,
    };
    await fakeTools([...replies, logFails, ...quittingApp(SEGFAULT)]);
    const run = await recordLaunch(folder, tag);
    expect(run.outcome).toEqual({
      kind: "unknown",
      reason: "The simulator's log couldn't be read: xcrun simctl failed: Bad predicate.",
    });
    expect(formatForAgent(folder, run)).toContain(
      "Crash not checked. The simulator's log couldn't be read: xcrun simctl failed: Bad predicate.",
    );
  });

  it("says the report wasn't saved when it can't be written, rather than claiming it was", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([...replies, ...quittingApp(SEGFAULT)]);
    const reports = await reportsFolder();
    await mkdir(path.join(folder, ".replay", "runs"), { recursive: true });
    await writeFile(path.join(folder, ".replay", "runs", "1"), "a file where run 1's folder goes");
    const run = await recordLaunch(folder, tag, {
      onStatus: (text) => {
        if (text === WAITING)
          void placeReport(reports, "shop-crash", "Shop.ips", { captureTime: reportTime(Date.now()) });
      },
    });
    expect(run.outcome).toMatchObject({ kind: "crashed", report: { kind: "not-saved" } });
    expect(run.notes.some((note) => note.startsWith("Couldn't save the crash report:"))).toBe(true);
    expect((await readRun(folder, run.id)).outcome).toEqual(run.outcome);
    expect(formatForAgent(folder, run)).toContain("The crash report wasn't saved.");
  });

  it("stops waiting for the report as soon as the run is stopped", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([...replies, ...quittingApp(SEGFAULT)]);
    await reportsFolder();
    const stop = new AbortController();
    let waitingSince = 0;
    const run = await recordLaunch(folder, tag, {
      signal: stop.signal,
      onStatus: (text) => {
        if (text !== WAITING) return;
        waitingSince = Date.now();
        stop.abort();
      },
    });
    expect(Date.now() - waitingSince).toBeLessThan(5_000);
    expect(run.outcome).toMatchObject({
      kind: "crashed",
      report: {
        kind: "not-found",
        reason: "The app crashed, but the wait for its crash report was stopped.",
      },
    });
  });

  it("keeps the recorded steps when stopped while waiting for the report of a crash", async () => {
    const { folder, replies } = await buildableApp();
    // The app crashes when the test says so, once the tap is recorded, however slow the machine is.
    const crashNow = path.join(await tempFolder(), "crash-now");
    const crashesOnCue = {
      stdout: "[TASK-123] opened\r\n",
      laterStdout: `${BUNDLE_ID}: ${PID}\n`,
      exitsOnFile: crashNow,
    };
    const tables = app([button(["Create a table"], "action-create-a-table", [22, 231, 349, 71])]);
    await fakeTools([
      ...replies,
      ...quittingApp(SEGFAULT, crashesOnCue),
      { call: ["xcodebuild", "build-for-testing"], makesTestPlan: true },
      { call: ["xcodebuild", "test-without-building"], helperScreens: [tables, tables].map(helperElement) },
      { call: ["xcrun", "simctl", "io"], writesLastArgument: "PNG" },
    ]);
    await reportsFolder();
    const stop = new AbortController();
    const session = startRecording(folder, tag, parseStepName("deck"), {
      signal: stop.signal,
      onStatus: (text) => {
        if (text === WAITING) stop.abort();
      },
    });
    expect(await session.send({ kind: "tap", name: "Create a table", confirm: false })).toMatchObject({
      ok: true,
    });
    await writeFile(crashNow, "");
    const { run, saved } = await session.ended;
    expect(saved).toMatchObject({ kind: "saved", stepCount: 1 });
    expect(run.outcome).toMatchObject({ kind: "crashed", report: { kind: "not-found" } });
  });
});
