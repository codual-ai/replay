import { DIRECTIONS, type Direction, type RecordCommand } from "@codual/replay-logs";

export const RECORD_HELP = `Commands, one per line:
  tap <name>              Tap the element with this label or id, and record it.
  tap --confirm <name>    Tap a risky element (delete, pay, send, sign out…) and record that you meant it.
  type <text>             Type into the focused field, and record it; never a password, nor text after a return or tab.
  password                Sign in on the simulator yourself. When you're fully signed in, press Enter.
                          Recorded as a password step: replays pause there for you to sign in again.
  swipe <up|down|left|right> [name]
                          Swipe on the element, or on the whole screen; --confirm goes before the direction.
  screen                  Show what is on screen.
  done                    Save the steps and end. Ctrl+D does too; Ctrl+C ends without saving.`;

export type ParsedLine = { ok: true; command: RecordCommand } | { ok: false; error: string };

const CONFIRM_FLAG = "--confirm";
const FIRST_WORD = /^(\S+)\s*(.*)$/s;
const QUOTED = /^"(.*)"$/s;

/** The command a line typed while recording asks for, or why it can't be read. */
export function parseRecordLine(line: string): ParsedLine {
  const [word, rest] = splitFirstWord(line);
  if (word === "screen" || word === "done") return { ok: true, command: { kind: word } };
  if (word === "password") return { ok: true, command: { kind: "sign-in" } };
  if (word === "type") {
    const text = unquoted(rest);
    if (text === "") return { ok: false, error: "Say what to type: type <text>." };
    return { ok: true, command: { kind: "type", text } };
  }
  const [firstWord, afterFirst] = splitFirstWord(rest);
  const confirm = firstWord === CONFIRM_FLAG;
  const text = confirm ? afterFirst : rest;
  if (word === "tap") {
    const name = unquoted(text);
    if (name === "") return { ok: false, error: "Name what to tap: tap <name>." };
    return { ok: true, command: { kind: "tap", name, confirm } };
  }
  if (word === "swipe") return parseSwipe(text, confirm);
  return { ok: false, error: `Unknown command ${JSON.stringify(word)}.\n${RECORD_HELP}` };
}

function parseSwipe(text: string, confirm: boolean): ParsedLine {
  const [direction, rest] = splitFirstWord(text);
  if (!isDirection(direction))
    return { ok: false, error: "Say which way: swipe <up|down|left|right> [name]." };
  const name = unquoted(rest);
  return { ok: true, command: { kind: "swipe", direction, name: name === "" ? undefined : name, confirm } };
}

function splitFirstWord(text: string): [string, string] {
  const [, word = "", rest = ""] = FIRST_WORD.exec(text.trim()) ?? [];
  return [word, rest];
}

const unquoted = (text: string) => QUOTED.exec(text.trim())?.[1] ?? text.trim();

const isDirection = (word: string): word is Direction => DIRECTIONS.some((direction) => direction === word);
