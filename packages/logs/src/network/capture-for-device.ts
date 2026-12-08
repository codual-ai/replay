import type { ProjectSettings } from "../settings/project-settings.js";
import { startSimulatorNetworkCapture } from "./ios/simulator-network-capture.js";
import { NETWORK_NOTE, type StartNetworkCapture } from "./network-capture.js";

const CAPTURES = {
  "ios-simulator": startSimulatorNetworkCapture,
} satisfies Record<string, StartNetworkCapture>;

/** The kinds of device Replay records requests on. */
type NetworkDevice = keyof typeof CAPTURES;

/** A capture that records nothing, and says why in the run's notes. */
const turnedOff =
  (reason: string): StartNetworkCapture =>
  async () => ({
    environment: {},
    readActivity: async () => ({ kind: "unseen" }),
    stop: async () => ({ kind: "unavailable", reason }),
  });

/**
 * How to record a run's requests on the device: not at all when this run (`--no-network`) or the project
 * (`"network": false` in `replay.json`) turns it off.
 */
export function networkCaptureFor(
  device: NetworkDevice,
  { isOnForRun, settings }: { isOnForRun: boolean; settings: ProjectSettings },
): StartNetworkCapture {
  if (!isOnForRun) return turnedOff(`${NETWORK_NOTE} off for this run.`);
  if (settings.network === false) return turnedOff(`${NETWORK_NOTE} off for this project.`);
  return CAPTURES[device];
}
