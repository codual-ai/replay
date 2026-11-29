import { describe, expect, it } from "vitest";
import { appOutputLine } from "../src/app-output.js";
import { cleanText, displayLine, type LogLine, mergeByTime } from "../src/lines.js";
import { parseTag } from "../src/tag.js";
import { parseLogTime, unifiedLogLine } from "../src/unified-log.js";
import { LOG_BANNER, logEvent } from "./helpers/simulator.js";

const tag = parseTag("TASK-123");
const NOW = Date.parse("2026-11-29T12:00:00.000Z");

describe("the app's printed output", () => {
  it("keeps a tagged line without the terminal's carriage return, its time marked as when it was read", () => {
    expect(appOutputLine("[TASK-123] cart total: 42\r", tag, NOW)).toEqual({
      time: NOW,
      isTimeEstimated: true,
      source: "print",
      text: "[TASK-123] cart total: 42",
    });
  });

  it("leaves out untagged lines and NSLog's copy on stderr, which the unified log already has", () => {
    expect(appOutputLine("cart total: 42", tag, NOW)).toBeUndefined();
    expect(appOutputLine("2026-11-29 04:27:19.869 Shop[341:59a1] [TASK-123] paid", tag, NOW)).toBeUndefined();
  });

  it("keeps a printed line that only starts with a date", () => {
    expect(appOutputLine("2026-11-29 04:27:19.869 [TASK-123] paid", tag, NOW)?.source).toBe("print");
  });
});

describe("the unified log", () => {
  it("reads an event's message and the time it was logged", () => {
    const line = unifiedLogLine(logEvent("[TASK-123] paid", "2026-11-29 04:26:44.414000-0800"), tag, NOW);
    expect(line).toEqual({
      time: Date.parse("2026-11-29T12:26:44.414Z"),
      source: "log",
      text: "[TASK-123] paid",
    });
  });

  it("passes over the banner, events for another tag and lines that aren't events", () => {
    expect(unifiedLogLine(LOG_BANNER, tag, NOW)).toBeUndefined();
    expect(
      unifiedLogLine(logEvent("[TASK-9] paid", "2026-11-29 04:26:44.414000-0800"), tag, NOW),
    ).toBeUndefined();
    expect(unifiedLogLine("{not json", tag, NOW)).toBeUndefined();
  });

  it("uses the time it was read when the log writes its time in another form", () => {
    expect(parseLogTime("yesterday")).toBeUndefined();
    expect(unifiedLogLine(logEvent("[TASK-123] paid", "yesterday"), tag, NOW)).toEqual({
      time: NOW,
      isTimeEstimated: true,
      source: "log",
      text: "[TASK-123] paid",
    });
  });
});

describe("lines", () => {
  it("merges both streams in time order, keeping the read order for the same moment", () => {
    const line = (time: number, source: LogLine["source"], text: string): LogLine => ({ time, source, text });
    const merged = mergeByTime([
      line(300, "print", "third"),
      line(100, "log", "first"),
      line(200, "print", "second, read first"),
      line(200, "log", "second, read next"),
    ]);
    expect(merged.map((each) => each.text)).toEqual([
      "first",
      "second, read first",
      "second, read next",
      "third",
    ]);
  });

  it("strips escape sequences and other control characters but keeps tabs and newlines", () => {
    expect(cleanText("\u001b[31m[TASK-123]\u001b[0m a\tb\nc\u009b")).toBe("[31m[TASK-123][0m a\tb\nc");
  });

  it("cuts very long text", () => {
    expect(cleanText("x".repeat(5_000))).toHaveLength(1_001);
  });

  it("shows the time of day, the source and the text, with ~ before an estimated time", () => {
    expect(displayLine({ time: NOW + 7, source: "log", text: "[TASK-123] paid" })).toBe(
      "12:00:00.007 log   [TASK-123] paid",
    );
    expect(displayLine({ time: NOW, isTimeEstimated: true, source: "log", text: "[TASK-123] paid" })).toBe(
      "~12:00:00.000 log   [TASK-123] paid",
    );
  });
});
