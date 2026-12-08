import { access, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { netlogLibrary } from "../src/network/ios/build-netlog.js";
import { startSimulatorNetworkCapture } from "../src/network/ios/simulator-network-capture.js";
import { fakeTools, tempFolder } from "./helpers/fake-tools.js";

const compiles = { call: ["xcrun", "--sdk", "iphonesimulator", "clang"], writesLastArgument: "a library" };
const REQUEST = {
  startedAt: 1,
  durationMs: 2,
  method: "GET",
  url: "https://shop.example/cart",
  request: { headers: {} },
  outcome: { kind: "response", status: 200, headers: {} },
};

const WATCHING = '{"netlog":"watching"}';

async function startedCapture() {
  vi.stubEnv("REPLAY_CACHE_DIR", await tempFolder());
  await fakeTools([compiles]);
  return startSimulatorNetworkCapture();
}

const isThere = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

describe("the simulator's network library", () => {
  it("is built and signed for the simulator once, then taken from Replay's cache", async () => {
    vi.stubEnv("REPLAY_CACHE_DIR", await tempFolder());
    const calls = await fakeTools([compiles]);
    const library = await netlogLibrary();
    expect(await netlogLibrary()).toBe(library);
    expect(await readFile(library, "utf8")).toBe("a library");
    const made = await calls();
    expect(made.filter((call) => call[3] === "clang")).toHaveLength(1);
    expect(made.find((call) => call[3] === "clang")).toEqual(
      expect.arrayContaining(["-arch", "arm64", "x86_64", "-dynamiclib"]),
    );
    expect(made.filter((call) => call[1] === "codesign")).toEqual([
      expect.arrayContaining(["--sign", "-", expect.stringMatching(/\.tmp$/)]),
    ]);
  });

  it("fails when it can't be built, and leaves nothing half-built in the cache", async () => {
    const cache = await tempFolder();
    vi.stubEnv("REPLAY_CACHE_DIR", cache);
    await fakeTools([{ ...compiles, stderr: "error: no SDK", exitCode: 1 }]);
    await expect(netlogLibrary()).rejects.toThrow("error: no SDK");
    expect(await readdir(path.join(cache, "network"))).toEqual([]);
  });
});

describe("capturing on the simulator", () => {
  it("launches the app with the library and a file of its own, then reads and removes that file", async () => {
    vi.stubEnv("REPLAY_CACHE_DIR", await tempFolder());
    await fakeTools([compiles]);
    const capture = await startSimulatorNetworkCapture();
    const { DYLD_INSERT_LIBRARIES, CODUAL_REPLAY_NETLOG } = capture.environment;
    expect(DYLD_INSERT_LIBRARIES).toMatch(/netlog-[0-9a-f]{16}\.dylib$/);
    const file = CODUAL_REPLAY_NETLOG ?? "";
    await writeFile(file, `${WATCHING}\n${JSON.stringify(REQUEST)}\nnot json\n`);
    expect(await capture.stop()).toEqual({
      kind: "recorded",
      entries: [REQUEST],
      notes: ["1 recorded requests couldn't be read."],
    });
    expect(await isThere(path.dirname(file))).toBe(false);
  });

  it("decodes the compressed bodies the library hands over", async () => {
    const capture = await startedCapture();
    const sent = gzipSync('{"event":"open"}');
    const body = {
      kind: "compressed",
      encoding: "gzip",
      base64: sent.toString("base64"),
      bytes: sent.length,
    };
    const posted = { ...REQUEST, method: "POST", request: { headers: {}, body } };
    await writeFile(
      capture.environment.CODUAL_REPLAY_NETLOG ?? "",
      `${WATCHING}\n${JSON.stringify(posted)}\n`,
    );
    const reading = await capture.stop();
    expect(reading.kind === "recorded" ? reading.entries[0]?.request.body : undefined).toEqual({
      kind: "text",
      text: '{"event":"open"}',
      bytes: sent.length,
      truncated: false,
      encoding: "gzip",
    });
  });

  it("reads no requests when the library watched and the app made none", async () => {
    const capture = await startedCapture();
    await writeFile(capture.environment.CODUAL_REPLAY_NETLOG ?? "", `${WATCHING}\n`);
    expect(await capture.stop()).toEqual({ kind: "recorded", entries: [], notes: [] });
  });

  it("says so when the library couldn't watch requests on this iOS", async () => {
    const capture = await startedCapture();
    await writeFile(capture.environment.CODUAL_REPLAY_NETLOG ?? "", '{"netlog":"unsupported"}\n');
    expect(await capture.stop()).toEqual({
      kind: "unavailable",
      reason: "Network log unavailable: this iOS version isn't supported yet.",
    });
  });

  it("reads how many of the app's requests are under way, and nothing before the app loaded the library", async () => {
    const capture = await startedCapture();
    const file = capture.environment.CODUAL_REPLAY_NETLOG_ACTIVITY ?? "";
    expect(path.dirname(file)).toBe(path.dirname(capture.environment.CODUAL_REPLAY_NETLOG ?? ""));
    expect(await capture.readActivity()).toEqual({ kind: "unseen" });
    await writeFile(file, '{"inFlight":1,"changedAt":1000}');
    expect(await capture.readActivity()).toEqual({ kind: "watched", inFlight: 1, changedAt: 1_000 });
    await capture.stop();
    expect(await isThere(file)).toBe(false);
  });

  it.each([
    ["a count below zero", '{"inFlight":-1,"changedAt":1000}'],
    ["no time", '{"inFlight":1}'],
    ["half a file", '{"inFlight":1,"chan'],
  ])("fails in plain words when the activity file has %s", async (_, text) => {
    const capture = await startedCapture();
    await writeFile(capture.environment.CODUAL_REPLAY_NETLOG_ACTIVITY ?? "", text);
    await expect(capture.readActivity()).rejects.toThrow(
      "Couldn't read which of the app's requests are under way.",
    );
    await capture.stop();
  });

  it("says so when the app never loaded the library", async () => {
    const capture = await startedCapture();
    expect(await capture.stop()).toEqual({
      kind: "unavailable",
      reason: "Network log unavailable: the app didn't load Replay's network library.",
    });
  });
});
