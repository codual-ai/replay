import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const FIXTURES = path.join(import.meta.dirname, "..", "fixtures", "crash");
const objectSchema = z.record(z.string(), z.unknown());

/** The fixture crash's process and time, as `CrashRequest` names them, with the run around it. */
export const FIXTURE_CRASH = {
  bundleId: "com.example.shop",
  pid: 4242,
  launchedAt: Date.parse("2026-11-29T19:59:50Z"),
  exitedAt: Date.parse("2026-11-29T20:00:10Z"),
};

/** Writes the fixture report into `folder` as `name`, with its body's process and crash time changed if given. */
export async function placeReport(
  folder: string,
  fixture: "shop-crash" | "shop-crash-unsymbolicated" | "other-app",
  name: string,
  changes: { pid?: number; captureTime?: string } = {},
): Promise<string> {
  const text = await readFile(path.join(FIXTURES, `${fixture}.ips`), "utf8");
  const bodyStart = text.indexOf("\n");
  const body = { ...objectSchema.parse(JSON.parse(text.slice(bodyStart + 1))), ...changes };
  const file = path.join(folder, name);
  await writeFile(file, `${text.slice(0, bodyStart)}\n${JSON.stringify(body)}\n`);
  return file;
}

/** The simulator's log, as `log show --style ndjson` prints it, from a fixture. */
export const logFixture = (fixture: "voluntary-exit") =>
  readFile(path.join(FIXTURES, `${fixture}.ndjson`), "utf8");
