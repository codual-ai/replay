import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { launchEnvironment } from "../src/launch-environment.js";
import { startScreenNames } from "../src/screen-names/ios/simulator-screen-names.js";
import { compiles, fakeTools, isThere, tempFolder } from "./helpers/fake-tools.js";

const posts = ["xcrun", "simctl", "notify_post", "DEVICE-1"];
const HIERARCHY = "<UITabBarController 0x1>, state: appeared\n   | <HomeViewController 0x2>, state: appeared";

/** Screen names started with the given fake replies, and the file the app answers in, as the fake app sees it. */
async function started(replies: Parameters<typeof fakeTools>[0]) {
  vi.stubEnv("REPLAY_CACHE_DIR", await tempFolder());
  const calls = await fakeTools([compiles, ...replies]);
  const screens = await startScreenNames();
  const file = screens.environment.CODUAL_REPLAY_SCREENS ?? "";
  vi.stubEnv("CODUAL_REPLAY_SCREENS", file);
  return { screens, file, calls };
}

describe("asking the app which screens it shows", () => {
  it("launches the app with a library built with UIKit, a file and a notification of its own", async () => {
    const { screens, calls } = await started([]);
    const other = await startScreenNames();
    expect(screens.environment.DYLD_INSERT_LIBRARIES).toMatch(/screen-names-[0-9a-f]{16}\.dylib$/);
    expect(screens.environment.CODUAL_REPLAY_SCREENS_ASK).toMatch(/^ai\.codual\.replay\.screens\./);
    expect(other.environment.CODUAL_REPLAY_SCREENS_ASK).not.toBe(
      screens.environment.CODUAL_REPLAY_SCREENS_ASK,
    );
    expect(other.environment.CODUAL_REPLAY_SCREENS).not.toBe(screens.environment.CODUAL_REPLAY_SCREENS);
    const compiled = (await calls()).find((call) => call[3] === "clang");
    expect(compiled).toEqual(expect.arrayContaining(["-framework", "UIKit", "Foundation"]));
    await Promise.all([screens.stop(), other.stop()]);
  });

  it("posts the notification on the device and reads the app's answer, then removes it", async () => {
    const { screens, file, calls } = await started([
      { call: posts, writesFileNamedBy: { variable: "CODUAL_REPLAY_SCREENS", text: HIERARCHY } },
    ]);
    expect(await screens.ask("DEVICE-1")).toBe(HIERARCHY);
    expect(await calls()).toContainEqual([...posts, screens.environment.CODUAL_REPLAY_SCREENS_ASK]);
    expect(await isThere(file)).toBe(false);
    await screens.stop();
  });

  it("never reads an answer left from an earlier ask as this one's", async () => {
    const { screens, file } = await started([]);
    await writeFile(file, HIERARCHY);
    expect(await screens.ask("DEVICE-1")).toBeUndefined();
    await screens.stop();
  }, 10_000);

  it("gives nothing when the app doesn't answer in time, and leaves no file", async () => {
    const { screens, file } = await started([]);
    const start = Date.now();
    expect(await screens.ask("DEVICE-1")).toBeUndefined();
    expect(Date.now() - start).toBeGreaterThanOrEqual(3_000);
    expect(await isThere(file)).toBe(false);
    await screens.stop();
  }, 10_000);

  it("stops waiting when the signal aborts", async () => {
    const { screens } = await started([]);
    const asking = screens.ask("DEVICE-1", AbortSignal.timeout(200));
    await expect(asking).rejects.toThrow();
    await screens.stop();
  });

  it("asks one at a time, so each gets its own answer", async () => {
    const { screens, calls } = await started([
      { call: posts, writesFileNamedBy: { variable: "CODUAL_REPLAY_SCREENS", text: HIERARCHY } },
    ]);
    expect(await Promise.all([screens.ask("DEVICE-1"), screens.ask("DEVICE-1")])).toEqual([
      HIERARCHY,
      HIERARCHY,
    ]);
    expect((await calls()).filter((call) => call[2] === "notify_post")).toHaveLength(2);
    await screens.stop();
  });

  it("refuses a device id that isn't one, before running anything", async () => {
    const { screens, calls } = await started([]);
    await expect(screens.ask("booted; rm -rf /")).rejects.toThrow("isn't valid");
    expect((await calls()).filter((call) => call[1] === "simctl")).toEqual([]);
    await screens.stop();
  });

  it("removes its folder once stopped", async () => {
    const { screens, file } = await started([]);
    await screens.stop();
    expect(await isThere(path.dirname(file))).toBe(false);
  });

  it("keeps one built library in Replay's cache", async () => {
    const cache = await tempFolder();
    vi.stubEnv("REPLAY_CACHE_DIR", cache);
    await fakeTools([compiles]);
    const [first, second] = await Promise.all([startScreenNames(), startScreenNames()]);
    expect(first.environment.DYLD_INSERT_LIBRARIES).toBe(second.environment.DYLD_INSERT_LIBRARIES);
    expect(await readdir(path.join(cache, "screen-names"))).toHaveLength(1);
    await Promise.all([first.stop(), second.stop()]);
  });
});

describe("one launch environment from several", () => {
  it("keeps every library to load, in order, and the other variables", () => {
    expect(
      launchEnvironment(
        { DYLD_INSERT_LIBRARIES: "/cache/netlog.dylib", CODUAL_REPLAY_NETLOG: "/tmp/network.jsonl" },
        { DYLD_INSERT_LIBRARIES: "/cache/screen-names.dylib", CODUAL_REPLAY_SCREENS: "/tmp/screens.txt" },
      ),
    ).toEqual({
      DYLD_INSERT_LIBRARIES: "/cache/netlog.dylib:/cache/screen-names.dylib",
      CODUAL_REPLAY_NETLOG: "/tmp/network.jsonl",
      CODUAL_REPLAY_SCREENS: "/tmp/screens.txt",
    });
  });

  it("keeps the last value of any other variable, and lists no empty library", () => {
    const environments = [
      { MODE: "a", DYLD_INSERT_LIBRARIES: "" },
      { MODE: "b", DYLD_INSERT_LIBRARIES: "/x.dylib" },
      { DYLD_INSERT_LIBRARIES: "" },
    ];
    expect(launchEnvironment(...environments)).toEqual({ MODE: "b", DYLD_INSERT_LIBRARIES: "/x.dylib" });
    expect(launchEnvironment()).toEqual({});
  });
});
