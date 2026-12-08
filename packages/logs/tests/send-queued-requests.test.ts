import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NetworkActivity } from "../src/network/network-capture.js";
import { type EndingApp, sendQueuedRequests } from "../src/record/send-queued-requests.js";

const START = 1_000_000;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  vi.useRealTimers();
});

const watched = (inFlight: number, changedAt: number): NetworkActivity => ({
  kind: "watched",
  inFlight,
  changedAt,
});

/** An app whose activity, `msAfterStart` into the test, is what `activityAt` says. */
function fakeApp(activityAt: (msAfterStart: number) => NetworkActivity) {
  const sent: string[] = [];
  const app: EndingApp = {
    sendToBackground: async () => {
      sent.push("background");
    },
    readActivity: async () => activityAt(Date.now() - START),
  };
  return { app, sent };
}

/** Runs the send to its end, moving the fake clock along; returns the notes it left. */
async function notesOf(app: EndingApp, signal?: AbortSignal, forMs = 15_000): Promise<string[]> {
  const notes: string[] = [];
  const sending = sendQueuedRequests(app, (text) => notes.push(text), signal);
  await vi.advanceTimersByTimeAsync(forMs);
  await sending;
  return notes;
}

describe("letting the app send its queued requests", () => {
  it("waits at least 3 s after sending the app to the background, even when nothing is under way", async () => {
    const { app, sent } = fakeApp(() => watched(0, START - 60_000));
    expect(await notesOf(app)).toEqual([
      "Sent the app to the background and waited 3.0 s for its requests to finish.",
    ]);
    expect(sent).toEqual(["background"]);
  });

  it("counts the 3 s from when the app is in the background, as sending it there can take a while", async () => {
    const app: EndingApp = {
      sendToBackground: () => new Promise((resolve) => setTimeout(resolve, 2_000)),
      readActivity: async () => watched(0, START - 60_000),
    };
    expect(await notesOf(app)).toEqual([
      "Sent the app to the background and waited 5.0 s for its requests to finish.",
    ]);
  });

  it("still waits up to 10 s for requests after a slow background command", async () => {
    const app: EndingApp = {
      sendToBackground: () => new Promise((resolve) => setTimeout(resolve, 9_000)),
      readActivity: async () => watched(1, START),
    };
    expect(await notesOf(app, undefined, 25_000)).toEqual([
      "Stopped waiting after 19.0 s with 1 request still in progress.",
    ]);
  });

  it("gives up on a background command that takes over 10 s", async () => {
    const asked: (AbortSignal | undefined)[] = [];
    const app: EndingApp = {
      sendToBackground: (signal) => {
        asked.push(signal);
        return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
      },
      readActivity: async () => watched(0, START),
    };
    expect(await notesOf(app)).toEqual([
      "Couldn't let the app send its queued requests: Sending the app to the background took over 10 s.",
    ]);
    expect(asked[0]?.aborted).toBe(true);
  });

  it("waits while a request is under way, then until 2 s have passed without one", async () => {
    const { app } = fakeApp((ms) => (ms < 5_000 ? watched(1, START + 1_000) : watched(0, START + 5_000)));
    expect(await notesOf(app)).toEqual([
      "Sent the app to the background and waited 7.0 s for its requests to finish.",
    ]);
  });

  it("stops waiting after 10 s, and says how many requests were still under way", async () => {
    const { app } = fakeApp(() => watched(2, START + 1_000));
    expect(await notesOf(app)).toEqual(["Stopped waiting after 10.0 s with 2 requests still in progress."]);
  });

  it("says when the app kept making requests that each finished", async () => {
    const { app } = fakeApp((ms) => watched(0, START + ms));
    expect(await notesOf(app)).toEqual(["Stopped waiting after 10.0 s: the app was still making requests."]);
  });

  it("does nothing when the app's requests aren't watched", async () => {
    const { app, sent } = fakeApp(() => ({ kind: "unseen" }));
    expect(await notesOf(app)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("notes a background that failed, without failing", async () => {
    const app: EndingApp = {
      sendToBackground: async () => {
        throw new Error("Couldn't send the app to the background. Unable to launch");
      },
      readActivity: async () => watched(0, START),
    };
    expect(await notesOf(app)).toEqual([
      "Couldn't let the app send its queued requests: Couldn't send the app to the background. Unable to launch",
    ]);
  });

  it("notes a file error by its code, not the paths it names", async () => {
    const denied = Object.assign(new Error("EACCES: permission denied, open '/Users/maya/activity.json'"), {
      code: "EACCES",
      syscall: "open",
    });
    const { app } = fakeApp((ms) => {
      if (ms > 0) throw denied;
      return watched(0, START);
    });
    expect(await notesOf(app)).toEqual([
      "Couldn't let the app send its queued requests: a file system error (EACCES)",
    ]);
  });

  it("hides home folders in a failed command's output", async () => {
    const app: EndingApp = {
      sendToBackground: async () => {
        throw new Error("xcrun simctl failed:\nNo such file: /Users/maya/Library/Shop.app");
      },
      readActivity: async () => watched(0, START),
    };
    expect(await notesOf(app)).toEqual([
      "Couldn't let the app send its queued requests: xcrun simctl failed:\nNo such file: ~/Library/Shop.app",
    ]);
  });

  it("stops waiting when the run is stopped", async () => {
    const stop = new AbortController();
    const { app } = fakeApp((ms) => {
      if (ms >= 1_000) stop.abort();
      return watched(1, START);
    });
    expect(await notesOf(app, stop.signal)).toEqual([
      "Stopped waiting for the app's requests to finish: the run was stopped.",
    ]);
  });
});
