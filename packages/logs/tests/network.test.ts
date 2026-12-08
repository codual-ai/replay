import { readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { networkCaptureFor } from "../src/network/capture-for-device.js";
import type { NetworkCapture, StartNetworkCapture } from "../src/network/network-capture.js";
import type { NetworkEntry } from "../src/network/network-entry.js";
import { saveNetwork } from "../src/network/network-file.js";
import { isNetworkQuiet } from "../src/network/network-quiet.js";
import { recordNetwork } from "../src/network/network-recording.js";
import { MAX_BODY_BYTES, redactEntry } from "../src/network/redact-entry.js";
import { tempFolder } from "./helpers/fake-tools.js";

const NO_HIDING = { secrets: [], hideFields: [] };

const TOKEN = "sk_live_TEST123";

const postEntry = (overrides: Partial<NetworkEntry> = {}): NetworkEntry => ({
  startedAt: 1_796_473_442_076,
  durationMs: 355,
  method: "POST",
  url: `https://shop.example/cart?token=${TOKEN}`,
  request: {
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Api-Key": "abc" },
    body: { kind: "text", text: `{"cart":3,"apiToken":"${TOKEN}"}`, bytes: 39, truncated: false },
  },
  outcome: {
    kind: "response",
    status: 201,
    headers: { "set-cookie": "session=1", "Content-Type": "application/json" },
    body: { kind: "text", text: '{"ok":true}', bytes: 11, truncated: false },
  },
  ...overrides,
});

const savedFile = (folder: string, id: number) =>
  path.join(folder, ".replay", "runs", String(id), "network.jsonl");

const readSaved = async (folder: string, id: number) =>
  (await readFile(savedFile(folder, id), "utf8"))
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));

/** A capture that hands back these entries and notes, and counts how often it was stopped. */
function fakeCapture(entries: NetworkEntry[], notes: string[] = []) {
  const stops: string[] = [];
  const capture: NetworkCapture = {
    environment: { NETWORK_FILE: "/tmp/requests" },
    readActivity: async () => ({ kind: "unseen" as const }),
    stop: async () => {
      stops.push("stopped");
      return { kind: "recorded" as const, entries, notes };
    },
  };
  const start: StartNetworkCapture = async () => capture;
  return { start, stops };
}

describe("redacting a request", () => {
  it("hides secret headers whatever their case, and the listed secrets everywhere else", () => {
    const shown = redactEntry(postEntry(), [TOKEN]);
    expect(shown.url).toBe("https://shop.example/cart?token=[secret]");
    expect(shown.request.headers).toEqual({
      Authorization: "[secret]",
      "Content-Type": "application/json",
      "X-Api-Key": "[secret]",
    });
    expect(shown.request.body).toEqual({
      kind: "text",
      text: '{"cart":3,"apiToken":"[secret]"}',
      bytes: 39,
      truncated: false,
    });
    expect(shown.outcome).toMatchObject({ headers: { "set-cookie": "[secret]" } });
    expect(JSON.stringify(shown)).not.toContain(TOKEN);
  });

  it("hides the listed secrets in a failed request's error", () => {
    const failed = postEntry({ outcome: { kind: "failed", error: `refused ${TOKEN}` } });
    expect(redactEntry(failed, [TOKEN]).outcome).toEqual({ kind: "failed", error: "refused [secret]" });
  });

  it("cuts a text body to 64 KB and says so, leaving a binary body's size alone", () => {
    const long = "é".repeat(MAX_BODY_BYTES);
    const entry = postEntry({
      request: {
        headers: {},
        body: { kind: "text", text: long, bytes: 2 * MAX_BODY_BYTES, truncated: false },
      },
      outcome: { kind: "response", status: 200, headers: {}, body: { kind: "binary", bytes: 900_000 } },
    });
    const shown = redactEntry(entry, []);
    expect(shown.request.body).toMatchObject({ kind: "text", bytes: 2 * MAX_BODY_BYTES, truncated: true });
    const text = shown.request.body?.kind === "text" ? shown.request.body.text : "";
    expect(Buffer.byteLength(text)).toBe(MAX_BODY_BYTES);
    expect(text.endsWith("é")).toBe(true);
    expect(shown.outcome).toMatchObject({ body: { kind: "binary", bytes: 900_000 } });
  });

  it("drops the start of a listed secret that a body the app cut ends with", () => {
    const entry = postEntry({
      request: {
        headers: {},
        body: { kind: "text", text: '{"token":"sk_live_TE', bytes: 70_000, truncated: true },
      },
    });
    expect(redactEntry(entry, ["TELEMETRY", TOKEN]).request.body).toMatchObject({ text: '{"token":"' });
  });

  it("keeps a body the app already cut marked as cut", () => {
    const entry = postEntry({
      request: { headers: {}, body: { kind: "text", text: "{", bytes: 70_000, truncated: true } },
    });
    expect(redactEntry(entry, []).request.body).toMatchObject({ truncated: true });
  });
});

describe("saving a run's requests", () => {
  it("saves them redacted, one JSON line each, next to the run's other files", async () => {
    const folder = await tempFolder();
    await saveNetwork(folder, 4, [postEntry(), postEntry({ method: "GET" })], {
      secrets: [TOKEN],
      hideFields: [],
    });
    const saved = await readSaved(folder, 4);
    expect(saved.map((entry) => entry.method)).toEqual(["POST", "GET"]);
    expect(await readFile(savedFile(folder, 4), "utf8")).not.toContain(TOKEN);
  });

  it("replaces a file an earlier run of the same number left, and writes none for no requests", async () => {
    const folder = await tempFolder();
    await saveNetwork(folder, 1, [postEntry()], NO_HIDING);
    await saveNetwork(folder, 1, [], NO_HIDING);
    await expect(readFile(savedFile(folder, 1))).rejects.toThrow("ENOENT");
  });

  it("writes through no link left in the file's place", async () => {
    const folder = await tempFolder();
    const outside = path.join(await tempFolder(), "elsewhere.jsonl");
    await writeFile(outside, "kept");
    await saveNetwork(folder, 1, [], NO_HIDING);
    await symlink(outside, savedFile(folder, 1));
    await saveNetwork(folder, 1, [postEntry()], NO_HIDING);
    expect(await readFile(outside, "utf8")).toBe("kept");
    expect(await readSaved(folder, 1)).toHaveLength(1);
  });
});

describe("recording a run's requests", () => {
  it("launches the app with the capture's variables, then saves what it recorded, redacted", async () => {
    const folder = await tempFolder();
    const { start, stops } = fakeCapture([postEntry()], ["1 recorded requests couldn't be read."]);
    const notes: string[] = [];
    const recording = recordNetwork(start, { note: (text) => notes.push(text), secrets: [TOKEN] });
    expect(await recording.start()).toEqual({ NETWORK_FILE: "/tmp/requests" });
    await recording.stop();
    await recording.stop();
    await recording.save(folder, 2);
    expect(stops).toEqual(["stopped"]);
    expect(notes).toEqual(["Network log: 1 recorded requests couldn't be read."]);
    expect((await readSaved(folder, 2))[0].request.headers.Authorization).toBe("[secret]");
    expect(await readFile(savedFile(folder, 2), "utf8")).not.toContain(TOKEN);
  });

  it("keeps the first 2,000 requests of a busy run and counts the rest", async () => {
    const folder = await tempFolder();
    const { start } = fakeCapture(Array.from({ length: 2_003 }, () => postEntry()));
    const notes: string[] = [];
    const recording = recordNetwork(start, { note: (text) => notes.push(text) });
    await recording.start();
    await recording.stop();
    await recording.save(folder, 1);
    expect(notes).toEqual(["Network log: kept the app's first 2000 requests; later ones were left out."]);
    expect(await readSaved(folder, 1)).toHaveLength(2_000);
  });

  it("notes a capture that couldn't watch the app, and saves no requests", async () => {
    const folder = await tempFolder();
    const notes: string[] = [];
    const reason = "Network log unavailable: this iOS version isn't supported yet.";
    const recording = recordNetwork(
      async () => ({
        environment: {},
        readActivity: async () => ({ kind: "unseen" as const }),
        stop: async () => ({ kind: "unavailable" as const, reason }),
      }),
      { note: (text) => notes.push(text) },
    );
    await recording.start();
    await recording.stop();
    await recording.save(folder, 1);
    expect(notes).toEqual([reason]);
    await expect(readFile(savedFile(folder, 1))).rejects.toThrow("ENOENT");
  });

  it("notes a capture that can't start, and launches the app as it is", async () => {
    const notes: string[] = [];
    const recording = recordNetwork(
      async () => {
        throw new Error("no compiler");
      },
      { note: (text) => notes.push(text) },
    );
    expect(await recording.start()).toEqual({});
    await recording.stop();
    expect(notes).toEqual(["Network log: couldn't record the app's requests: no compiler"]);
  });

  it("stops the run when it is stopped while the capture starts", async () => {
    const stop = new AbortController();
    stop.abort(new Error("Stopped."));
    const recording = recordNetwork(
      async () => {
        throw new Error("aborted");
      },
      { note: () => undefined },
    );
    await expect(recording.start(stop.signal)).rejects.toThrow("Stopped.");
  });

  it("notes a capture that can't be read, and tells the user when saving fails", async () => {
    const notes: string[] = [];
    const statuses: string[] = [];
    const recording = recordNetwork(
      async () => ({
        environment: {},
        readActivity: async () => ({ kind: "unseen" as const }),
        stop: async () => {
          throw new Error("file gone");
        },
      }),
      { note: (text) => notes.push(text), onStatus: (text) => statuses.push(text) },
    );
    await recording.start();
    await recording.stop();
    expect(notes).toEqual(["Network log: couldn't read the app's requests: file gone"]);
    const folder = await tempFolder();
    await writeFile(path.join(folder, ".replay"), "a file, not a folder");
    await recording.save(folder, 1);
    expect(statuses[0]).toMatch(/^Couldn't save the run's requests: /);
  });
});

describe("a capture that is turned off", () => {
  it("sees no activity and says why it recorded nothing", async () => {
    const start = networkCaptureFor("ios-simulator", { isOnForRun: false, settings: {} });
    const capture = await start();
    expect(capture.environment).toEqual({});
    expect(await capture.readActivity()).toEqual({ kind: "unseen" });
    expect(await capture.stop()).toEqual({ kind: "unavailable", reason: "Network log off for this run." });
  });
});

describe("whether the app's requests are quiet", () => {
  const QUIET_MS = 2_000;
  const watched = (inFlight: number, changedAt: number) => ({
    kind: "watched" as const,
    inFlight,
    changedAt,
  });

  it("isn't while a request is under way, however long it has been", () => {
    expect(isNetworkQuiet(watched(1, 0), 60_000, QUIET_MS)).toBe(false);
  });

  it("is once none is under way and the last one finished long enough ago", () => {
    expect(isNetworkQuiet(watched(0, 10_000), 11_999, QUIET_MS)).toBe(false);
    expect(isNetworkQuiet(watched(0, 10_000), 12_000, QUIET_MS)).toBe(true);
  });

  it("is when nothing was seen, since there is nothing to wait for", () => {
    expect(isNetworkQuiet({ kind: "unseen" }, 0, QUIET_MS)).toBe(true);
  });
});
