import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { tryLock } from "@codual/replay-runner";
import { replayFolderInside } from "./project-file.js";

const LOCK_NAME = "probes.lock";
const WAIT_MS = 10_000;
const RETRY_MS = 20;

/** Runs `work` while holding the project's probe lock, so two Replay processes never edit probes at once. */
export async function withProbeLock<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const lock = path.join(await replayFolderInside(folder), LOCK_NAME);
  const deadline = Date.now() + WAIT_MS;
  let release = await tryLock(lock);
  while (release === undefined) {
    if (Date.now() > deadline)
      throw new Error("Another Replay process is editing probes. Try again when it's done.");
    await delay(RETRY_MS);
    release = await tryLock(lock);
  }
  try {
    return await work();
  } finally {
    await release();
  }
}
