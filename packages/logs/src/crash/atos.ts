import { toolOutput } from "../tool-output.js";

const ATOS_TIMEOUT_MS = 10_000;
// `CartView.total.getter (in Shop.debug.dylib) (CartView.swift:42)`; an address it can't name comes back as is.
const ATOS_LINE = /^(.+?) \(in [^()]+\)(?: \(([^()]+)\))?$/;

/**
 * Names an address in `binary`, loaded at `loadAddress`, with `atos` against the built app's debug information;
 * undefined when it has no name.
 */
export async function atos(
  binary: string,
  loadAddress: number,
  address: number,
  signal: AbortSignal | undefined,
): Promise<string | undefined> {
  const args = ["atos", "-o", binary, "-l", hex(loadAddress), hex(address)];
  const [line = ""] = await toolOutput("xcrun", args, { timeoutMs: ATOS_TIMEOUT_MS, signal });
  const [, name, source] = ATOS_LINE.exec(line.trim()) ?? [];
  if (name === undefined) return undefined;
  return source === undefined ? name : `${name} (${source})`;
}

const hex = (value: number) => `0x${value.toString(16)}`;
