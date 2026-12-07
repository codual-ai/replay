import { describe, expect, it } from "vitest";
import type { AnalyticsEvent } from "../src/analytics/analytics-event.js";
import { checkEvents, type EventCheck, parseEventChecks } from "../src/analytics/event-checks.js";
import { checkLines } from "../src/analytics/events-text.js";
import type { RunEvents } from "../src/analytics/read-events.js";

const event = (request: number, name: string, properties: Record<string, unknown> = {}): AnalyticsEvent => ({
  name,
  properties,
  sentAt: 1_796_473_442_076 + request,
  from: { kind: "request", request },
});

const RUN: RunEvents = {
  id: 4,
  notes: [],
  events: [
    event(1, "search_start", { source: "search_tab" }),
    event(3, "search_results", { source: "search_tab", time_to_display_results: 7 }),
    event(5, "search_cancel", { source: "search_tab" }),
    event(6, "search_cancel", { source: "search_tab" }),
    event(7, "fold_completed", { steps: 31, deck: { kind: "daily" } }),
    event(8, "profile_saved", { user_email: "[hidden]", plan: "free" }),
  ],
};

const sentences = (...checks: EventCheck[]) =>
  checkEvents(RUN, checks).map(({ outcome, sentence }) => [outcome, sentence]);

describe("checks on a run's events", () => {
  it("passes when each fired as often as expected, with the values given", () => {
    expect(
      sentences(
        { event: "search_start", count: { exactly: 1 }, properties: { source: "search_tab" } },
        { event: "search_cancel", count: { atLeast: 1 } },
        { event: "search_error", count: "never" },
      ),
    ).toEqual([
      ["passed", 'search_start fired 1 time with source="search_tab" (request #1).'],
      ["passed", "search_cancel fired 2 times (requests #5, #6)."],
      ["passed", "search_error fired 0 times."],
    ]);
  });

  it("says what was expected and what was seen for each kind of count", () => {
    expect(
      sentences(
        { event: "search_cancel", count: { exactly: 1 }, properties: { source: "search_tab" } },
        { event: "search_cancel", count: "never" },
        { event: "search_error", count: { atLeast: 1 } },
      ),
    ).toEqual([
      [
        "failed",
        'search_cancel fired 2 times with source="search_tab", expected exactly 1 (requests #5, #6).',
      ],
      ["failed", "search_cancel fired 2 times, expected never (requests #5, #6)."],
      ["failed", "search_error fired 0 times, expected at least 1."],
    ]);
  });

  it("names the values the event fired with instead, nested and missing ones too", () => {
    expect(
      sentences({
        event: "fold_completed",
        count: { exactly: 1 },
        properties: { steps: 32, "deck.kind": "daily", mode: "fast" },
      }),
    ).toEqual([
      [
        "failed",
        'fold_completed fired 0 times with steps=32, deck.kind="daily", mode="fast", expected exactly 1. It fired 1 time with other values: steps=31, no mode (#7).',
      ],
    ]);
  });

  it("is unsure when a value it names is hidden, and fails only when no hidden value could make it pass", () => {
    const hidden =
      "user_email is hidden as personal data, so it can't be compared; check another property, or the hiding rules in replay.json.";
    expect(
      sentences(
        { event: "profile_saved", count: { exactly: 1 }, properties: { user_email: "maya@example.com" } },
        { event: "profile_saved", count: "never", properties: { user_email: "maya@example.com" } },
        { event: "profile_saved", count: { exactly: 2 }, properties: { user_email: "maya@example.com" } },
      ),
    ).toEqual([
      [
        "unsure",
        `profile_saved fired 0 times with user_email="maya@example.com", expected exactly 1. It fired 1 time with other values: user_email="[hidden]" (#8). ${hidden}`,
      ],
      [
        "unsure",
        `profile_saved fired 0 times with user_email="maya@example.com", expected never. It fired 1 time with other values: user_email="[hidden]" (#8). ${hidden}`,
      ],
      [
        "failed",
        `profile_saved fired 0 times with user_email="maya@example.com", expected exactly 2. It fired 1 time with other values: user_email="[hidden]" (#8). ${hidden}`,
      ],
    ]);
  });

  it("prints notes, one line per check, and how many passed", () => {
    const run = { ...RUN, notes: ["Request 9's events couldn't be read: its body isn't JSON."] };
    const results = checkEvents(run, [
      { event: "search_start", count: { exactly: 1 } },
      { event: "search_cancel", count: { exactly: 1 } },
    ]);
    expect(checkLines(run, results)).toEqual([
      "Request 9's events couldn't be read: its body isn't JSON.",
      "UNSURE  search_start fired 1 time, expected exactly 1 (request #1). Some events may be missing (see the notes above), so this can't be confirmed.",
      "FAIL  search_cancel fired 2 times, expected exactly 1 (requests #5, #6).",
      "0 of 2 checks passed; 1 unsure.",
    ]);
    expect(checkLines(RUN, checkEvents(RUN, [{ event: "search_start", count: { exactly: 1 } }]))).toEqual([
      "pass  search_start fired 1 time (request #1).",
      "1 of 1 check passed.",
    ]);
  });

  it("reads checks from JSON, naming each bad field", () => {
    const text =
      '{"checks":[{"event":"search_cancel","count":{"exactly":1},"properties":{"source":"search_tab"}}]}';
    expect(parseEventChecks(text, "checks.json")).toEqual([
      { event: "search_cancel", count: { exactly: 1 }, properties: { source: "search_tab" } },
    ]);
    expect(() => parseEventChecks("{", "checks.json")).toThrow("checks.json isn't valid JSON.");
    expect(() =>
      parseEventChecks(
        '{"checks":[{"event":"a","count":{"exactly":0}},{"event":"b","count":"once","extra":1}]}',
        "c.json",
      ),
    ).toThrow(
      [
        "c.json isn't valid:",
        '- checks.0.count.exactly: has to be 1 or more; for 0, write "count": "never"',
        '- checks.1.count: has to be "never", {"exactly": n} or {"atLeast": n}',
        "- checks.1: has a field it doesn't know: extra",
      ].join("\n"),
    );
    expect(() =>
      parseEventChecks('{"checks":[{"event":"a","count":"never","properties":{"a b":1}}]}', "c.json"),
    ).toThrow("checks.0.properties.a b");
  });
});
