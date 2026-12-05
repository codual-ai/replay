import { describe, expect, it } from "vitest";
import { readCrashReport } from "../src/crash/crash-report.js";
import { type Symbolicate, summaryOf } from "../src/crash/report-summary.js";
import { crashLine, frameLines } from "../src/run-outcome.js";
import { placeReport } from "./helpers/crash-reports.js";
import { tempFolder } from "./helpers/fake-tools.js";

const APP_PATH = "/build/Shop.app";
const noSymbols: Symbolicate = async () => undefined;

async function summaryOfFixture(fixture: "swift-index-crash" | "swift-unwrap-crash") {
  const { body } = await readCrashReport(await placeReport(await tempFolder(), fixture, "Shop.ips"));
  return { body, summary: await summaryOf(body, APP_PATH, noSymbols) };
}

describe("the app's frames in a Swift crash", () => {
  it("passes over the compiler's frames above an index out of range, to the app's code", async () => {
    const { summary } = await summaryOfFixture("swift-index-crash");
    expect(summary.failure).toBe("Index out of range");
    expect(summary.crashedInside).toBeUndefined();
    expect(summary.frames).toEqual([
      "GameScreen.score(at:) (GameScreen.swift:152)",
      "closure #1 in closure #1 in closure #1 in closure #1 in GameScreen.levelRow.getter (GameScreen.swift:138)",
      "closure #1 in closure #1 in closure #1 in GameScreen.levelRow.getter (GameScreen.swift:136)",
    ]);
    expect(crashLine(summary)).toBe(
      "The app crashed: Index out of range at GameScreen.score(at:) (GameScreen.swift:152).",
    );
  });

  it("keeps eight of the app's frames from a force-unwrap, past the system's and the compiler's", async () => {
    const { summary } = await summaryOfFixture("swift-unwrap-crash");
    expect(summary.frames).toEqual([
      "one-time initialization function for titleFont (Fonts.swift:19)",
      "Font.titleFont.unsafeMutableAddressor (Fonts.swift:19)",
      "closure #1 in closure #1 in closure #1 in GameScreen.header.getter (GameScreen.swift:101)",
      "closure #1 in closure #1 in GameScreen.header.getter (GameScreen.swift:99)",
      "closure #1 in GameScreen.header.getter (GameScreen.swift:98)",
      "GameScreen.header.getter (GameScreen.swift:97)",
      "closure #1 in closure #1 in closure #1 in GameScreen.body.getter (GameScreen.swift:53)",
      "closure #1 in closure #1 in GameScreen.body.getter (GameScreen.swift:52)",
    ]);
    expect(crashLine(summary)).toBe(
      "The app crashed: Unexpectedly found nil while unwrapping an Optional value at one-time initialization " +
        "function for titleFont (Fonts.swift:19).",
    );
  });

  it("drops frames named by the built app that the compiler wrote", async () => {
    const { body } = await summaryOfFixture("swift-index-crash");
    const named: Symbolicate = async () =>
      "partial apply for closure #1 in GameScreen.body.getter (<compiler-generated>)";
    const unnamed = body.threads.map(({ frames = [] }) => ({
      frames: frames.map(({ symbol, ...frame }) => frame),
    }));
    expect((await summaryOf({ ...body, threads: unnamed }, APP_PATH, named)).frames).toEqual([]);
  });

  it("names the library it crashed inside, past its compiler-made frames, above the app's", async () => {
    const { body } = await summaryOfFixture("swift-index-crash");
    const frames = body.threads[0]?.frames ?? [];
    const [score, levelRow, forEachItem, partialApply] = [3, 4, 9, 10].map((at) => frames[at]);
    const inSwiftUI = [
      { frames: [partialApply, forEachItem, score, levelRow].flatMap((frame) => frame ?? []) },
    ];
    const summary = await summaryOf({ ...body, threads: inSwiftUI }, APP_PATH, noSymbols);
    expect(frameLines(summary)).toEqual([
      "  inside SwiftUICore: closure #1 in ForEachState.item(at:offset:)",
      "  at GameScreen.score(at:) (GameScreen.swift:152)",
      "  at closure #1 in closure #1 in closure #1 in closure #1 in GameScreen.levelRow.getter (GameScreen.swift:138)",
    ]);
  });

  it("keeps a long frame's source when cutting it short", async () => {
    const { body } = await summaryOfFixture("swift-index-crash");
    const long = `${"closure #1 in ".repeat(30)}GameScreen.body.getter`;
    const frames = [
      { imageIndex: 0, imageOffset: 1, symbol: long, sourceFile: "GameScreen.swift", sourceLine: 50 },
    ];
    const summary = await summaryOf({ ...body, threads: [{ frames }] }, APP_PATH, noSymbols);
    expect(summary.frames[0]).toMatch(/^closure #1 in .*… \(GameScreen\.swift:50\)$/);
    expect(summary.frames[0]).toHaveLength(301);
  });

  it("names the crash without a place when no app frame is left", async () => {
    const { body } = await summaryOfFixture("swift-index-crash");
    const [crashed] = body.threads;
    const compilerOnly = [{ frames: crashed?.frames?.slice(0, 3) ?? [] }];
    const summary = await summaryOf({ ...body, threads: compilerOnly }, APP_PATH, noSymbols);
    expect(summary.frames).toEqual([]);
    expect(crashLine(summary)).toBe("The app crashed: Index out of range.");
  });

  it("names the first app frame with a line, or the top frame when none has one", () => {
    const noLine = "closure #1 in GameScreen.header.getter (GameScreen.swift)";
    const withLine = "GameScreen.header.getter (GameScreen.swift:97)";
    const summary = { exception: "EXC_BREAKPOINT", frames: [noLine, withLine], time: "" };
    expect(crashLine(summary)).toBe(`The app crashed: EXC_BREAKPOINT at ${withLine}.`);
    expect(crashLine({ ...summary, frames: [noLine] })).toBe(`The app crashed: EXC_BREAKPOINT in ${noLine}.`);
  });
});
