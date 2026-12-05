import path from "node:path";
import { sourceOf, withoutSource } from "./frame-name.js";

const RUNTIME_FAILURE_START = "Swift runtime failure: ";
/** How the names of code Swift writes itself start: its checks and thunks. */
const COMPILER_MADE_STARTS = [
  RUNTIME_FAILURE_START,
  "thunk for ",
  "reabstraction thunk",
  "partial apply for ",
  "outlined ",
  "merged ",
  "<",
];

/**
 * Whether a frame, named `symbol (File.swift:42)`, is code the compiler wrote rather than the app: one of its
 * names, or in a file it made up, such as `/<compiler-generated>` or `<stdin>`.
 */
export function isCompilerMade(frame: string): boolean {
  if (COMPILER_MADE_STARTS.some((start) => frame.startsWith(start))) return true;
  const source = sourceOf(frame);
  return source !== undefined && isMadeUpFile(source);
}

/** Whether the compiler made the file up, such as `/<compiler-generated>` or `<stdin>`. */
export const isMadeUpFile = (file: string) => path.basename(file).startsWith("<");

/** What Swift's runtime said stopped the app, such as `Index out of range`, from the first frame that says it. */
export function findRuntimeFailure(frames: readonly string[]): string | undefined {
  const failure = frames.find((frame) => frame.startsWith(RUNTIME_FAILURE_START));
  return failure === undefined ? undefined : withoutSource(failure).slice(RUNTIME_FAILURE_START.length);
}
