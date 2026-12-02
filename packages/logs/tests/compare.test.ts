import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { compareRuns, parseRunRef } from "../src/compare/compare-runs.js";
import { comparisonMarkdown, comparisonText, escapeMarkdown } from "../src/compare/compare-text.js";
import { compareLines } from "../src/compare/pair-lines.js";
import type { LogLine } from "../src/lines.js";
import type { RunOutcome } from "../src/run-outcome.js";
import { runPath, saveRun } from "../src/runs.js";
import { parseTag } from "../src/tag.js";
import { tempFolder } from "./helpers/fake-tools.js";

const tag = parseTag("TASK-123");
const other = parseTag("TASK-9");
const NO_SCREENSHOTS =
  "No screenshots side by side: runs 1 and 2 have none (an older or attached run, or taking one failed).";
const START = Date.parse("2026-11-29T12:00:00.000Z");
const logLines = (texts: readonly string[]): LogLine[] =>
  texts.map((text, index) => ({ time: START + index, source: "print", text }));

const changes = (before: string[], after: string[]) =>
  compareLines(before, after).changed.map((line) => [line.label, line.before.value, line.after.value]);

async function savedRuns(...runs: (readonly string[])[]) {
  const folder = await tempFolder();
  for (const texts of runs) await saveRun(folder, tag, logLines(texts));
  return folder;
}

describe("pairing lines", () => {
  it("pairs lines by label, not position, and keeps what didn't change apart", () => {
    const comparison = compareLines(
      ["subtotal: 0.0", "items: 2", "tax: 1.5"],
      ["tax: 1.5", "items: 2", "subtotal: 42.0"],
    );
    expect(comparison.changed.map((line) => [line.label, line.before.value, line.after.value])).toEqual([
      ["subtotal:", "0.0", "42.0"],
    ]);
    expect(comparison.unchanged.map(({ text }) => text)).toEqual(["items: 2", "tax: 1.5"]);
    expect([comparison.onlyBefore, comparison.onlyAfter]).toEqual([[], []]);
  });

  it("pairs equal values of a repeated label first, so a line that disappears doesn't shift the rest", () => {
    const comparison = compareLines(["price: 1", "price: 2", "price: 3"], ["price: 2", "price: 3"]);
    expect(comparison.changed).toEqual([]);
    expect(comparison.onlyBefore.map(({ value }) => value)).toEqual(["1"]);
    expect(comparison.unchanged.map(({ value }) => value)).toEqual(["2", "3"]);
  });

  it("pairs the rest of a repeated label in order: the first with the first, the second with the second", () => {
    expect(changes(["row: 1", "row: 2", "row: 3"], ["row: 1", "row: 5"])).toEqual([["row:", "2", "5"]]);
    expect(compareLines(["row: 1", "row: 2", "row: 3"], ["row: 1", "row: 5"]).onlyBefore).toEqual([
      { text: "row: 3", label: "row:", value: "3" },
    ]);
  });

  it("splits at the first : or =, so a value may hold either", () => {
    expect(changes(["url: a?b=1", "count=3"], ["url: a?b=2", "count=4"])).toEqual([
      ["url:", "a?b=1", "a?b=2"],
      ["count=", "3", "4"],
    ]);
  });

  it("pairs a line with no label by its words, so only its numbers can change", () => {
    expect(changes(["loaded 3 items in 20 ms"], ["loaded 5 items in 18 ms"])).toEqual([
      ["loaded # items in # ms", "loaded 3 items in 20 ms", "loaded 5 items in 18 ms"],
    ]);
  });

  it("collapses spaces in a label, so `total :` and `total:` pair", () => {
    expect(changes(["cart  total : 1"], ["cart total: 2"])).toEqual([["cart total:", "1", "2"]]);
  });

  it("treats UUIDs, hex and long ids in a line with no label as values", () => {
    expect(
      changes(
        ["opened 3f2504e0-4f89-11d3-9a0c-0305e82c3301", "at 0x7ff3a1", "session a1b2c3d4e5f6g7"],
        ["opened 6ba7b810-9dad-11d1-80b4-00c04fd430c8", "at 0x7ff3b9", "session z9y8x7w6v5u4t3"],
      ).map(([label]) => label),
    ).toEqual(["opened #", "at #", "session #"]);
  });

  it("takes signs and exponents as part of a number", () => {
    expect(changes(["offset -1", "elapsed 1e-7 ms"], ["offset +1", "elapsed 0.0001 ms"])).toEqual([
      ["offset #", "offset -1", "offset +1"],
      ["elapsed # ms", "elapsed 1e-7 ms", "elapsed 0.0001 ms"],
    ]);
  });

  it("lists lines that appear or disappear, and a line it can't split by its whole text", () => {
    const comparison = compareLines(["paid", "retrying"], ["paid", "done", ""]);
    expect(comparison.unchanged.map(({ text }) => text)).toEqual(["paid"]);
    expect(comparison.onlyBefore.map(({ text }) => text)).toEqual(["retrying"]);
    expect(comparison.onlyAfter.map(({ text }) => text)).toEqual(["done", ""]);
  });
});

describe("comparing runs", () => {
  it("compares the tag's last two runs by default, without the tag or anything before it", async () => {
    const folder = await savedRuns(["[TASK-123] subtotal: 0.0"], ["12:00 [TASK-123] subtotal: 42.0"]);
    const comparison = await compareRuns(folder);
    expect([comparison.before.id, comparison.after.id]).toEqual([1, 2]);
    expect(comparison.lines.changed.map((line) => line.label)).toEqual(["subtotal:"]);
  });

  it("resolves last and previous within the tag, and puts the older run first whatever the order", async () => {
    const folder = await savedRuns(["[TASK-123] a: 1"], ["[TASK-123] a: 2"]);
    await saveRun(folder, other, logLines(["[TASK-9] a: 3"]));
    const comparison = await compareRuns(folder, { runA: "last", runB: "previous", tag });
    expect([comparison.before.id, comparison.after.id]).toEqual([1, 2]);
    const withNumbered = compareRuns(folder, { runA: 1, runB: "last" });
    await expect(withNumbered).resolves.toMatchObject({ before: { id: 1 }, after: { id: 2 } });
  });

  it("takes previous from the newest run's tag when none is given", async () => {
    const folder = await savedRuns(["[TASK-123] a: 1"]);
    await saveRun(folder, other, logLines(["[TASK-9] a: 3"]));
    await expect(compareRuns(folder)).rejects.toThrow("There is only one run for TASK-9, run 2;");
  });

  it("says plainly when a run is unknown or the same twice", async () => {
    const folder = await savedRuns(["[TASK-123] a: 1"], []);
    await expect(compareRuns(await tempFolder())).rejects.toThrow("There are no runs yet");
    await expect(compareRuns(folder, { runA: 1, runB: 9 })).rejects.toThrow("There is no run 9.");
    await expect(compareRuns(folder, { runA: 1, runB: 1 })).rejects.toThrow("Both name run 1");
    await expect(compareRuns(folder, { tag: other })).rejects.toThrow("There are no runs for TASK-9 yet.");
  });

  it("shows an empty run as everything gone, with a warning, and refuses two empty runs", async () => {
    const folder = await savedRuns(["[TASK-123] a: 1"], []);
    const comparison = await compareRuns(folder);
    expect(comparison.lines.onlyBefore.map(({ text }) => text)).toEqual(["a: 1"]);
    expect(comparison.warnings).toEqual(["Run 2 has no lines holding [TASK-123]; check that it ran."]);
    const bothEmpty = await savedRuns([], []);
    await expect(compareRuns(bothEmpty)).rejects.toThrow("Runs 1 and 2 have no lines");
  });

  it("warns when every one of several pairs changed, as ids or times would", async () => {
    const folder = await savedRuns(
      ["[TASK-123] a: 1", "[TASK-123] b: 1"],
      ["[TASK-123] a: 2", "[TASK-123] b: 2"],
    );
    expect((await compareRuns(folder)).warnings).toEqual([
      "Every paired line changed; the values may include ids or times.",
    ]);
  });

  it("warns, but compares, when the runs are for different tags", async () => {
    const folder = await savedRuns(["[TASK-123] a: 1"]);
    await saveRun(folder, other, logLines(["[TASK-9] a: 2"]));
    const comparison = await compareRuns(folder, { runA: 1, runB: 2 });
    expect(comparison.warnings).toEqual([
      "Run 1 is for TASK-123 and run 2 for TASK-9; compared all the same.",
    ]);
    expect(comparison.lines.changed).toHaveLength(1);
  });

  it("says when last and previous passed over a run that can't be read", async () => {
    const folder = await savedRuns(["[TASK-123] a: 1"], ["[TASK-123] a: 2"]);
    await writeFile(runPath(folder, 3), "not a run\n");
    const comparison = await compareRuns(folder);
    expect([comparison.before.id, comparison.after.id]).toEqual([1, 2]);
    expect(comparison.warnings).toEqual(["Run 3 can't be read, so last and previous passed over it."]);
    for (let id = 4; id < 500; id++) await writeFile(runPath(folder, id), "not a run\n");
    expect((await compareRuns(folder)).warnings).toEqual([
      "497 runs can't be read, so last and previous passed over them.",
    ]);
  });

  it("reads a run typed by the user", () => {
    expect([parseRunRef("3"), parseRunRef("last"), parseRunRef("previous")]).toEqual([3, "last", "previous"]);
    expect(() => parseRunRef("newest")).toThrow("Name a run by its number, or last or previous, not newest.");
    expect(() => parseRunRef("0")).toThrow("Name a run by its number");
  });
});

describe("comparison text", () => {
  it("shows changes, new and gone lines, and counts unchanged ones unless asked for all", async () => {
    const folder = await savedRuns(
      ["[TASK-123] subtotal: 0.0", "[TASK-123] items: 2", "[TASK-123] retrying"],
      ["[TASK-123] subtotal: 42.0", "[TASK-123] items: 2", "[TASK-123] paid"],
    );
    const comparison = await compareRuns(folder);
    const summary = "1 line changed · 1 new · 1 gone · 1 unchanged";
    expect(comparisonText(comparison).split("\n")).toEqual([
      "Run 1 → run 2 · TASK-123",
      summary,
      NO_SCREENSHOTS,
      "",
      "Changed:",
      "  subtotal: 0.0 → 42.0",
      "",
      "Only in run 1:",
      "  retrying",
      "",
      "Only in run 2:",
      "  paid",
      "",
      "1 unchanged; --all lists them.",
    ]);
    expect(comparisonText(comparison, { showAll: true })).toContain("Unchanged:\n  items: 2");
    expect(comparisonMarkdown(comparison).split("\n")).toEqual([
      `**Run 1 → run 2 · TASK-123** · ${summary}`,
      `> ${NO_SCREENSHOTS}`,
      "",
      "| Line | Before | After |",
      "| --- | --- | --- |",
      "| `subtotal:` | `0.0` | `42.0` |",
      "| `paid` | — | `paid` |",
      "| `retrying` | `retrying` | — |",
    ]);
    expect(comparisonMarkdown(comparison, { showAll: true })).toContain("| `items:` | `2` | `2` |");
  });

  it("says which runs crashed, above the lines", async () => {
    const folder = await tempFolder();
    const reason = "The app crashed, but no crash report was found.";
    const crashed = { kind: "crashed", signal: "SIGSEGV", report: { kind: "not-found", reason } } as const;
    const ended = (outcome: RunOutcome) => async () => ({ outcome });
    await saveRun(folder, tag, logLines(["[TASK-123] total: 0"]), [], ended(crashed));
    await saveRun(folder, tag, logLines(["[TASK-123] total: 42"]), [], ended({ kind: "exited" }));
    await saveRun(folder, tag, logLines(["[TASK-123] total: 42"]));
    await saveRun(folder, tag, [], [], ended(crashed));
    await saveRun(folder, tag, [], [], ended({ kind: "stopped" }));
    await saveRun(folder, tag, [], [], ended({ kind: "unknown", reason: "The log can't be read." }));
    const unchecked = "The crash check was stopped before it finished.";
    await saveRun(folder, tag, [], [], ended({ kind: "unknown", reason: unchecked }));
    await saveRun(folder, tag, [], [], ended({ kind: "unclear", reason: "The log doesn't say." }));
    const line = "Crashed in run 1 · didn't crash in run 2";
    expect(comparisonText(await compareRuns(folder, { runA: 1, runB: 2 })).split("\n")[2]).toBe(line);
    expect(comparisonMarkdown(await compareRuns(folder, { runA: 1, runB: 2 })).split("\n")[1]).toBe(line);
    expect(comparisonText(await compareRuns(folder, { runA: 1, runB: 3 }))).toContain(
      "Crashed in run 1 · no crash recorded in run 3",
    );
    // A crash is worth comparing even when neither run has lines.
    expect(comparisonText(await compareRuns(folder, { runA: 4, runB: 5 }))).toContain(
      "Crashed in run 4 · didn't crash in run 5",
    );
    expect(comparisonText(await compareRuns(folder, { runA: 4, runB: 6 }))).toContain(
      "Crashed in run 4 · crash not checked in run 6\nRun 6: The log can't be read.\n",
    );
    expect(comparisonText(await compareRuns(folder, { runA: 4, runB: 7 }))).toContain(
      `Crashed in run 4 · crash not checked in run 7\nRun 7: ${unchecked}\n`,
    );
    expect(comparisonText(await compareRuns(folder, { runA: 4, runB: 8 }))).toContain(
      "Crashed in run 4 · couldn't tell whether run 8 crashed\nRun 8: The log doesn't say.\n",
    );
  });

  it("puts values in code spans, so pipes, backticks and @mentions can't break or ping anything", async () => {
    const folder = await savedRuns(["[TASK-123] who: @someone"], ["[TASK-123] who: a | `b` ``c``"]);
    const [, , , , , changed] = comparisonMarkdown(await compareRuns(folder)).split("\n");
    expect(changed).toBe("| `who:` | `@someone` | ``` a \\| `b` ``c`` ``` |");
  });

  it("shortens a long value, and skips a row too long to fit rather than dropping the rest", async () => {
    const huge = "x".repeat(300);
    const folder = await savedRuns(
      ["[TASK-123] long: 1", "[TASK-123] short: 1"],
      [`[TASK-123] long: ${huge}`, "[TASK-123] short: 2"],
    );
    const markdown = comparisonMarkdown(await compareRuns(folder));
    expect(markdown).toContain(`| \`long:\` | \`1\` | \`${"x".repeat(200)}…\` |`);
    expect(markdown).toContain("| `short:` | `1` | `2` |");
  });

  it("quotes warnings as code, so a note from a run file can't ping anyone", async () => {
    const folder = await tempFolder();
    await saveRun(folder, tag, logLines(["[TASK-123] a: 1"]), ["ask @someone `now`"]);
    await saveRun(folder, tag, logLines(["[TASK-123] a: 2"]));
    expect(comparisonMarkdown(await compareRuns(folder))).toContain("\n> `` Run 1: ask @someone `now` ``\n");
  });

  it("keeps warnings within the size limit, so a huge note can't hide the table", async () => {
    const folder = await tempFolder();
    const notes = ["n".repeat(21_000), ...Array.from({ length: 500 }, (_, index) => `note ${index}`)];
    await saveRun(folder, tag, logLines(["[TASK-123] a: 1"]), notes);
    await saveRun(folder, tag, logLines(["[TASK-123] a: 2"]));
    const markdown = comparisonMarkdown(await compareRuns(folder, { runA: 1, runB: 2 }));
    expect(markdown.length).toBeLessThan(6_000);
    expect(markdown).toMatch(/\n> \d+ more warnings not shown\.\n/);
    expect(markdown).toContain("| `a:` | `1` | `2` |");
  });

  it("escapes markdown and @mentions in the heading", () => {
    expect(escapeMarkdown("a | b `c` *d* <img> [e](f) @g \\ h\ni")).toBe(
      "a \\| b \\`c\\` \\*d\\* \\<img\\> \\[e\\](f) \\@g \\\\ h i",
    );
  });
});
