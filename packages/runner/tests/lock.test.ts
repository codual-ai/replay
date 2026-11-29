import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUSY_MESSAGE, lockSimulator, removeStaleLock } from "../src/lock.js";

const NO_SUCH_PROCESS = "2147483646";
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

async function tempFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), "replay-lock-"));
  folders.push(folder);
  return folder;
}

describe("the simulator lock", () => {
  it("refuses a second run while the first holds it, and lets the next one in after", async () => {
    const folder = await tempFolder();
    const release = await lockSimulator(folder);
    await expect(lockSimulator(folder)).rejects.toThrow(BUSY_MESSAGE);
    await release();
    await (await lockSimulator(folder))();
  });

  it("takes over a lock left by a run that died", async () => {
    const folder = await tempFolder();
    await writeFile(path.join(folder, "run.lock"), NO_SUCH_PROCESS);
    await lockSimulator(folder);
    expect(await readFile(path.join(folder, "run.lock"), "utf8")).toBe(String(process.pid));
  });

  it("leaves alone a lock a live run took after the old one was found stale", async () => {
    const lock = path.join(await tempFolder(), "run.lock");
    await writeFile(lock, String(process.pid));
    await removeStaleLock(lock, NO_SUCH_PROCESS);
    expect(await readFile(lock, "utf8")).toBe(String(process.pid));
  });

  it("waits while another run reclaims, and clears a reclaim lock left by a run that died", async () => {
    const folder = await tempFolder();
    await writeFile(path.join(folder, "run.lock"), NO_SUCH_PROCESS);
    await writeFile(path.join(folder, "run.lock.reclaim"), NO_SUCH_PROCESS);
    await expect(lockSimulator(folder)).rejects.toThrow(BUSY_MESSAGE);
    const longAgo = new Date(Date.now() - 60_000);
    await utimes(path.join(folder, "run.lock.reclaim"), longAgo, longAgo);
    await expect(lockSimulator(folder)).rejects.toThrow(BUSY_MESSAGE);
    await lockSimulator(folder);
    expect(await readFile(path.join(folder, "run.lock"), "utf8")).toBe(String(process.pid));
  });
});
