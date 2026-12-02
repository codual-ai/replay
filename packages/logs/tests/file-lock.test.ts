import { readFile, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { removeStaleLock, tryLock } from "../src/file-lock.js";
import { tempFolder } from "./helpers/fake-tools.js";

const NO_SUCH_PROCESS = "2147483646";

describe("a lock file", () => {
  it("refuses a second holder while the first holds it, and lets the next one in after", async () => {
    const lock = path.join(await tempFolder(), "debug-logs.lock");
    const release = await tryLock(lock);
    expect(await tryLock(lock)).toBeUndefined();
    await release?.();
    expect(await tryLock(lock)).toBeDefined();
  });

  it("takes over a lock left by a process that died", async () => {
    const lock = path.join(await tempFolder(), "debug-logs.lock");
    await writeFile(lock, NO_SUCH_PROCESS);
    expect(await tryLock(lock)).toBeDefined();
    expect(await readFile(lock, "utf8")).toBe(String(process.pid));
  });

  it("never removes a lock whose owner is still being written, so two claimers never both hold it", async () => {
    const lock = path.join(await tempFolder(), "debug-logs.lock");
    await writeFile(lock, "");
    expect(await tryLock(lock)).toBeUndefined();
    await writeFile(lock, NO_SUCH_PROCESS);
    expect(await tryLock(lock)).toBeDefined();
  });

  it("leaves alone a lock a live process took after the old one was found stale", async () => {
    const lock = path.join(await tempFolder(), "debug-logs.lock");
    await writeFile(lock, String(process.pid));
    await removeStaleLock(lock, NO_SUCH_PROCESS);
    expect(await readFile(lock, "utf8")).toBe(String(process.pid));
  });

  it("waits however long a live process reclaims, and takes over a reclaim lock left by one that died", async () => {
    const lock = path.join(await tempFolder(), "debug-logs.lock");
    await writeFile(lock, NO_SUCH_PROCESS);
    await writeFile(`${lock}.reclaim`, String(process.pid));
    const longAgo = new Date(Date.now() - 60_000);
    await utimes(`${lock}.reclaim`, longAgo, longAgo);
    expect(await tryLock(lock)).toBeUndefined();
    expect(await readFile(`${lock}.reclaim`, "utf8")).toBe(String(process.pid));
    await writeFile(`${lock}.reclaim`, NO_SUCH_PROCESS);
    expect(await tryLock(lock)).toBeDefined();
    expect(await readFile(lock, "utf8")).toBe(String(process.pid));
  });
});
