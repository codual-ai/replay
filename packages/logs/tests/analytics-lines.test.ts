import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkEvents } from "../src/analytics/event-checks.js";
import { eventGroups } from "../src/analytics/events-text.js";
import { readEvents } from "../src/analytics/read-events.js";
import type { LogLine } from "../src/lines.js";
import type { NetworkEntry } from "../src/network/network-entry.js";
import { saveNetwork } from "../src/network/network-file.js";
import { saveRun } from "../src/runs.js";
import { readSettings } from "../src/settings/project-settings.js";
import { parseTag } from "../src/tag.js";
import { mayBeMissing } from "./helpers/event-notes.js";
import { tempFolder } from "./helpers/fake-tools.js";

const START = 1_796_473_442_000;
const logged = (texts: readonly string[]): LogLine[] =>
  texts.map((text, index) => ({ time: START + index * 10, source: "print", text }));

/** A run of these tagged lines, and these requests, with `replay.json` holding `settings`. */
async function runWith(
  settings: unknown,
  texts: readonly string[],
  entries: NetworkEntry[] = [],
): Promise<string> {
  const folder = await tempFolder();
  await writeFile(path.join(folder, "replay.json"), JSON.stringify(settings));
  const { id } = await saveRun(folder, parseTag("TASK-1"), logged(texts));
  await saveNetwork(folder, id, entries, { secrets: [], hideFields: [] });
  return folder;
}

const NAME_JSON = { analytics: { lines: [{ marker: "event:", format: "name-json" }] } };

describe("analytics events from log lines", () => {
  it("reads a name then its JSON properties after the marker, personal data hidden", async () => {
    const folder = await runWith(NAME_JSON, [
      '[TASK-1] event: fold_completed {"steps":32,"user_email":"maya@example.com"}',
      "[TASK-1] subtotal: 42.0",
      "[TASK-1] event: deck_opened",
    ]);
    const run = await readEvents(folder, "last");
    expect(run.notes).toEqual([]);
    expect(run.events).toEqual([
      {
        name: "fold_completed",
        properties: { steps: 32, user_email: "[hidden]" },
        sentAt: START,
        from: { kind: "line", line: 1 },
      },
      { name: "deck_opened", properties: {}, sentAt: START + 20, from: { kind: "line", line: 3 } },
    ]);
    expect(eventGroups(run, {})).toEqual(["fold_completed ×1  line 1", "deck_opened    ×1  line 3"]);
    expect(
      checkEvents(run, [{ event: "fold_completed", count: { exactly: 1 }, properties: { steps: 32 } }]),
    ).toEqual([
      expect.objectContaining({
        outcome: "passed",
        sentence: "fold_completed fired 1 time with steps=32 (line 1).",
      }),
    ]);
  });

  it("reads a JSON event after the marker, with its name and properties at their paths", async () => {
    const settings = {
      analytics: {
        lines: [{ marker: "[TASK-1] track", format: "json", name: "event", properties: "properties" }],
      },
    };
    const folder = await runWith(settings, [
      '[TASK-1] track {"event":"fold_completed","properties":{"steps":32,"user_id":"u-81"}}',
    ]);
    expect((await readEvents(folder, 1)).events.map(({ name, properties }) => [name, properties])).toEqual([
      ["fold_completed", { steps: 32, user_id: "[hidden]" }],
    ]);
  });

  it("reads requests and lines together, in time order", async () => {
    const text = JSON.stringify({ event: "fold_completed", properties: { steps: 32 } });
    const request: NetworkEntry = {
      startedAt: START + 5,
      durationMs: 40,
      method: "POST",
      url: "https://events.example.com/v1/e",
      request: { headers: {}, body: { kind: "text", text, bytes: text.length, truncated: false } },
      outcome: { kind: "response", status: 200, headers: {} },
    };
    const settings = {
      analytics: {
        requests: [
          { urlContains: "events.example.com", body: "event", name: "event", properties: "properties" },
        ],
        lines: NAME_JSON.analytics.lines,
      },
    };
    const folder = await runWith(settings, ['[TASK-1] event: fold_completed {"steps":32}'], [request]);
    const run = await readEvents(folder, 1);
    expect(run.events.map(({ from }) => from)).toEqual([
      { kind: "line", line: 1 },
      { kind: "request", request: 1 },
    ]);
    expect(eventGroups(run, {})).toEqual(["fold_completed ×2  line 1 #1"]);
    expect(checkEvents(run, [{ event: "fold_completed", count: { exactly: 1 } }])[0]?.sentence).toBe(
      "fold_completed fired 2 times, expected exactly 1 (from line 1, #1).",
    );
  });

  it("says which lines' events couldn't be read, and why", async () => {
    const settings = {
      analytics: {
        lines: [
          { marker: "event:", format: "name-json" },
          { marker: "track:", format: "json", name: "event" },
        ],
      },
    };
    const folder = await runWith(settings, [
      "[TASK-1] event:",
      "[TASK-1] event: opened [1, 2]",
      `[TASK-1] event: opened {"note":"${"x".repeat(20)}…`,
      "[TASK-1] track: not json",
      '[TASK-1] track: {"name":"opened"}',
    ]);
    expect(await readEvents(folder, 1)).toMatchObject({
      events: [],
      notes: mayBeMissing(
        "Line 1's event couldn't be read: it has no event name after \"event:\".",
        "Line 2's event couldn't be read: its properties aren't a JSON object.",
        "Line 3's event couldn't be read: it was cut short.",
        "Line 4's event couldn't be read: what follows track: isn't JSON.",
        "Line 5's event couldn't be read: it has no event name at event.",
      ),
    });
  });

  it("hides home folders, says when properties aren't an object, and passes on notes about missing lines", async () => {
    const settings = {
      analytics: { lines: [{ marker: "track:", format: "json", name: "event", properties: "properties" }] },
    };
    const folder = await tempFolder();
    await writeFile(path.join(folder, "replay.json"), JSON.stringify(settings));
    const missing = "2 lines couldn't be read.";
    await saveRun(
      folder,
      parseTag("TASK-1"),
      logged([
        '[TASK-1] track: {"event":"opened","properties":{"file":"/Users/maya/private/notes.txt"}}',
        '[TASK-1] track: {"event":"opened","properties":[1]}',
      ]),
      [missing, "Network log off for this project."],
    );
    expect(await readEvents(folder, 1)).toMatchObject({
      events: [{ name: "opened", properties: { file: "~/private/notes.txt" } }],
      notes: mayBeMissing(
        missing,
        "Line 2's event couldn't be read: it has no object at properties, so no properties.",
      ),
    });
  });

  it("needs requests or lines, and a format for each line kind", async () => {
    await expect(readSettings(await runWith({ analytics: {} }, []))).rejects.toThrow(
      "- analytics: names requests or lines that carry events",
    );
    await expect(
      readSettings(await runWith({ analytics: { lines: [{ marker: "event:", format: "csv" }] } }, [])),
    ).rejects.toThrow("- analytics.lines.0.format:");
  });
});
