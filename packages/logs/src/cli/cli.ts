#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { compare } from "./compare.js";
import { describeFailure } from "./describe-failure.js";
import { events } from "./events.js";
import { logs } from "./logs.js";
import { mcp } from "./mcp.js";
import { network } from "./network.js";
import { asksForHelp, reply } from "./reply.js";
import { run } from "./run.js";

const packageSchema = z.object({ version: z.string() });

const COMMANDS: ReadonlyMap<string, (args: readonly string[]) => Promise<void>> = new Map([
  ["logs", logs],
  ["run", run],
  ["compare", compare],
  ["network", network],
  ["events", events],
  ["mcp", mcp],
]);

const [command = "", ...rest] = process.argv.slice(2);
const runCommand = COMMANDS.get(command);
if (runCommand !== undefined && !asksForHelp(rest)) {
  await runCommand(rest).catch((error: unknown) => {
    process.stderr.write(`${describeFailure(error)}\n`);
    process.exitCode = 1;
  });
} else {
  const packageText = await readFile(new URL("../../package.json", import.meta.url), "utf8");
  const result = reply(process.argv.slice(2), packageSchema.parse(JSON.parse(packageText)).version);
  if (result.ok) {
    process.stdout.write(`${result.text}\n`);
  } else {
    process.stderr.write(`${result.error}\n`);
    process.exitCode = 1;
  }
}
