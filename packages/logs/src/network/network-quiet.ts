import type { NetworkActivity } from "./network-capture.js";

/**
 * Whether the app's requests have been quiet for `quietMs` at `now`: none under way, and none started or finished
 * since. With nothing seen there is nothing to wait for.
 */
export function isNetworkQuiet(activity: NetworkActivity, now: number, quietMs: number): boolean {
  if (activity.kind === "unseen") return true;
  return activity.inFlight === 0 && now - activity.changedAt >= quietMs;
}
