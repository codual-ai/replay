import type { Direction } from "./step-file.js";

/** What the user or agent recording asks for next; each tap, typing or swipe that works is kept as a step. */
export type RecordCommand =
  | { kind: "tap"; name: string; confirm: boolean }
  | { kind: "type"; text: string }
  /** The user starts signing in on the simulator themselves, with no screenshots, until `password` records it. */
  | { kind: "sign-in" }
  | { kind: "password" }
  | { kind: "swipe"; direction: Direction; name: string | undefined; confirm: boolean }
  | { kind: "screen" }
  | { kind: "done" };

/** The answer to a command: what happened, or why it didn't. */
export type Reply = { ok: true; text: string } | { ok: false; error: string };
