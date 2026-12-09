import { appendFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { originText } from "../src/analytics/analytics-event.js";
import { readEvents } from "../src/analytics/read-events.js";
import type { Body, NetworkEntry } from "../src/network/network-entry.js";
import { networkFile, saveNetwork } from "../src/network/network-file.js";
import { saveRun } from "../src/runs.js";
import { readSettings } from "../src/settings/project-settings.js";
import { parseTag } from "../src/tag.js";
import { mayBeMissing } from "./helpers/event-notes.js";
import { tempFolder } from "./helpers/fake-tools.js";

const NO_HIDING = { secrets: [], hideFields: [] };
const SENT_AT = 1_796_473_442_076;

const textBody = (text: string): Body => ({
  kind: "text",
  text,
  bytes: Buffer.byteLength(text),
  truncated: false,
});

const post = (url: string, body?: Body, method = "POST"): NetworkEntry => ({
  startedAt: SENT_AT,
  durationMs: 40,
  method,
  url,
  request: { headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body }) },
  outcome: { kind: "response", status: 201, headers: {} },
});

/** One event per request, as the search screen of a real app sends them: the name is a stream plus an action. */
const searchEvent = (action: string, more: Record<string, unknown> = {}) =>
  post(
    "https://intake.example.org/v1/events?",
    textBody(
      JSON.stringify(
        {
          app_install_id: "8262D163-5B88-4CED-95B1-22053BC0B279",
          app_session_id: "d8fe63445f8d55bc9c2a",
          $schema: "/analytics/mobile_apps/search/1.0.0",
          meta: { stream: "app.search", id: "1BD08677-6CEE-41D7-A3B2-B79920A43D7C" },
          action,
          source: "search_tab",
          dt: "2026-12-05T09:00:17Z",
          is_anon: true,
          ...more,
        },
        null,
        2,
      ),
    ),
  );

const SEARCH_EVENTS = {
  urlContains: "intake.example.org/v1/events",
  body: "event",
  name: ["meta.stream", "action"],
};

async function runWith(settings: unknown, entries: NetworkEntry[]): Promise<string> {
  const folder = await tempFolder();
  await writeFile(path.join(folder, "replay.json"), JSON.stringify(settings));
  const { id } = await saveRun(folder, parseTag("TASK-1"), []);
  await saveNetwork(folder, id, entries, NO_HIDING);
  return folder;
}

describe("analytics events from a run's requests", () => {
  it("reads one event per request, named from several fields, and shows an event sent twice", async () => {
    const folder = await runWith({ analytics: { requests: [SEARCH_EVENTS] } }, [
      searchEvent("start"),
      post("https://wiki.example.org/w/api.php?search=Apollo"),
      searchEvent("results", { time_to_display_results: 7, number_of_results: 24 }),
      searchEvent("cancel"),
      searchEvent("cancel"),
    ]);
    const { id, events, notes } = await readEvents(folder, "last");
    expect(id).toBe(1);
    expect(notes).toEqual([]);
    expect(events.map(({ name, from }) => `${name} ${originText(from)}`)).toEqual([
      "app.search:start #1",
      "app.search:results #3",
      "app.search:cancel #4",
      "app.search:cancel #5",
    ]);
    expect(events[1]).toEqual({
      name: "app.search:results",
      properties: {
        app_install_id: "[hidden]",
        app_session_id: "d8fe63445f8d55bc9c2a",
        $schema: "/analytics/mobile_apps/search/1.0.0",
        meta: { id: "1BD08677-6CEE-41D7-A3B2-B79920A43D7C" },
        source: "search_tab",
        dt: "2026-12-05T09:00:17Z",
        is_anon: true,
        time_to_display_results: 7,
        number_of_results: 24,
      },
      sentAt: SENT_AT,
      from: { kind: "request", request: 3 },
    });
  });

  it("hides personal data in properties, and the fields hideFields names, even in runs saved before", async () => {
    const folder = await runWith({ hideFields: ["source"], analytics: { requests: [SEARCH_EVENTS] } }, [
      searchEvent("results", { user_email: "maya@example.com", note: "call +1 415 555 0100", user_id: 42 }),
    ]);
    const [event] = (await readEvents(folder, 1)).events;
    expect(event?.properties).toMatchObject({
      app_install_id: "[hidden]",
      source: "[hidden]",
      app_session_id: "d8fe63445f8d55bc9c2a",
      user_email: "[hidden]",
      note: "call [hidden]",
      user_id: "[hidden]",
    });
  });

  it("keeps a hidden field hidden when its insides are an event's properties", async () => {
    const settings = {
      hideFields: ["payload"],
      analytics: { requests: [{ ...SEARCH_EVENTS, name: "action", properties: "payload" }] },
    };
    const folder = await runWith(settings, [
      searchEvent("results", { payload: { value: "private", count: 2 } }),
    ]);
    expect((await readEvents(folder, 1)).events[0]?.properties).toEqual({
      value: "[hidden]",
      count: "[hidden]",
    });
  });

  it("reads batches and arrays, with properties at their own field, and only the requests that match", async () => {
    const batch = {
      sentAt: "2026-12-05T09:00:17Z",
      batch: [
        {
          type: "track",
          event: "fold_completed",
          properties: { steps: 32, deck: "daily" },
          messageId: "m-1",
        },
        { type: "track", event: "deck_opened", properties: { deck: "daily" }, messageId: "m-2" },
      ],
    };
    const array = [{ name: "level_up", params: { level: 3 } }];
    const folder = await runWith(
      {
        analytics: {
          requests: [
            {
              urlContains: "events.example.com/v1/batch",
              body: "batch",
              list: "batch",
              name: "event",
              properties: "properties",
            },
            {
              urlContains: "collect.example.net/e",
              method: "post",
              body: "array",
              name: "name",
              properties: "params",
            },
          ],
        },
      },
      [
        post("https://events.example.com/v1/batch", textBody(JSON.stringify(batch))),
        post("https://collect.example.net/e", textBody(JSON.stringify(array)), "GET"),
        post("https://collect.example.net/e", textBody(JSON.stringify(array))),
      ],
    );
    const { events } = await readEvents(folder, 1);
    expect(events.map(({ name, properties, from }) => [name, properties, originText(from)])).toEqual([
      ["fold_completed", { steps: 32, deck: "daily" }, "#1"],
      ["deck_opened", { deck: "daily" }, "#1"],
      ["level_up", { level: 3 }, "#3"],
    ]);
  });

  it("reads a request by the first kind it matches only, so overlapping kinds count nothing twice", async () => {
    const event = { urlContains: "intake.example.org", body: "event", name: "action" };
    const folder = await runWith({ analytics: { requests: [SEARCH_EVENTS, event] } }, [
      searchEvent("cancel"),
    ]);
    expect((await readEvents(folder, 1)).events.map(({ name }) => name)).toEqual(["app.search:cancel"]);
  });

  it("says which requests' events couldn't be read, and why", async () => {
    const url = "https://intake.example.org/v1/events";
    const folder = await runWith({ analytics: { requests: [SEARCH_EVENTS] } }, [
      post(url),
      post(url, { kind: "binary", bytes: 812 }),
      post(url, { kind: "text", text: '{"action":"sta', bytes: 70_000, truncated: true }),
      post(url, textBody("action=start")),
      post(url, textBody('[{"action":"start"}]')),
      post(url, textBody('{"meta":{"stream":""},"action":7}')),
      post(url, textBody('{"meta":{}}')),
    ]);
    const { events, notes } = await readEvents(folder, 1);
    expect(events.map(({ name }) => name)).toEqual(["7"]);
    expect(notes).toEqual(
      mayBeMissing(
        "Request 1's events couldn't be read: it has no body.",
        "Request 2's events couldn't be read: its body isn't text.",
        "Request 3's events couldn't be read: its body was cut at 64 KB.",
        "Request 4's events couldn't be read: its body is a form; name the field holding the events with formField.",
        "Request 5's events couldn't be read: it doesn't hold one event.",
        "Request 7: 1 of its items aren't events with a name at meta.stream, action.",
      ),
    );
  });

  it("reads deeply nested bodies, and says which events have no properties and which saved lines are unreadable", async () => {
    const url = "https://intake.example.org/v1/events";
    const deep = `{"action":"start","nested":${"[".repeat(10_000)}0${"]".repeat(10_000)}}`;
    const folder = await runWith(
      {
        analytics: { requests: [{ urlContains: url, body: "event", name: "action", properties: "params" }] },
      },
      [post(url, textBody(deep)), post(url, textBody('{"action":"cancel","params":[1]}'))],
    );
    await appendFile(networkFile(folder, 1), "not a request\n");
    const { events, notes } = await readEvents(folder, 1);
    expect(events.map(({ name, properties }) => [name, properties])).toEqual([
      ["start", {}],
      ["cancel", {}],
    ]);
    const noProperties = (request: number) => ({
      kind: "properties-may-be-missing",
      text: `Request ${request}: 1 of its events have no object at params, so no properties.`,
    });
    expect(notes).toEqual([
      ...mayBeMissing("1 saved requests couldn't be read."),
      noProperties(1),
      noProperties(2),
    ]);
  });

  it("needs an analytics section, and names each bad field in it", async () => {
    await expect(readEvents(await runWith({}, []), 1)).rejects.toThrow(
      "replay.json has no analytics section, so Replay doesn't know which requests or lines are events.",
    );
    const bad = await runWith(
      {
        analytics: {
          requests: [
            { urlContains: "a.example", body: "event", name: "event", list: "batch" },
            { urlContains: "b.example", body: "batch", name: "has space" },
          ],
        },
      },
      [],
    );
    const listMessage = 'names where a batch\'s events are: give it with "body": "batch", and only then';
    await expect(readSettings(bad)).rejects.toThrow(
      [
        `- analytics.requests.0.list: ${listMessage}`,
        "- analytics.requests.1.name: has to be a field path, such as event or meta.stream: field names joined by dots",
      ].join("\n"),
    );
  });
});
