import { fileURLToPath } from "node:url";
import { simulatorLibrary } from "../../simulator-library.js";

const NETLOG = {
  source: fileURLToPath(new URL("./netlog.m", import.meta.url)),
  name: "network/netlog",
  frameworks: ["Foundation"],
};

/** The library that records the app's requests on the simulator. */
export const netlogLibrary = (signal?: AbortSignal): Promise<string> => simulatorLibrary(NETLOG, signal);
