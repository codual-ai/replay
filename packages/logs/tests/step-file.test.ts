import { mkdir, readFile, symlink } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseStepName, saveSteps, unsavableReason } from "../src/steps/step-file.js";
import { tempFolder } from "./helpers/fake-tools.js";

const name = parseStepName("deck");

describe("a steps file", () => {
  it("refuses a step it couldn't save: a target with no name, or text too long", () => {
    expect(unsavableReason({ action: "tap", target: { role: "button" } })).toBe(
      "A target needs a label or an id.",
    );
    expect(unsavableReason({ action: "type", text: "x".repeat(501) })).toBeDefined();
    expect(unsavableReason({ action: "tap", target: { role: "button", id: "deck" } })).toBeUndefined();
  });

  it("takes only names that are safe as a file name", () => {
    for (const bad of ["../deck", "deck.json", "a b", "", ".hidden", "x".repeat(65)])
      expect(() => parseStepName(bad)).toThrow("A steps name is 1 to 64 letters");
  });

  it("saves readable JSON, replacing steps of the same name", async () => {
    const folder = await tempFolder();
    await saveSteps(folder, name, [{ action: "type", text: "first" }]);
    const file = await saveSteps(folder, name, [
      { action: "tap", target: { role: "button", label: "Deck" } },
    ]);
    expect(file).toBe(".replay/steps/deck.json");
    const content = await readFile(path.join(folder, file), "utf8");
    expect(JSON.parse(content)).toEqual({
      version: 1,
      steps: [{ action: "tap", target: { role: "button", label: "Deck" } }],
    });
    expect(content).toContain('\n  "steps": [\n');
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
