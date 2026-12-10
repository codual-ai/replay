import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type AppLaunch, crashLine, launchOutcome } from "../src/crash/index.js";
import { FIXTURE_CRASH, placeReport, processExited } from "./helpers/crash-reports.js";
import { fakeTools, tempFolder } from "./helpers/fake-tools.js";

const PACKAGE = path.join(import.meta.dirname, "..");
const launch: AppLaunch = { ...FIXTURE_CRASH, udid: "SIM-1", appPath: "/build/Shop.app" };
const logShow = ["xcrun", "simctl", "spawn", launch.udid, "log", "show"];
const IMPORT = /\b(?:from|import)\s*\(?\s*"([^"]+)"/g;
/** What the crash entry must never load: the recorder, the steps and the agent's tools. */
const OFF_LIMITS = /^steps\/|^(record|tools)\.ts$/;
/** The export condition that names an entry's source file. */
const SOURCE = "codual-replay-source";
const packageSchema = z.object({ exports: z.record(z.string(), z.object({ [SOURCE]: z.string() })) });

const SEGFAULT = "domain:signal(2) code:SIGSEGV(11)";

/** Answers the simulator's log query with how the app's process ended. */
const processEnds = (status: string) =>
  fakeTools([{ call: logShow, stdout: `${processExited(launch.pid, status)}\n` }]);

/** The source files, relative to `src`, and the packages that `entry` imports, directly or through its imports. */
async function importsOf(entry: string): Promise<{ files: string[]; packages: string[] }> {
  const files = new Set<string>();
  const packages = new Set<string>();
  const unread = [entry];
  for (let file = unread.pop(); file !== undefined; file = unread.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    for (const [, specifier = ""] of (await readFile(file, "utf8")).matchAll(IMPORT)) {
      if (specifier.startsWith("."))
        unread.push(path.resolve(path.dirname(file), specifier.replace(/\.js$/, ".ts")));
      else if (!specifier.startsWith("node:")) packages.add(specifier);
    }
  }
  const src = path.join(PACKAGE, "src");
  return { files: [...files].map((file) => path.relative(src, file)), packages: [...packages].sort() };
}

describe("asking whether a launched app crashed", () => {
  it("gives a crash's signal, summary and whole report", async () => {
    const reportsFolder = await tempFolder();
    const report = await placeReport(reportsFolder, "shop-crash", "Shop.ips");
    await processEnds(SEGFAULT);
    const statuses: string[] = [];
    const onStatus = (text: string) => {
      statuses.push(text);
      throw new Error("The status couldn't be shown.");
    };
    const outcome = await launchOutcome(launch, { onStatus, reportsFolder });
    const summary = {
      exception: "EXC_BAD_ACCESS",
      crashedInside: "libswiftCore: swift_retain",
      frames: [
        "CartView.total.getter (CartView.swift:42)",
        "CartView.body.getter (CartView.swift:17)",
        "closure #1 in CartView.body.getter (CartView.swift:18)",
        "ShopApp.main()",
      ],
      time: "2026-11-29 12:00:00.2011 -0800",
    };
    expect(outcome).toEqual({
      kind: "crashed",
      signal: "SIGSEGV",
      report: { kind: "found", summary, text: await readFile(report, "utf8") },
    });
    expect(crashLine(summary)).toBe(
      "The app crashed: EXC_BAD_ACCESS at CartView.total.getter (CartView.swift:42).",
    );
    expect(statuses).toEqual(["The app crashed (SIGSEGV); waiting for its crash report…"]);
  });

  const terminatingLine = (reason: string) =>
    JSON.stringify({
      eventMessage: `*** Terminating app due to uncaught exception 'E', reason: '${reason}'\n*** First throw call stack:`,
    });
  // The reason's query alone names an end time, so it can be answered apart from the query for how the process ended.
  const reasonQuery = [
    ...logShow,
    "--style",
    "ndjson",
    "--start",
    `@${Math.floor(launch.launchedAt / 1000)}`,
    "--end",
  ];
  const SIGABRT = "domain:signal(2) code:SIGABRT(6)";

  it("names an uncaught exception's reason from the simulator's log as what stopped the app", async () => {
    const reportsFolder = await tempFolder();
    await placeReport(reportsFolder, "shop-crash", "Shop.ips");
    const calls = await fakeTools([
      {
        call: reasonQuery,
        stdout: `${terminatingLine("An earlier one")}\n${terminatingLine("Error: boom, stack:\nonPress@1:200")}\n`,
      },
      { call: logShow, stdout: `${processExited(launch.pid, SIGABRT)}\n` },
    ]);
    const outcome = await launchOutcome(launch, { reportsFolder });
    if (outcome.kind !== "crashed" || outcome.report.kind !== "found")
      throw new Error("Expected a found report.");
    expect(crashLine(outcome.report.summary)).toBe(
      "The app crashed: Error: boom at CartView.total.getter (CartView.swift:42).",
    );
    const query = (await calls()).find((call) => call.includes("--end"))?.at(-1);
    expect(query).toBe(
      `processIdentifier == ${launch.pid} AND senderImagePath ENDSWITH "/CoreFoundation.framework/CoreFoundation" AND eventMessage BEGINSWITH "*** Terminating app due to uncaught exception"`,
    );
  });

  it("keeps what Swift's runtime said stopped the app over an exception's reason", async () => {
    const reportsFolder = await tempFolder();
    await placeReport(reportsFolder, "swift-index-crash", "Shop.ips");
    await fakeTools([
      { call: reasonQuery, stdout: `${terminatingLine("Something else")}\n` },
      { call: logShow, stdout: `${processExited(launch.pid, "domain:signal(2) code:SIGTRAP(5)")}\n` },
    ]);
    const outcome = await launchOutcome(launch, { reportsFolder });
    if (outcome.kind !== "crashed" || outcome.report.kind !== "found")
      throw new Error("Expected a found report.");
    expect(outcome.report.summary.failure).toBe("Index out of range");
  });

  it("says the app didn't crash for a clean exit or a force-quit", async () => {
    for (const status of ["domain:exit(1) code:0", "domain:frontboard(10) code:force-quit(0xfbfbfbfb)"]) {
      await processEnds(status);
      expect(await launchOutcome(launch)).toEqual({ kind: "not-crashed" });
    }
  });

  it("says the app didn't crash for a SIGTERM only when the caller quit it", async () => {
    await processEnds("domain:signal(2) code:SIGTERM(15)");
    expect(await launchOutcome(launch, { quitByCaller: true })).toEqual({ kind: "not-crashed" });
    expect(await launchOutcome(launch)).toEqual({
      kind: "unclear",
      reason: "The simulator's log names an exit that is neither a crash nor a normal exit (signal SIGTERM).",
    });
  });

  it("says it is unclear, never that the app didn't crash, for an exit that is neither", async () => {
    await processEnds("domain:signal(2) code:SIGKILL(9)");
    expect(await launchOutcome(launch)).toEqual({
      kind: "unclear",
      reason: "The simulator's log names an exit that is neither a crash nor a normal exit (signal SIGKILL).",
    });
  });

  it("waits only as long as asked for a crash's report", async () => {
    await processEnds(SEGFAULT);
    const startedAt = Date.now();
    const outcome = await launchOutcome(launch, { reportWaitMs: 0, reportsFolder: await tempFolder() });
    expect(outcome).toEqual({
      kind: "crashed",
      signal: "SIGSEGV",
      report: { kind: "not-found", reason: "The app crashed, but no crash report was found." },
    });
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it("refuses a launch that isn't valid, before running anything", async () => {
    const calls = await processEnds(SEGFAULT);
    const invalid = (field: string) => `The crash can't be checked: the launch's ${field} isn't valid.`;
    const injected: unknown = `1] Process exited" OR eventMessage CONTAINS "`;
    for (const [changes, field] of [
      [{ pid: injected }, "pid"],
      [{ pid: 0 }, "pid"],
      [{ pid: 1.5 }, "pid"],
      [{ bundleId: 'com.example" OR "' }, "bundleId"],
      [{ udid: "--help" }, "udid"],
      [{ launchedAt: Number.NaN }, "launchedAt"],
      [{ exitedAt: launch.launchedAt - 1 }, "exitedAt"],
    ] as const)
      await expect(launchOutcome({ ...launch, ...changes } as AppLaunch)).rejects.toThrow(invalid(field));
    for (const [options, field] of [
      [{ reportWaitMs: Number.NaN }, "reportWaitMs"],
      [{ reportWaitMs: -1 }, "reportWaitMs"],
      [{ reportWaitMs: Number.POSITIVE_INFINITY }, "reportWaitMs"],
      [{ reportsFolder: "" }, "reportsFolder"],
    ] as const)
      await expect(launchOutcome(launch, options)).rejects.toThrow(
        `The crash can't be checked: the options' ${field} isn't valid.`,
      );
    expect(await calls()).toEqual([]);
  });

  it("ends a reason with one full stop, whatever the tool's error ends with", async () => {
    for (const stderr of ["Bad predicate.\n", "Bad predicate"]) {
      await fakeTools([{ call: logShow, stderr, exitCode: 1 }]);
      expect(await launchOutcome(launch)).toEqual({
        kind: "unknown",
        reason: "The simulator's log couldn't be read: xcrun simctl failed: Bad predicate.",
      });
    }
  });

  it("checks nothing once the signal has aborted, and stops reading the log when it aborts", async () => {
    const unchecked = { kind: "unknown", reason: "The crash check was stopped before it finished." };
    const calls = await fakeTools([{ call: logShow, hangMs: 60_000 }]);
    expect(await launchOutcome(launch, { signal: AbortSignal.abort() })).toEqual(unchecked);
    expect(await calls()).toEqual([]);
    expect(await launchOutcome(launch, { signal: AbortSignal.timeout(300) })).toEqual(unchecked);
  });
});

describe("the crash entry", () => {
  it("loads no recorder, steps or agent tools, and only the runner and zod", async () => {
    const manifest = packageSchema.parse(
      JSON.parse(await readFile(path.join(PACKAGE, "package.json"), "utf8")),
    );
    const { files, packages } = await importsOf(
      path.join(PACKAGE, manifest.exports["./crash"]?.[SOURCE] ?? ""),
    );
    expect(files).toContain(path.join("crash", "launch-outcome.ts"));
    expect(files.filter((file) => OFF_LIMITS.test(file))).toEqual([]);
    expect(packages).toEqual(["@codual/runner", "zod"]);
  });
});
