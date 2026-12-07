import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareRuns } from "../src/compare/compare-runs.js";
import { comparisonMarkdown, comparisonText } from "../src/compare/compare-text.js";
import type { NetworkEntry } from "../src/network/network-entry.js";
import { saveNetwork } from "../src/network/network-file.js";
import { saveRun } from "../src/runs.js";
import { parseTag } from "../src/tag.js";
import { tempFolder } from "./helpers/fake-tools.js";

const tag = parseTag("TASK-1");
const SETTINGS = {
  analytics: { requests: [{ urlContains: "intake.example.org/v1/events", body: "event", name: "action" }] },
};

const sent = (action: string): NetworkEntry => {
  const text = JSON.stringify({ action, source: "search_tab" });
  return {
    startedAt: 1_796_473_442_076,
    durationMs: 40,
    method: "POST",
    url: "https://intake.example.org/v1/events",
    request: { headers: {}, body: { kind: "text", text, bytes: text.length, truncated: false } },
    outcome: { kind: "response", status: 201, headers: {} },
  };
};

const BEFORE = ["search_start", "search_cancel", "search_cancel", "search_retry", "search_results"].map(sent);
const AFTER = ["search_start", "search_cancel", "search_results", "search_error"].map(sent);

/** Two runs with one tagged line each and these requests, and `replay.json` holding `settings` when given. */
async function savedRuns(settings: unknown, ...runs: NetworkEntry[][]): Promise<string> {
  const folder = await tempFolder();
  if (settings !== undefined) await writeFile(path.join(folder, "replay.json"), JSON.stringify(settings));
  for (const entries of runs) {
    const { id } = await saveRun(folder, tag, [{ time: 1, source: "print", text: "[TASK-1] items: 2" }]);
    await saveNetwork(folder, id, entries, { secrets: [], hideFields: [] });
  }
  return folder;
}

const eventsPart = (text: string) => text.slice(text.indexOf("\nEvents:"));

describe("events in a comparison", () => {
  it("shows counts that changed, names only in one run, and the unchanged ones with --all", async () => {
    const comparison = await compareRuns(await savedRuns(SETTINGS, BEFORE, AFTER));
    expect(eventsPart(comparisonText(comparison)).split("\n")).toEqual([
      "",
      "Events: 1 changed · 1 new · 1 gone · 2 unchanged",
      "",
      "Events changed:",
      "  search_cancel ×2 → ×1",
      "",
      "Events only in run 1:",
      "  search_retry ×1",
      "",
      "Events only in run 2:",
      "  search_error ×1",
      "",
      "2 events unchanged; --all lists them.",
    ]);
    expect(comparisonText(comparison, { showAll: true })).toContain(
      "Events unchanged:\n  search_start ×1\n  search_results ×1",
    );
  });

  it("adds an events table to the markdown", async () => {
    const comparison = await compareRuns(await savedRuns(SETTINGS, BEFORE, AFTER));
    const markdown = comparisonMarkdown(comparison).split("\n");
    expect(markdown.slice(markdown.indexOf("**Events** · 1 changed · 1 new · 1 gone · 2 unchanged"))).toEqual(
      [
        "**Events** · 1 changed · 1 new · 1 gone · 2 unchanged",
        "",
        "| Event | Before | After |",
        "| --- | --- | --- |",
        "| `search_cancel` | `×2` | `×1` |",
        "| `search_error` | — | `×1` |",
        "| `search_retry` | `×1` | — |",
      ],
    );
    expect(comparisonMarkdown(comparison, { showAll: true })).toContain("| `search_start` | `×1` | `×1` |");
    const same = await compareRuns(await savedRuns(SETTINGS, AFTER, AFTER));
    expect(comparisonMarkdown(same).split("\n").slice(-3)).toEqual([
      "**Events** · 0 changed · 0 new · 0 gone · 4 unchanged",
      "",
      "No event count changed.",
    ]);
  });

  it("shows each run's notes briefly", async () => {
    const off = "Network log off for this project.";
    const folder = await tempFolder();
    await writeFile(path.join(folder, "replay.json"), JSON.stringify(SETTINGS));
    await saveRun(folder, tag, [{ time: 1, source: "print", text: "[TASK-1] items: 2" }], [off]);
    const { id } = await saveRun(folder, tag, [{ time: 1, source: "print", text: "[TASK-1] items: 2" }]);
    await saveNetwork(folder, id, AFTER, { secrets: [], hideFields: [] });
    const text = comparisonText(await compareRuns(folder));
    expect(eventsPart(text).split("\n").slice(0, 3)).toEqual([
      "",
      "Events: 0 changed · 4 new · 0 gone · 0 unchanged",
      `  Run 1: ${off}`,
    ]);
  });

  it("shows an event's name on one line, without control characters", async () => {
    const comparison = await compareRuns(await savedRuns(SETTINGS, [], [sent("a\u001b[2Jb\nc")]));
    expect(comparisonText(comparison)).toContain("Events only in run 2:\n  a[2Jb\\nc ×1");
  });

  it("is exactly as before without an analytics section, and warns when replay.json can't be read", async () => {
    const plain = await compareRuns(await savedRuns(undefined, BEFORE, AFTER));
    const noSection = await compareRuns(await savedRuns({ hideFields: ["cust_ref"] }, BEFORE, AFTER));
    expect(noSection.events).toBeUndefined();
    expect(comparisonText(noSection)).toBe(comparisonText(plain));
    expect(comparisonMarkdown(noSection)).toBe(comparisonMarkdown(plain));
    expect(comparisonText(plain)).not.toContain("Events");
    const unrelated = await compareRuns(await savedRuns({ network: "off" }, BEFORE, AFTER));
    expect(comparisonText(unrelated)).toBe(comparisonText(plain));
    expect(unrelated.warnings).toEqual(plain.warnings);
    const bad = await compareRuns(await savedRuns({ analytics: { requests: [] } }, BEFORE, AFTER));
    expect(bad.events).toBeUndefined();
    expect(bad.warnings.at(-1)).toMatch(/^Events not compared: replay\.json isn't valid:/);
  });
});
