import { mkdir, readdir, readFile, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { recordAttached } from "../src/record/record-attached.js";
import { recordLaunch } from "../src/record/record-launch.js";
import { LABEL_HEIGHT, PADDING, shrinkToWidth, sideBySide } from "../src/screenshots/layout.js";
import { blankImage, decodePng, encodePng, MAX_FILE_BYTES, readPngFile } from "../src/screenshots/png.js";
import { runScreenshots } from "../src/screenshots/run-screenshots.js";
import { parseTag } from "../src/tag.js";
import { fakeTools, tempFolder } from "./helpers/fake-tools.js";
import { buildableApp, listedDevices, logEvent, logStream, OWN_UDID } from "./helpers/simulator.js";

const tag = parseTag("TASK-123");
// A 3×5 RGBA PNG made by another encoder, its five rows filtered none, sub, up, average and Paeth.
const FILTERED_RGBA =
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAAFCAYAAACAcVaiAAAATElEQVR4nAFBAL7/AKVNyhglMLsdbRMs3gHWI3suA/vEREat2v8CQSEZqHAeXuoVlaXAAxX8H5Omc2s7Mhmp0ARcCzD/1UWlPY3x1YpUHBvHFWkOMgAAAABJRU5ErkJggg==";
const FILTERED_RGB = [
  [165, 77, 202, 37, 48, 187, 109, 19, 44],
  [214, 35, 123, 217, 30, 63, 31, 203, 25],
  [23, 68, 148, 73, 60, 157, 52, 96, 190],
  [32, 30, 105, 218, 160, 238, 185, 153, 127],
  [124, 41, 153, 175, 229, 147, 60, 214, 84],
].flat();
const SCREEN = encodePng(blankImage(800, 20, [10, 20, 30])).toString("base64");
const screenshotReply = { call: ["xcrun", "simctl", "io"], writesLastArgumentBase64: SCREEN };
/** Stops the capture a second after it starts, and keeps what Replay says. */
function stopAfterASecond() {
  const stop = new AbortController();
  const statuses: string[] = [];
  const onStatus = (text: string) => {
    statuses.push(text);
    if (text.startsWith("Showing lines")) setTimeout(() => stop.abort(), 1_000);
  };
  return { statuses, options: { signal: stop.signal, onStatus } };
}
const savedScreenshots = async (folder: string) =>
  (await readdir(path.join(folder, ".replay", "runs", "1")).catch(() => [])).sort();

describe("PNG files", () => {
  it("reads an RGBA PNG through every row filter, dropping alpha", () => {
    const image = decodePng(Buffer.from(FILTERED_RGBA, "base64"));
    expect([image.width, image.height]).toEqual([3, 5]);
    expect([...image.pixels]).toEqual(FILTERED_RGB);
  });

  it("writes a PNG it reads back the same", () => {
    const image = { width: 3, height: 5, pixels: Uint8Array.from(FILTERED_RGB) };
    expect(decodePng(encodePng(image))).toEqual(image);
  });

  it("refuses a PNG kind it can't read, plainly", () => {
    const sixteenBit = encodePng(blankImage(1, 1, [0, 0, 0]));
    sixteenBit[24] = 16;
    expect(() => decodePng(sixteenBit)).toThrow(
      "Only 8-bit RGB or RGBA PNGs that aren't interlaced can be read.",
    );
    expect(() => decodePng(Buffer.from("PNG"))).toThrow("Not a PNG file.");
    const empty = encodePng(blankImage(1, 1, [0, 0, 0]));
    empty.writeUInt32BE(0, 16);
    expect(() => decodePng(empty)).toThrow("A 0×1 PNG isn't a screenshot Replay can read.");
  });

  it("refuses a screenshot with too many pixels, or a file too big, before reading it", async () => {
    const huge = encodePng(blankImage(1, 1, [0, 0, 0]));
    huge.writeUInt32BE(4_097, 16);
    huge.writeUInt32BE(8_192, 20);
    expect(() => decodePng(huge)).toThrow("A 4097×8192 PNG isn't a screenshot Replay can read.");
    const file = path.join(await tempFolder(), "big.png");
    await writeFile(file, encodePng(blankImage(1, 1, [0, 0, 0])));
    await truncate(file, MAX_FILE_BYTES + 1);
    await expect(readPngFile(file)).rejects.toThrow("too big to be a screenshot");
  });

  it("won't inflate more image data than the header's size holds", () => {
    const tooMuch = encodePng(blankImage(100, 100, [0, 0, 0]));
    tooMuch.writeUInt32BE(1, 16);
    tooMuch.writeUInt32BE(1, 20);
    expect(() => decodePng(tooMuch)).toThrow();
  });
});

describe("screenshot layout", () => {
  it("scales down to the width, averaging the pixels each one covers", () => {
    const image = {
      width: 2,
      height: 2,
      pixels: Uint8Array.from([0, 0, 0, 200, 200, 200, 100, 100, 100, 100, 100, 100]),
    };
    expect(shrinkToWidth(image, 1)).toEqual({
      width: 1,
      height: 1,
      pixels: Uint8Array.from([100, 100, 100]),
    });
    expect(shrinkToWidth(image, 4)).toBe(image);
  });

  it("puts the panels in a row under their labels, padded all round", () => {
    const image = sideBySide([
      { label: "Run 9 · before", image: blankImage(100, 200, [255, 255, 255]) },
      { label: "Run 10 · after", image: blankImage(90, 180, [255, 255, 255]) },
    ]);
    expect([image.width, image.height]).toEqual([PADDING * 3 + 190, PADDING * 2 + LABEL_HEIGHT + 200]);
    const at = (x: number, y: number) => [
      ...image.pixels.subarray((y * image.width + x) * 3, (y * image.width + x) * 3 + 3),
    ];
    expect(at(PADDING + 50, PADDING + LABEL_HEIGHT + 100)).toEqual([255, 255, 255]);
    expect(at(PADDING + 100 + PADDING + 45, PADDING + LABEL_HEIGHT + 190)).not.toEqual([255, 255, 255]);
  });
});

describe("a run's screenshots", () => {
  it("saves the screen when the tag first logs and at the end, scaled down", async () => {
    const { folder, replies } = await buildableApp();
    const calls = await fakeTools([
      ...replies,
      screenshotReply,
      logStream([logEvent("[TASK-123] paid", "2026-11-29 04:26:44.414000-0800")]),
      { call: ["xcrun", "simctl", "launch"], stdout: "Shop started\n", hangMs: 60_000 },
    ]);
    const stop = new AbortController();
    await recordLaunch(folder, tag, {
      signal: stop.signal,
      onLine: () => setTimeout(() => stop.abort(), 1_000),
    });
    expect(await savedScreenshots(folder)).toEqual(["end.png", "first-log.png"]);
    const saved = decodePng(await readFile(path.join(folder, ".replay", "runs", "1", "first-log.png")));
    expect([saved.width, saved.height]).toEqual([400, 10]);
    const shotOf = (await calls()).filter((call) => call[2] === "io").map((call) => call[3]);
    expect(new Set(shotOf)).toEqual(new Set([OWN_UDID]));
  });

  it("never screenshots a simulator it attaches to", async () => {
    const folder = await tempFolder();
    const calls = await fakeTools([
      listedDevices([{ udid: "USERS-UDID", name: "iPhone 16", state: "Booted" }]),
      screenshotReply,
      logStream([logEvent("[TASK-123] paid", "2026-11-29 04:26:44.414000-0800")], "USERS-UDID"),
    ]);
    await recordAttached(folder, tag, { seconds: 0.5 });
    expect((await calls()).some((call) => call[2] === "io")).toBe(false);
    expect(await savedScreenshots(folder)).toEqual([]);
  });

  it("saves only the end screen when the tag never logs, clearing one left by an earlier run 1", async () => {
    const { folder, replies } = await buildableApp();
    await mkdir(path.join(folder, ".replay", "runs", "1"), { recursive: true });
    await writeFile(path.join(folder, ".replay", "runs", "1", "first-log.png"), "stale");
    await fakeTools([
      ...replies,
      screenshotReply,
      logStream([]),
      { call: ["xcrun", "simctl", "launch"], stdout: "Shop started\n", hangMs: 60_000 },
    ]);
    await recordLaunch(folder, tag, stopAfterASecond().options);
    expect(await savedScreenshots(folder)).toEqual(["end.png"]);
  });

  it("saves only the first-log screen when the app exits", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([
      ...replies,
      screenshotReply,
      logStream([]),
      { call: ["xcrun", "simctl", "launch"], stdout: "[TASK-123] crashed\n", hangMs: 1_500 },
    ]);
    await recordLaunch(folder, tag);
    expect(await savedScreenshots(folder)).toEqual(["first-log.png"]);
  });

  it("says so when a screenshot can't be taken, and still saves the run", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([
      ...replies,
      logStream([]),
      { call: ["xcrun", "simctl", "launch"], stdout: "Shop started\n", hangMs: 60_000 },
    ]);
    const { statuses, options } = stopAfterASecond();
    const run = await recordLaunch(folder, tag, options);
    expect(run.id).toBe(1);
    expect(
      statuses.some((text) => text.startsWith("Couldn't take the screenshot at the end of the run:")),
    ).toBe(true);
    expect(await savedScreenshots(folder)).toEqual([]);
  });

  it("takes one screenshot at a time, so a failed step's never clashes with the run's own", async () => {
    let active = 0;
    let mostAtOnce = 0;
    const simulator = {
      screenshot: async (file: string) => {
        mostAtOnce = Math.max(mostAtOnce, ++active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        await writeFile(file, encodePng(blankImage(2, 2, [0, 0, 0])));
        active--;
      },
    };
    const screenshots = runScreenshots(simulator, {});
    screenshots.tagLogged();
    const folder = await tempFolder();
    await Promise.all([screenshots.screenshot(path.join(folder, "step.png")), screenshots.takeEnd()]);
    expect(mostAtOnce).toBe(1);
  });

  it("takes the first-log screenshot only once, however many tagged lines come", async () => {
    let taken = 0;
    const simulator = {
      screenshot: async (file: string) => {
        taken++;
        await writeFile(file, encodePng(blankImage(2, 2, [0, 0, 0])));
      },
    };
    const screenshots = runScreenshots(simulator, {});
    screenshots.tagLogged();
    screenshots.tagLogged();
    await screenshots.stop();
    expect(taken).toBe(1);
  });

  it("pauses once the screenshot being taken is done, takes none while paused, and takes the next after", async () => {
    const events: string[] = [];
    const simulator = {
      screenshot: async (file: string) => {
        events.push("shot started");
        await delay(20);
        await writeFile(file, encodePng(blankImage(2, 2, [0, 0, 0])));
        events.push("shot done");
      },
    };
    const screenshots = runScreenshots(simulator, {});
    screenshots.tagLogged();
    const resume = await screenshots.pause();
    events.push("paused");
    await expect(screenshots.screenshot("failed-step.png")).rejects.toThrow("sign in");
    await screenshots.takeEnd();
    expect(events).toEqual(["shot started", "shot done", "paused"]);
    resume();
    await screenshots.screenshot(path.join(await tempFolder(), "after.png"));
    expect(events.filter((event) => event === "shot done")).toHaveLength(2);
  });

  it("takes no end screenshot once the app has quit, as it would show the home screen", async () => {
    const { folder, replies } = await buildableApp();
    await fakeTools([
      ...replies,
      // Each capture takes a while, so the app quits while the end screen settles.
      { ...screenshotReply, hangMs: 1_500 },
      logStream([]),
      { call: ["xcrun", "simctl", "launch"], stdout: "Shop started\n", hangMs: 2_000 },
    ]);
    await recordLaunch(folder, tag, stopAfterASecond().options);
    expect(await savedScreenshots(folder)).toEqual([]);
  });
});
