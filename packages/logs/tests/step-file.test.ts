import { execFile } from "node:child_process";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { parseStepName, readSteps, saveSteps, unsavableReason } from "../src/steps/step-file.js";
import { tempFolder } from "./helpers/fake-tools.js";

const name = parseStepName("deck");
const fixture = new URL("./fixtures/deck-steps.json", import.meta.url);

async function withSteps(content: unknown): Promise<string> {
  const folder = await tempFolder();
  await mkdir(path.join(folder, ".replay", "steps"), { recursive: true });
  await writeFile(path.join(folder, ".replay", "steps", "deck.json"), JSON.stringify(content));
  return folder;
}

const tap = { action: "tap", target: { role: "button", label: "Start playing" } };

describe("a steps file", () => {
  it("reads steps recorded on a real app", async () => {
    const folder = await withSteps(JSON.parse(await readFile(fixture, "utf8")));
    const steps = await readSteps(folder, name);
    expect(steps.map((step) => step.action)).toEqual(["tap", "tap", "tap", "tap", "tap"]);
    expect(steps[4]).toEqual({ action: "tap", target: { role: "text", label: "Deck", id: "pile-stock" } });
  });

  it("refuses positions, unknown fields, a target with no name and another version, saying where", async () => {
    const cases: [unknown, string][] = [
      [{ version: 1, steps: [{ action: "tap", x: 10, y: 20 }] }, "steps.0.target"],
      [{ version: 1, steps: [{ action: "password", text: "hunter2" }] }, "steps.0"],
      [{ version: 1, steps: [{ ...tap, target: { ...tap.target, x: 10 } }] }, "steps.0.target"],
      [
        { version: 1, steps: [{ action: "tap", target: { role: "button" } }] },
        "A target needs a label or an id",
      ],
      [{ version: 2, steps: [tap] }, "version"],
      [{ version: 1, steps: [] }, "steps"],
      [{ version: 1, steps: Array.from({ length: 201 }, () => tap) }, "steps"],
    ];
    for (const [content, message] of cases) {
      await expect(readSteps(await withSteps(content), name)).rejects.toThrow(message);
    }
  });

  it("refuses a step it couldn't save: a target with no name, or text too long", () => {
    expect(unsavableReason({ action: "tap", target: { role: "button" } })).toBe(
      "A target needs a label or an id.",
    );
    expect(unsavableReason({ action: "type", text: "x".repeat(501) })).toBeDefined();
    expect(unsavableReason({ action: "tap", target: { role: "button", id: "deck" } })).toBeUndefined();
  });

  it("refuses a file far too big to be steps without reading it", async () => {
    const folder = await withSteps({ version: 1, steps: [tap], padding: "x".repeat(1_000_001) });
    await expect(readSteps(folder, name)).rejects.toThrow(
      ".replay/steps/deck.json is over 1 MB, so it isn't steps.",
    );
  });

  it("refuses a steps file that isn't a regular file, such as a pipe, rather than wait on it", async () => {
    const folder = await tempFolder();
    const steps = path.join(folder, ".replay", "steps");
    await mkdir(steps, { recursive: true });
    await promisify(execFile)("mkfifo", [path.join(steps, "deck.json")]);
    await expect(readSteps(folder, name)).rejects.toThrow("The steps file deck.json isn't a regular file.");
  });

  it("says plainly when there are no such steps", async () => {
    await expect(readSteps(await tempFolder(), name)).rejects.toThrow(
      "There are no steps called deck; record them first.",
    );
  });

  it("takes only names that are safe as a file name", () => {
    for (const bad of ["../deck", "deck.json", "a b", "", ".hidden", "x".repeat(65)])
      expect(() => parseStepName(bad)).toThrow("A steps name is 1 to 64 letters");
  });

  it("saves readable JSON that reads back, replacing steps of the same name", async () => {
    const folder = await tempFolder();
    await saveSteps(folder, name, [{ action: "type", text: "first" }]);
    const file = await saveSteps(folder, name, [
      { action: "tap", target: { role: "button", label: "Deck" } },
    ]);
    expect(file).toBe(".replay/steps/deck.json");
    expect(await readSteps(folder, name)).toEqual([
      { action: "tap", target: { role: "button", label: "Deck" } },
    ]);
    expect(await readFile(path.join(folder, file), "utf8")).toContain('\n  "steps": [\n');
  });

  it("never saves through a .replay, or a .replay/steps, that links out of the project", async () => {
    const folder = await tempFolder();
    await symlink(await tempFolder(), path.join(folder, ".replay"));
    await expect(saveSteps(folder, name, [{ action: "type", text: "x" }])).rejects.toThrow(
      ".replay is a link out of the project.",
    );
    const other = await tempFolder();
    const outside = await tempFolder();
    await mkdir(path.join(other, ".replay"));
    await symlink(outside, path.join(other, ".replay", "steps"));
    await expect(saveSteps(other, name, [{ action: "type", text: "x" }])).rejects.toThrow(
      ".replay/steps is a link out of the project.",
    );
    await expect(readFile(path.join(outside, "deck.json"))).rejects.toThrow("ENOENT");
  });
});
