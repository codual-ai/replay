import { utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_REPORT_BYTES, readCrashReport } from "../src/crash/crash-report.js";
import { crashSummary, type Symbolicate } from "../src/crash/crash-summary.js";
import { findCrashReport, waitForCrashReport } from "../src/crash/find-crash-report.js";
import { type CrashReport, outcomeLine } from "../src/run-outcome.js";
import { FIXTURE_CRASH, placeReport } from "./helpers/crash-reports.js";
import { tempFolder } from "./helpers/fake-tools.js";

const APP_PATH = "/build/Shop.app";
const noSymbols: Symbolicate = async () => undefined;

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
    expect(await crashSummary(body, APP_PATH, noSymbols)).toEqual({
      exception: "EXC_BAD_ACCESS",
      frames: [
        "CartView.total.getter (CartView.swift:42)",
        "CartView.body.getter (CartView.swift:17)",
        "closure #1 in CartView.body.getter (CartView.swift:18)",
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
    expect((await crashSummary(body, APP_PATH, symbolicate)).frames).toEqual(["Shop.debug.dylib + 177752"]);
    expect(asked).toEqual([["/build/Shop.app/Shop.debug.dylib", 4324966400, 4324966400 + 177752]]);
    const named: Symbolicate = async () => "CartView.total.getter (CartView.swift:42)";
    expect((await crashSummary(body, APP_PATH, named)).frames).toEqual([
      "CartView.total.getter (CartView.swift:42)",
    ]);
  });

  it("counts only frames inside the app's own bundle, not one named like it", async () => {
    const { body } = await readCrashReport(await placeReport(await tempFolder(), "shop-crash", "Shop.ips"));
    expect((await crashSummary(body, "/build/MyShop.app", noSymbols)).frames).toEqual([]);
  });

  it("says where the app crashed, or that no report was found", () => {
    const summary = { exception: "EXC_BAD_ACCESS", frames: ["CartView.total (CartView.swift:42)"], time: "" };
    const reason = "The app crashed, but no crash report was found.";
    const crashed = (report: CrashReport) => outcomeLine(9, { kind: "crashed", signal: "SIGSEGV", report });
    expect(crashed({ kind: "saved", summary })).toBe(
      "The app crashed: EXC_BAD_ACCESS in CartView.total (CartView.swift:42). Crash report saved with run 9.",
    );
    expect(crashed({ kind: "not-saved", summary, reason: "Disk full." })).toBe(
      "The app crashed: EXC_BAD_ACCESS in CartView.total (CartView.swift:42). The crash report wasn't saved.",
    );
    expect(crashed({ kind: "not-found", reason })).toBe(reason);
    expect(outcomeLine(9, { kind: "unknown", reason: "the log can't be read" })).toBe(
      "Crash not checked (the log can't be read).",
    );
    expect(outcomeLine(9, { kind: "stopped" })).toBeUndefined();
  });
});
