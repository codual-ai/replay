import { execFile } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { timeoutSignal } from "../src/timeout-signal.js";

const SOURCE = pathToFileURL(path.join(import.meta.dirname, "..", "src", "timeout-signal.ts")).href;
// Only AbortSignal.any holds the timeout, as when a capture ends after `seconds`; collecting garbage first used to
// lose it, and the capture never ended.
const COLLECTED = `
import { timeoutSignal } from ${JSON.stringify(SOURCE)};
const signal = AbortSignal.any([timeoutSignal(300)]);
signal.addEventListener("abort", () => console.log("aborted"));
setTimeout(() => globalThis.gc(), 50);
setTimeout(() => {}, 1_000);
`;

describe("timeout signals", () => {
  it("aborts with a timeout error once the time is up", async () => {
    const signal = timeoutSignal(20);
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    expect(signal.reason).toMatchObject({ name: "TimeoutError" });
  });

  it("still aborts when only AbortSignal.any holds it and garbage is collected", async () => {
    const flags = ["--expose-gc", "--experimental-strip-types", "--no-warnings", "--input-type=module"];
    const { stdout } = await promisify(execFile)(process.execPath, [...flags, "-e", COLLECTED]);
    expect(stdout).toBe("aborted\n");
  });
});
