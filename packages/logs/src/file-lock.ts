import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { hasCode } from "./has-code.js";

const PID = /^\d+$/;
const RECLAIM_SUFFIX = ".reclaim";
const ABANDONED_RECLAIM_MS = 10_000;

/** Takes the lock file unless a live process holds it, reclaiming one a dead process left. Returns the release. */
export async function tryLock(lock: string): Promise<(() => Promise<void>) | undefined> {
  await mkdir(path.dirname(lock), { recursive: true });
  const release = () => rm(lock, { force: true });
  const isClaimed = await claim(lock);
  if (isClaimed) return release;
  const owner = await readOwner(lock);
  if (PID.test(owner) && isRunning(Number(owner))) return undefined;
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
 * remove; a live run's lock is never touched.
 */
export async function removeStaleLock(lock: string, deadOwner: string): Promise<void> {
  const reclaiming = `${lock}${RECLAIM_SUFFIX}`;
  const isReclaiming = await claim(reclaiming);
  if (!isReclaiming) {
    await removeIfAbandoned(reclaiming);
    return;
  }
  try {
    if ((await readOwner(lock)) === deadOwner) await rm(lock, { force: true });
  } finally {
    await rm(reclaiming, { force: true });
  }
}

/** Reclaiming takes milliseconds; a reclaim lock older than this was left by a run that died mid-way. */
async function removeIfAbandoned(reclaiming: string): Promise<void> {
  const found = await stat(reclaiming).catch(() => undefined);
  if (found !== undefined && Date.now() - found.mtimeMs > ABANDONED_RECLAIM_MS)
    await rm(reclaiming, { force: true });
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

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasCode(error, "EPERM");
  }
}
