import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readEvents } from "../src/analytics/read-events.js";
import type { NetworkEntry } from "../src/network/network-entry.js";
import { saveNetwork } from "../src/network/network-file.js";
import { saveRun } from "../src/runs.js";
import { readSettings } from "../src/settings/project-settings.js";
import { parseTag } from "../src/tag.js";
import { mayBeMissing } from "./helpers/event-notes.js";
import { tempFolder } from "./helpers/fake-tools.js";

const TRACK = "https://api.events.example.com/track/?ip=0";

const request = (url: string, text?: string, method = "POST"): NetworkEntry => ({
  startedAt: 1_796_473_442_076,
  durationMs: 40,
  method,
  url,
  request: {
    headers: {},
    ...(text === undefined
      ? {}
      : { body: { kind: "text", text, bytes: Buffer.byteLength(text), truncated: false } }),
  },
  outcome: {
    kind: "response",
    status: 200,
    headers: {},
    body: { kind: "text", text: "1", bytes: 1, truncated: false },
  },
});

/** A batch as many analytics libraries send it: an array of events, each a name and its properties. */
const BATCH = [
  {
    event: "fold_completed",
    properties: {
      token: "0f3c9a7e21b84d6c",
      time: 1_796_473_441_812,
      distinct_id: "$device:8E2A61F0-5C3B-4A7D-9F11-2B6C0D4E7A93",
      $os: "iOS",
      steps: 32,
      user_email: "maya@example.com",
    },
  },
  { event: "deck_opened", properties: { deck: "daily", cust_ref: "C-4471" } },
];
const JSON_BATCH = JSON.stringify(BATCH);
const base64 = (text: string) => Buffer.from(text).toString("base64");
/** Base64 cut into lines of 64 characters, as some libraries write it. */
const base64Lines = (text: string) => (base64(text).match(/.{1,64}/g) ?? []).join("\r\n");

const SETTINGS = {
  hideFields: ["cust_ref"],
  analytics: {
    requests: [{ urlContains: "api.events.example.com/track", preset: "event-properties-array" }],
  },
};

async function runWith(settings: unknown, entries: NetworkEntry[], secrets: string[] = []): Promise<string> {
  const folder = await tempFolder();
  await writeFile(path.join(folder, "replay.json"), JSON.stringify(settings));
  const { id } = await saveRun(folder, parseTag("TASK-1"), []);
  await saveNetwork(folder, id, entries, { secrets, hideFields: [] });
  return folder;
}

const EXPECTED = [
  {
    name: "fold_completed",
    properties: {
      token: "[secret]",
      time: 1_796_473_441_812,
      distinct_id: "[hidden]",
      $os: "iOS",
      steps: 32,
      user_email: "[hidden]",
    },
  },
  { name: "deck_opened", properties: { deck: "daily", cust_ref: "[hidden]" } },
];

describe("events in forms, base64 and addresses", () => {
  it("reads the same batch with one preset, however it was sent, personal data hidden", async () => {
    const bodies = [
      JSON_BATCH,
      `data=${encodeURIComponent(base64(JSON_BATCH))}`,
      `data=${encodeURIComponent(base64(JSON_BATCH))}&verbose=1`,
      // Base64 in lines, its `+` left as it is, as an older library sends it.
      `ip=1&data=${base64Lines(JSON_BATCH).replaceAll("\r\n", "%0D%0A")}`,
      `data=${encodeURIComponent(JSON_BATCH)}`,
    ];
    const folder = await runWith(
      SETTINGS,
      bodies.map((body) => request(TRACK, body)),
    );
    const { events, notes } = await readEvents(folder, 1);
    expect(notes).toEqual([]);
    expect(events.map(({ name, properties, from }) => ({ name, properties, from }))).toEqual(
      [1, 2, 3, 4, 5].flatMap((number) =>
        EXPECTED.map((event) => ({ ...event, from: { kind: "request", request: number } })),
      ),
    );
  });

  it("keeps secrets hidden inside base64, and a field hideFields names hidden whole", async () => {
    const body = `data=${encodeURIComponent(base64(JSON_BATCH))}`;
    const folder = await runWith(SETTINGS, [request(TRACK, body)], ["0f3c9a7e21b84d6c"]);
    expect((await readEvents(folder, 1)).events[0]?.properties).toMatchObject({ token: "[secret]" });
    await writeFile(path.join(folder, "replay.json"), JSON.stringify({ ...SETTINGS, hideFields: ["data"] }));
    expect(await readEvents(folder, 1)).toMatchObject({
      events: [],
      notes: mayBeMissing("Request 1's events couldn't be read: its data field is hidden as personal data."),
    });
  });

  it("reads a form with a trailing & or a bare parameter", async () => {
    const value = encodeURIComponent(base64(JSON_BATCH));
    const folder = await runWith(SETTINGS, [
      request(TRACK, `data=${value}&`),
      request(TRACK, `debug&data=${value}`),
    ]);
    const { events, notes } = await readEvents(folder, 1);
    expect(notes).toEqual([]);
    expect(events).toHaveLength(4);
  });

  it("reads events from an address parameter", async () => {
    const settings = {
      analytics: {
        requests: [
          {
            urlContains: "pixel.example.com/e",
            queryField: "data",
            body: "array",
            name: "event",
            properties: "properties",
          },
        ],
      },
    };
    const url = `https://pixel.example.com/e?data=${encodeURIComponent(base64(JSON_BATCH))}&_=1`;
    const { events } = await readEvents(await runWith(settings, [request(url, undefined, "GET")]), 1);
    expect(events.map(({ name }) => name)).toEqual(["fold_completed", "deck_opened"]);
  });

  it("reads an address parameter when the host, an IP address, is saved hidden", async () => {
    const settings = {
      analytics: { requests: [{ urlContains: ":3000/e", queryField: "data", body: "array", name: "event" }] },
    };
    const url = `http://192.168.1.20:3000/e?data=${encodeURIComponent(base64(JSON_BATCH))}`;
    const { events, notes } = await readEvents(await runWith(settings, [request(url, undefined, "GET")]), 1);
    expect(notes).toEqual([]);
    expect(events.map(({ name }) => name)).toEqual(["fold_completed", "deck_opened"]);
  });

  it("says why a form's events couldn't be read", async () => {
    const plain = {
      analytics: {
        requests: [{ urlContains: "api.events.example.com/track", body: "array", name: "event" }],
      },
    };
    const formFolder = await runWith(plain, [
      request(TRACK, `data=${encodeURIComponent(base64(JSON_BATCH))}`),
    ]);
    expect((await readEvents(formFolder, 1)).notes).toEqual(
      mayBeMissing(
        "Request 1's events couldn't be read: its body is a form; name the field holding the events with formField.",
      ),
    );
    const folder = await runWith(SETTINGS, [
      request(TRACK, "ip=1&verbose=1"),
      request(TRACK, "data=not%20events"),
      request(TRACK, `data=${base64("not json")}`),
      request(`https://pixel.example.com/e#top?data=${base64(JSON_BATCH)}`, undefined, "GET"),
    ]);
    const settings = {
      analytics: {
        requests: [
          ...SETTINGS.analytics.requests,
          { urlContains: "pixel.example.com", queryField: "data", body: "array", name: "event" },
        ],
      },
    };
    await writeFile(path.join(folder, "replay.json"), JSON.stringify(settings));
    expect((await readEvents(folder, 1)).notes).toEqual(
      mayBeMissing(
        "Request 1's events couldn't be read: its body has no data field.",
        "Request 2's events couldn't be read: its data field holds neither JSON nor base64 JSON.",
        "Request 3's events couldn't be read: its data field holds neither JSON nor base64 JSON.",
        "Request 4's events couldn't be read: its address has no data parameter.",
      ),
    );
  });

  it("fills a kind in from its preset, its own fields winning, and names what's missing", async () => {
    const folder = await runWith(
      {
        analytics: {
          requests: [{ urlContains: "a.example", preset: "event-properties-array", properties: "props" }],
        },
      },
      [],
    );
    expect((await readSettings(folder)).analytics?.requests).toEqual([
      { urlContains: "a.example", body: "array", name: "event", properties: "props", formField: "data" },
    ]);
    const missing = await runWith(
      {
        analytics: {
          requests: [
            { urlContains: "a.example", name: "event" },
            { urlContains: "b.example", body: "array" },
            { urlContains: "c.example", preset: "event-properties-array", queryField: "data" },
            { urlContains: "d.example", preset: "a-library" },
          ],
        },
      },
      [],
    );
    await expect(readSettings(missing)).rejects.toThrow(
      [
        '- analytics.requests.0.body: is needed, unless a preset gives it: "event", "array" or "batch"',
        "- analytics.requests.1.name: is needed, unless a preset gives it: where each event's name is",
        "- analytics.requests.2.queryField: reads the address instead of the body, so it goes without formField",
        '- analytics.requests.3.preset: Invalid input: expected "event-properties-array"',
      ].join("\n"),
    );
  });
});
