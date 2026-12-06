import { startSimulatorNetworkCapture } from "./ios/simulator-network-capture.js";
import type { StartNetworkCapture } from "./network-capture.js";

const CAPTURES = {
  "ios-simulator": startSimulatorNetworkCapture,
} satisfies Record<string, StartNetworkCapture>;

/** The kinds of device Replay records requests on. */
type NetworkDevice = keyof typeof CAPTURES;

export const networkCaptureFor = (device: NetworkDevice): StartNetworkCapture => CAPTURES[device];
