import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "../../src/cli/events.js";

let folder = "";

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "replay-cli-test-"));
  await writeFile(
    path.join(folder, "replay.json"),
    JSON.stringify({
      analytics: {
        requests: [
          { urlContains: "intake.example.org/v1/events", body: "event", name: ["meta.stream", "action"] },
          {
            urlContains: "events.example.com/batch",
            body: "batch",
            list: "batch",
            name: "event",
            properties: "properties",
          },
        ],
      },
    }),
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

const post = (url: string, body: unknown) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    startedAt: 1_796_473_442_076,
    durationMs: 40,
    method: "POST",
    url,
    request: { headers: {}, body: { kind: "text", text, bytes: Buffer.byteLength(text), truncated: false } },
    outcome: { kind: "response", status: 201, headers: {} },
  };
};

const search = (action: string, more: Record<string, unknown> = {}) =>
  post("https://intake.example.org/v1/events", {
    meta: { stream: "app.search" },
    action,
    source: "search_tab",
    ...more,
  });

const BATCH = post("https://events.example.com/batch", {
  batch: [
    { event: "fold_completed", properties: { steps: 32, deck: "daily", note: "x".repeat(60) } },
    { event: "deck_opened", properties: { deck: "daily" } },
  ],
});

async function saveRun(id: number, requests: readonly unknown[], notes: readonly string[] = []) {
  const runs = path.join(folder, ".replay", "runs");
  await mkdir(path.join(runs, String(id)), { recursive: true });
  await writeFile(
    path.join(runs, `${id}.log`),
    `${JSON.stringify({ tag: "TASK-1", lineCount: 0, notes })}\n`,
  );
  const lines = requests.map((each) => `${JSON.stringify(each)}\n`).join("");
  if (lines !== "") await writeFile(path.join(runs, String(id), "network.jsonl"), lines);
}

function captured() {
  const output = { stdout: "", stderr: "" };
  vi.spyOn(process.stdout, "write").mockImplementation((text) => {
    output.stdout += String(text);
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((text) => {
    output.stderr += String(text);
    return true;
  });
  return output;
}

const TIME = /\d\d:\d\d:\d\d\.\d{3} /g;

const REQUESTS = [
  search("start"),
  post("https://wiki.example.org/w/api.php", "{}"),
  search("results", { time_to_display_results: 7, query: "Apollo\n11" }),
  BATCH,
  search("cancel"),
  search("cancel"),
];

describe("replay events", () => {
  it("groups the last run's events by name, with counts and the requests they came in", async () => {
    await saveRun(1, [search("cancel")]);
    await saveRun(2, REQUESTS);
    const output = captured();
    await events(["last", folder]);
    expect(output.stdout).toBe(
      [
        "app.search:start   ×1  #1",
        "app.search:results ×1  #3",
        "fold_completed     ×1  #4",
        "deck_opened        ×1  #4",
        "app.search:cancel  ×2  #5 #6",
        "",
      ].join("\n"),
    );
  });

  it("lists each event in time order with its properties shortened, filtered by name", async () => {
    await saveRun(1, REQUESTS);
    const output = captured();
    await events(["1", folder, "--list", "--name", "o"]);
    expect(output.stdout.replace(TIME, "")).toBe(
      [`#4 fold_completed steps=32 deck=daily note=${"x".repeat(39)}…`, "#4 deck_opened deck=daily", ""].join(
        "\n",
      ),
    );
    const results = captured();
    await events(["1", folder, "--list", "--name", "results"]);
    expect(results.stdout.replace(TIME, "")).toBe(
      "#3 app.search:results source=search_tab time_to_display_results=7 query=Apollo\\n11\n",
    );
    const grouped = captured();
    await events(["1", folder, "--name", "nothing"]);
    expect(grouped.stdout).toBe("No event in run 1 matches.\n");
  });

  it("prints the matching events in full with --json, and notes on stderr", async () => {
    await saveRun(1, [...REQUESTS, post("https://intake.example.org/v1/events", "not json")]);
    const output = captured();
    await events(["1", folder, "--json", "--name", "cancel"]);
    expect(
      output.stdout
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    ).toEqual(
      [5, 6].map((request) => ({
        name: "app.search:cancel",
        properties: { source: "search_tab" },
        sentAt: 1_796_473_442_076,
        from: { kind: "request", request },
      })),
    );
    expect(output.stderr).toBe("Request 7's events couldn't be read: its body isn't JSON.\n");
  });

  it("says plainly why there are no events", async () => {
    const off = "Network log off for this project.";
    await saveRun(1, [], [off]);
    await saveRun(2, []);
    await saveRun(3, [post("https://wiki.example.org/w/api.php", "{}")]);
    const output = captured();
    await events(["1", folder]);
    await events(["2", folder]);
    await events(["3", folder]);
    expect(output.stdout).toBe(`${off}\nRun 2 made no requests.\nRun 3 sent no analytics events.\n`);
    await writeFile(path.join(folder, "replay.json"), "{}");
    await expect(events(["1", folder])).rejects.toThrow("replay.json has no analytics section");
  });

  it("passes a check when the run made no requests, and is unsure when its requests couldn't be recorded", async () => {
    const unavailable = "Network log unavailable: this iOS version isn't supported yet.";
    await saveRun(1, []);
    await saveRun(2, [], [unavailable]);
    const checks = path.join(folder, "checks.json");
    await writeFile(checks, JSON.stringify({ checks: [{ event: "app.search:cancel", count: "never" }] }));
    const none = captured();
    await events(["1", folder, "--expect", checks]);
    expect(none.stdout).toBe(
      "Run 1 made no requests.\npass  app.search:cancel fired 0 times.\n1 of 1 check passed.\n",
    );
    expect(process.exitCode).toBeUndefined();
    await writeFile(
      checks,
      JSON.stringify({ checks: [{ event: "app.search:cancel", count: { exactly: 1 } }] }),
    );
    const unrecorded = captured();
    await events(["2", folder, "--expect", checks]);
    expect(unrecorded.stdout).toBe(
      [
        unavailable,
        "UNSURE  app.search:cancel fired 0 times, expected exactly 1. Some events may be missing (see the notes above), so this can't be confirmed.",
        "0 of 1 check passed; 1 unsure.",
        "",
      ].join("\n"),
    );
    expect(process.exitCode).toBe(1);
    process.exitCode = undefined;
  });

  it("checks the events against a file with --expect, failing when any check fails", async () => {
    await saveRun(1, REQUESTS);
    const checks = path.join(folder, "checks.json");
    const write = (list: unknown[]) => writeFile(checks, JSON.stringify({ checks: list }));
    await write([{ event: "app.search:start", count: { exactly: 1 }, properties: { source: "search_tab" } }]);
    const passing = captured();
    await events(["1", folder, "--expect", checks]);
    expect(passing.stdout).toBe(
      'pass  app.search:start fired 1 time with source="search_tab" (request #1).\n1 of 1 check passed.\n',
    );
    expect(process.exitCode).toBeUndefined();
    await write([
      { event: "app.search:cancel", count: { exactly: 1 } },
      { event: "fold_completed", count: { exactly: 1 }, properties: { steps: 32 } },
    ]);
    const failing = captured();
    await events(["1", folder, "--expect", checks]);
    expect(failing.stdout).toBe(
      [
        "FAIL  app.search:cancel fired 2 times, expected exactly 1 (requests #5, #6).",
        "pass  fold_completed fired 1 time with steps=32 (request #4).",
        "1 of 2 checks passed.",
        "",
      ].join("\n"),
    );
    expect(process.exitCode).toBe(1);
    process.exitCode = undefined;
  });

  it("refuses a checks file it can't use, and --expect with view options", async () => {
    await saveRun(1, REQUESTS);
    await expect(events(["1", folder, "--expect", path.join(folder, "none.json")])).rejects.toThrow(
      "There's no checks file at",
    );
    const checks = path.join(folder, "checks.json");
    await writeFile(checks, '{"checks":[]}');
    await expect(events(["1", folder, "--expect", checks])).rejects.toThrow("checks.json isn't valid:");
    await expect(events(["1", folder, "--expect", checks, "--list"])).rejects.toThrow(
      "--expect checks every event, so it goes without --list, --json and --name.",
    );
  });

  it("refuses a run it can't read, and --list with --json", async () => {
    await expect(events([])).rejects.toThrow("Name a run");
    await expect(events(["first", folder])).rejects.toThrow("Name a run by its number, or last or previous");
    await expect(events(["1", folder, "--list", "--json"])).rejects.toThrow("Pick one of --list and --json.");
  });
});
