import { describe, expect, it } from "vitest";
import { unifiedLogArgs } from "../src/record/unified-log-stream.js";
import { hasTag, parseTag, tagPredicate } from "../src/tag.js";

describe("tags", () => {
  it.each(["TASK-123", "cart.v2", "a_b", "X".repeat(64)])("accepts %s", (text) => {
    expect(parseTag(text)).toBe(text);
  });

  it.each([
    "",
    "X".repeat(65),
    "TASK 123",
    'TASK"123',
    "TASK\\123",
    'x" OR eventMessage CONTAINS "',
    "$(rm -rf ~)",
    "[TASK-123]",
  ])("refuses %j", (text) => {
    expect(() => parseTag(text)).toThrow("A tag is 1 to 64 letters, digits, dots, dashes or underscores");
  });

  it.each(["add", "list", "remove", "check"])("refuses %s, which replay logs takes as a command", (text) => {
    expect(() => parseTag(text)).toThrow("add, list, remove and check are commands, so they can't be tags.");
  });

  it("matches the tag in brackets only, not a longer tag that starts the same", () => {
    const tag = parseTag("TASK-123");
    expect(hasTag("[TASK-123] cart total: 42", tag)).toBe(true);
    expect(hasTag("[TASK-1234] cart total: 42", tag)).toBe(false);
    expect(hasTag("TASK-123 cart total: 42", tag)).toBe(false);
  });

  it("puts the tag in a quoted predicate, passed to log stream as one argument", () => {
    const tag = parseTag("TASK-123");
    expect(tagPredicate(tag)).toBe('eventMessage CONTAINS "[TASK-123]"');
    const args = unifiedLogArgs("UDID", tag);
    expect(args.slice(-2)).toEqual(["--predicate", 'eventMessage CONTAINS "[TASK-123]"']);
  });
});
