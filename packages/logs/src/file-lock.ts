import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { hasCode } from "./has-code.js";

const PID = /^\d+$/;
const RECLAIM_SUFFIX = ".reclaim";

/**
 * Takes the lock file unless someone holds it, reclaiming one only when its recorded process is gone. An owner that
 * reads empty is being written or let go, so the lock is left alone for the caller to retry. Returns the release.
 */
export async function tryLock(lock: string): Promise<(() => Promise<void>) | undefined> {
  await mkdir(path.dirname(lock), { recursive: true });
  const release = () => rm(lock, { force: true });
  const isClaimed = await claim(lock);
  if (isClaimed) return release;
  const owner = await readOwner(lock);
  if (!isLockStale(owner)) return undefined;
  await removeStaleLock(lock, owner);
  const isReclaimed = await claim(lock);
  return isReclaimed ? release : undefined;
}

/** Takes the lock if no one holds it. It appears with this process's id already in it, so no one reads it empty. */
async function claim(lock: string): Promise<boolean> {
  const draft = `${lock}.${randomUUID()}`;
  await writeFile(draft, String(process.pid));
  try {
    await link(draft, lock);
    return true;
  } catch (error) {
    if (hasCode(error, "EEXIST")) return false;
    throw error;
  } finally {
    await rm(draft, { force: true });
  }
}

/**
 * Removes the dead owner's lock while holding a second lock for reclaiming, so only one run reclaims at a time. A
 * lock can only be replaced once removed, so if it still names the dead owner under that second lock, it is safe to
 * remove; a live run's lock is never touched. The second lock is itself reclaimed the same way if its holder died.
 */
export async function removeStaleLock(lock: string, deadOwner: string): Promise<void> {
  const releaseReclaim = await tryLock(`${lock}${RECLAIM_SUFFIX}`);
  if (releaseReclaim === undefined) return;
  try {
    if ((await readOwner(lock)) === deadOwner) await rm(lock, { force: true });
  } finally {
    await releaseReclaim();
  }
}

/** Who holds the lock; empty if it was let go while we looked. */
async function readOwner(lock: string): Promise<string> {
  try {
    return (await readFile(lock, "utf8")).trim();
  } catch (error) {
    if (hasCode(error, "ENOENT")) return "";
    throw error;
  }
}

function isLockStale(owner: string): boolean {
  return PID.test(owner) && !isRunning(Number(owner));
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasCode(error, "EPERM");
  }
}
