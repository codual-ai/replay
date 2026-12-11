import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const packageFolder = path.join(import.meta.dirname, "..", "..");
const packageSchema = z.object({ bin: z.object({ replay: z.string() }), files: z.array(z.string()) });

describe("the published replay command", () => {
  it("is the built cli.js, shipped in the package and started by node", async () => {
    const manifest = packageSchema.parse(
      JSON.parse(await readFile(path.join(packageFolder, "package.json"), "utf8")),
    );
    expect(manifest.bin.replay).toBe("dist/cli/cli.js");
    expect(manifest.files).toContain("dist");
    const source = await readFile(path.join(packageFolder, "src", "cli", "cli.ts"), "utf8");
    expect(source.startsWith("#!/usr/bin/env node\n")).toBe(true);
  });
});
