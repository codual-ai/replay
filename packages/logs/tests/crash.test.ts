import { mkdir, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type AppRun, appOutcome, savedOutcome } from "../src/crash/app-outcome.js";
import { MAX_REPORT_BYTES, readCrashReport } from "../src/crash/crash-report.js";
import { findCrashReport, waitForCrashReport } from "../src/crash/find-crash-report.js";
import { type Symbolicate, summaryOf } from "../src/crash/report-summary.js";
import { type CrashReport, outcomeLine } from "../src/run-outcome.js";
import { FIXTURE_CRASH, logFixture, placeReport } from "./helpers/crash-reports.js";
import { fakeTools, tempFolder } from "./helpers/fake-tools.js";

const APP_PATH = "/build/Shop.app";
const noSymbols: Symbolicate = async () => undefined;
const UDID = "SIM-1";
const quitApp: AppRun = {
  ...FIXTURE_CRASH,
  udid: UDID,
  appPath: APP_PATH,
  ending: "exited",
  quitByReplay: false,
};
const logShow = ["xcrun", "simctl", "spawn", UDID, "log", "show"];
const segfaultLine = JSON.stringify({
  eventMessage: `[app<com.example.shop>:4242] Process exited: <RBSProcessExitContext| specific, status:<RBSProcessExitStatus| domain:signal(2) code:SIGSEGV(11)>>.`,
});

async function reportsFolder(...reports: Parameters<typeof placeReport>[1][]) {
  const folder = await tempFolder();
  for (const [index, fixture] of reports.entries())
    await placeReport(folder, fixture, `${fixture}-${index}.ips`);
  return folder;
}

describe("reading a crash report", () => {
  it("reads the fields Replay uses and passes over the rest", async () => {
    const { body } = await readCrashReport(await placeReport(await tempFolder(), "shop-crash", "Shop.ips"));
    expect([body.pid, body.exception.type, body.faultingThread]).toEqual([4242, "EXC_BAD_ACCESS", 1]);
  });

  it("refuses a file that isn't a crash report, or is too large", async () => {
    const folder = await tempFolder();
    await writeFile(path.join(folder, "notes.ips"), '{"bundleID":"com.example.shop"}\n{"note":"hi"}\n');
    await writeFile(path.join(folder, "big.ips"), "x".repeat(MAX_REPORT_BYTES + 1));
    await expect(readCrashReport(path.join(folder, "notes.ips"))).rejects.toThrow("isn't a crash report");
    await expect(readCrashReport(path.join(folder, "big.ips"))).rejects.toThrow("too large");
  });
});

describe("finding the crash's report", () => {
  it("finds the app's report for the run's process and time", async () => {
    const found = await findCrashReport(await reportsFolder("other-app", "shop-crash"), FIXTURE_CRASH);
    expect(found.kind === "found" && found.report.body.pid).toBe(4242);
  });

  it("passes over another app's report by its header, even for the same process and time", async () => {
    const folder = await reportsFolder("other-app");
    await writeFile(path.join(folder, "Notes-broken.ips"), '{"bundleID":"com.example.notes"}\n{');
    expect(await findCrashReport(folder, FIXTURE_CRASH)).toEqual({ kind: "none", unreadable: 0 });
  });

  it("passes over the app's crash from outside the run, or from another process", async () => {
    const folder = await tempFolder();
    await placeReport(folder, "shop-crash", "early.ips", { captureTime: "2026-11-29 11:59:40.00 -0800" });
    await placeReport(folder, "shop-crash", "late.ips", { captureTime: "2026-11-29 12:00:20.00 -0800" });
    await placeReport(folder, "shop-crash", "other-process.ips", { pid: 7 });
    expect((await findCrashReport(folder, FIXTURE_CRASH)).kind).toBe("none");
  });

  it("passes over a report file older than the run, without reading it", async () => {
    const folder = await tempFolder();
    const file = await placeReport(folder, "shop-crash", "Shop.ips");
    const old = new Date(FIXTURE_CRASH.launchedAt - 60_000);
    await utimes(file, old, old);
    expect((await findCrashReport(folder, FIXTURE_CRASH)).kind).toBe("none");
  });

  it("picks none when two reports match", async () => {
    const found = await findCrashReport(await reportsFolder("shop-crash", "shop-crash"), FIXTURE_CRASH);
    expect(found).toEqual({ kind: "ambiguous", count: 2 });
  });

  it("counts the app's reports it couldn't read", async () => {
    const folder = await tempFolder();
    await writeFile(path.join(folder, "Shop.ips"), '{"bundleID":"com.example.shop"}\n{');
    expect(await findCrashReport(folder, FIXTURE_CRASH)).toEqual({ kind: "none", unreadable: 1 });
  });

  it("waits for a report written after the crash", async () => {
    const folder = await tempFolder();
    setTimeout(() => void placeReport(folder, "shop-crash", "Shop.ips"), 300);
    const found = await waitForCrashReport(folder, FIXTURE_CRASH, { timeoutMs: 5_000 });
    expect(found.kind).toBe("found");
  });
});

describe("summing up a crash", () => {
  it("names the exception and the app's own top frames, with their source lines", async () => {
    const { body } = await readCrashReport(await placeReport(await tempFolder(), "shop-crash", "Shop.ips"));
    expect(await summaryOf(body, APP_PATH, noSymbols)).toEqual({
      exception: "EXC_BAD_ACCESS",
      crashedInside: "libswiftCore: swift_retain",
      frames: [
        "CartView.total.getter (CartView.swift:42)",
        "CartView.body.getter (CartView.swift:17)",
        "closure #1 in CartView.body.getter (CartView.swift:18)",
        "ShopApp.main()",
      ],
      time: "2026-11-29 12:00:00.2011 -0800",
    });
  });

  it("names unnamed frames against the built app, or by their offset", async () => {
    const file = await placeReport(await tempFolder(), "shop-crash-unsymbolicated", "Shop.ips");
    const { body } = await readCrashReport(file);
    const asked: unknown[] = [];
    const symbolicate: Symbolicate = async (...call) => {
      asked.push(call);
      return undefined;
    };
    expect((await summaryOf(body, APP_PATH, symbolicate)).frames).toEqual(["Shop.debug.dylib + 177752"]);
    expect(asked).toEqual([["/build/Shop.app/Shop.debug.dylib", 4324966400, 4324966400 + 177752]]);
    const named: Symbolicate = async () => "CartView.total.getter (CartView.swift:42)";
    expect((await summaryOf(body, APP_PATH, named)).frames).toEqual([
      "CartView.total.getter (CartView.swift:42)",
    ]);
  });

  it("cuts a long exception and time short, so the run's header stays readable", async () => {
    const huge = "EXC_".repeat(5_000);
    const file = await placeReport(await tempFolder(), "shop-crash", "Shop.ips", { captureTime: huge });
    const { body } = await readCrashReport(file);
    const summary = await summaryOf({ ...body, exception: { type: huge } }, APP_PATH, noSymbols);
    expect(summary.exception).toBe(`${huge.slice(0, 300)}…`);
    expect(summary.time).toBe(`${huge.slice(0, 100)}…`);
  });

  it("counts only frames inside the app's own bundle, not one named like it", async () => {
    const { body } = await readCrashReport(await placeReport(await tempFolder(), "shop-crash", "Shop.ips"));
    expect((await summaryOf(body, "/build/MyShop.app", noSymbols)).frames).toEqual([]);
  });

  it("says where the app crashed, or that no report was found", () => {
    const summary = { exception: "EXC_BAD_ACCESS", frames: ["CartView.total (CartView.swift:42)"], time: "" };
    const reason = "The app crashed, but no crash report was found.";
    const crashed = (report: CrashReport) => outcomeLine(9, { kind: "crashed", signal: "SIGSEGV", report });
    expect(crashed({ kind: "saved", summary })).toBe(
      "The app crashed: EXC_BAD_ACCESS at CartView.total (CartView.swift:42). Crash report saved with run 9.",
    );
    expect(crashed({ kind: "not-saved", summary, reason: "Disk full." })).toBe(
      "The app crashed: EXC_BAD_ACCESS at CartView.total (CartView.swift:42). The crash report wasn't saved.",
    );
    expect(crashed({ kind: "not-found", reason })).toBe(reason);
    expect(outcomeLine(9, { kind: "unknown", reason: "The log can't be read." })).toBe(
      "Crash not checked. The log can't be read.",
    );
    expect(outcomeLine(9, { kind: "unclear", reason: "The log doesn't say." })).toBe(
      "Couldn't tell whether the app crashed. The log doesn't say.",
    );
    expect(outcomeLine(9, { kind: "stopped" })).toBeUndefined();
  });
});

describe("deciding how the app's run ended", () => {
  const notChecked = {
    kind: "decided",
    outcome: { kind: "unknown", reason: "The crash check was stopped before it finished." },
  };

  it("says the crash wasn't checked, however the run ended, when stopped before the check", async () => {
    const stopped = AbortSignal.abort();
    for (const ending of ["exited", "stopped", "timed-out"] as const)
      expect(await appOutcome({ ...quitApp, ending }, { signal: stopped })).toEqual(notChecked);
  });

  it("ends as capturing saw it only when the log names a normal exit", async () => {
    const exitLine = (status: string) =>
      JSON.stringify({ eventMessage: `[app<com.example.shop>:4242] Process exited: ${status}.` });
    const forceQuit =
      "<RBSProcessExitContext| specific, status:<RBSProcessExitStatus| domain:frontboard(10) code:force-quit(0xfbfbfbfb)>>";
    await fakeTools([{ call: logShow, stdout: `${exitLine(forceQuit)}\n` }]);
    expect(await appOutcome({ ...quitApp, ending: "stopped" }, {})).toEqual({
      kind: "decided",
      outcome: { kind: "stopped" },
    });
    await fakeTools([{ call: logShow, stdout: `${exitLine("<private>")}\n` }]);
    expect(await appOutcome(quitApp, {})).toEqual({
      kind: "decided",
      outcome: { kind: "unclear", reason: "The simulator's log doesn't say how the app's process ended." },
    });
  });

  it("says the crash is unknown, never that it didn't crash, for an exit it doesn't know", async () => {
    const status = (inner: string) =>
      JSON.stringify({
        eventMessage: `[app<com.example.shop>:4242] Process exited: <RBSProcessExitContext| specific, status:<RBSProcessExitStatus| ${inner}>>.`,
      });
    for (const [inner, reason] of [
      ["domain:signal(2) code:SIGKILL(9)", "signal SIGKILL"],
      ["domain:exit(1) code:1", "exit 1"],
      ["domain:jetsam(7) code:memory(0x1)", "jetsam memory"],
    ] as const) {
      await fakeTools([{ call: logShow, stdout: `${status(inner)}\n` }]);
      expect(await appOutcome(quitApp, {})).toEqual({
        kind: "decided",
        outcome: {
          kind: "unclear",
          reason: `The simulator's log names an exit that is neither a crash nor a normal exit (${reason}).`,
        },
      });
    }
    await fakeTools([{ call: logShow, stdout: `${status("domain:exit(1) code:0")}\n` }]);
    expect(await appOutcome(quitApp, {})).toEqual({ kind: "decided", outcome: { kind: "exited" } });
  });

  it("counts a SIGTERM as Replay's quit only when the app still ran as Replay quit it, as on iOS 27", async () => {
    const sigterm = JSON.stringify({
      eventMessage:
        "[app<com.example.shop>:4242] Process exited: <RBSProcessExitContext| specific, status:<RBSProcessExitStatus| domain:signal(2) code:SIGTERM(15)>>.",
    });
    for (const ending of ["stopped", "timed-out"] as const) {
      await fakeTools([{ call: logShow, stdout: `${sigterm}\n` }]);
      const quit = { ...quitApp, ending, quitByReplay: true };
      expect(await appOutcome(quit, {})).toEqual({ kind: "decided", outcome: { kind: ending } });
    }
    // The app stopped itself after capture ended, before Replay quit it.
    await fakeTools([{ call: logShow, stdout: `${sigterm}\n` }]);
    expect(await appOutcome({ ...quitApp, ending: "stopped" }, {})).toEqual({
      kind: "decided",
      outcome: {
        kind: "unclear",
        reason:
          "The simulator's log names an exit that is neither a crash nor a normal exit (signal SIGTERM).",
      },
    });
  });

  it("calls an app that quit on its own exited only when the log says the exit was voluntary", async () => {
    const voluntary = await logFixture("voluntary-exit");
    await fakeTools([{ call: logShow, stdout: voluntary }]);
    expect(await appOutcome(quitApp, {})).toEqual({ kind: "decided", outcome: { kind: "exited" } });
    const unsaid = voluntary.replace("voluntary", "specific");
    await fakeTools([{ call: logShow, stdout: unsaid }]);
    expect(await appOutcome(quitApp, {})).toEqual({
      kind: "decided",
      outcome: { kind: "unclear", reason: "The simulator's log doesn't say how the app's process ended." },
    });
  });

  it("reads the log again for a moment when the exit isn't logged yet, then says it doesn't know", async () => {
    const voluntary = await logFixture("voluntary-exit");
    await fakeTools([
      { call: logShow, stdout: "", onlyFirst: 1 },
      { call: logShow, stdout: voluntary },
    ]);
    expect(await appOutcome(quitApp, {})).toEqual({ kind: "decided", outcome: { kind: "exited" } });
    const calls = await fakeTools([{ call: logShow, stdout: "" }]);
    const startedAt = Date.now();
    expect(await appOutcome(quitApp, {})).toEqual({
      kind: "decided",
      outcome: { kind: "unclear", reason: "The simulator's log doesn't say how the app's process ended." },
    });
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect((await calls()).length).toBeGreaterThan(1);
  });

  it("doesn't call a quit app exited when stopped while reading the simulator's log", async () => {
    await fakeTools([{ call: logShow, hangMs: 60_000 }]);
    expect(await appOutcome(quitApp, { signal: AbortSignal.timeout(300) })).toEqual(notChecked);
  });

  it("says the wait was stopped when stopped while waiting for the crash report", async () => {
    await fakeTools([{ call: logShow, stdout: `${segfaultLine}\n` }]);
    const stop = new AbortController();
    const outcome = await appOutcome(quitApp, {
      signal: stop.signal,
      onStatus: () => stop.abort(),
      reportsFolder: await tempFolder(),
    });
    expect(outcome).toEqual({
      kind: "decided",
      outcome: {
        kind: "crashed",
        signal: "SIGSEGV",
        report: {
          kind: "not-found",
          reason: "The app crashed, but the wait for its crash report was stopped.",
        },
      },
    });
  });

  it("names no folder when the crash report can't be looked for or saved", async () => {
    const reportsFolder = path.join(await tempFolder(), "DiagnosticReports");
    await writeFile(reportsFolder, "not a folder");
    await fakeTools([{ call: logShow, stdout: `${segfaultLine}\n` }]);
    const lookFailed =
      "The app crashed, but its crash report couldn't be looked for: a file system error (ENOTDIR).";
    expect(await appOutcome(quitApp, { reportsFolder })).toEqual({
      kind: "decided",
      outcome: { kind: "crashed", signal: "SIGSEGV", report: { kind: "not-found", reason: lookFailed } },
    });
    const project = await tempFolder();
    await mkdir(path.join(project, ".replay"));
    await writeFile(path.join(project, ".replay", "runs"), "not a folder");
    const exited = { kind: "decided", outcome: { kind: "exited" } } as const;
    const { notes } = await savedOutcome(project, 9, exited);
    expect(notes).toEqual([
      expect.stringMatching(/^Couldn't save the crash report: a file system error \(E\w+\)$/),
    ]);
  });
});
