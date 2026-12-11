import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { network } from "../../src/cli/network.js";

let folder = "";

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "replay-cli-test-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

const request = (method: string, url: string, status: number) => ({
  startedAt: 1_796_473_442_076,
  durationMs: 120,
  method,
  url,
  request: { headers: {} },
  outcome: { kind: "response", status, headers: {} },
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

describe("replay network", () => {
  it("prints the last run's requests one line each, filtered", async () => {
    await saveRun(1, [request("GET", "https://shop.example/old", 200)]);
    await saveRun(2, [
      request("GET", "https://shop.example/cart", 200),
      request("POST", "https://shop.example/pay", 500),
    ]);
    const output = captured();
    await network(["last", folder, "--status", "5xx", "--method", "post"]);
    expect(output.stdout.replace(TIME, "")).toBe("#2 POST 500 120 ms https://shop.example/pay\n");
  });

  it("prints the matching entries in full with --json", async () => {
    const cart = request("GET", "https://shop.example/cart", 200);
    await saveRun(1, [cart, request("GET", "https://analytics.example/e", 204)]);
    const output = captured();
    await network(["1", folder, "--url", "/cart", "--json"]);
    expect(
      output.stdout
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    ).toEqual([cart]);
  });

  it("says why there are no requests when they couldn't be recorded", async () => {
    const note = "Network log unavailable: this iOS version isn't supported yet.";
    await saveRun(1, [], [note]);
    const output = captured();
    await network(["1", folder]);
    expect(output.stdout).toBe(`${note}\n`);
  });

  it("tells on stderr, with --json, about requests that couldn't be read", async () => {
    await saveRun(1, ["not a request"]);
    const output = captured();
    await network(["1", folder, "--json"]);
    expect([output.stdout, output.stderr]).toEqual(["", "1 saved requests couldn't be read.\n"]);
  });

  it("refuses a run or a status it can't read", async () => {
    await expect(network(["first", folder])).rejects.toThrow("Name a run by its number, or last or previous");
    await expect(network([])).rejects.toThrow("Name a run");
    await saveRun(1, []);
    await expect(network(["1", folder, "--status", "teapot"])).rejects.toThrow("not teapot.");
  });
});
