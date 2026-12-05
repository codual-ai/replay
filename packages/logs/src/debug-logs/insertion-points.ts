import { type Construct, type Place, placesOf } from "./constructs.js";
import type { TextLine } from "./text-lines.js";

/** Why a debug log can't go above the line, or undefined when a statement can go there. */
export type Refusal =
  | "is inside a comment"
  | "is inside a string"
  | "would split the expression around it"
  | "is the body of the control statement above";

const COMMENT_LINE = /^(?:\/\/|\/\*|\*)/;

/**
 * For each line, why a debug log can't go above it. A line is refused inside a comment or string, when it carries on the
 * line before (a `.modifier`, `)`, `else`, an operator), or when the code line before it ends open (`(`, `,`, `=`, an
 * operator, or a JSX tag), or when it is the body of an unbraced `if`, `else`, `for` or `while`. This is a cheap check, not a parser: a line after a trailing comment may still be misread.
 */
export function refusals(text: string, lines: readonly TextLine[], constructs: readonly Construct[]) {
  const places = placesOf(
    text,
    lines.map(({ start }) => start),
    constructs,
  );
  let previousCode = "";
  return lines.map(({ content }, index): Refusal | undefined => {
    const place = places[index];
    const line = content.trim();
    const refusal = refusalFor(place, line, previousCode);
    if (place === "code" && line !== "" && !COMMENT_LINE.test(line)) previousCode = line;
    return refusal;
  });
}

/** A line above which a statement would join the expression around it: it carries on the one before it. */
const CONTINUES = /^(?:[.)\],&|?:+*/=<]|else\b|catch\b|finally\b|where\b)/;
/** A line ending open, so the next line is part of its expression; `++`, `--` and a lambda's `->` don't. */
const OPEN_ENDING = /[([,=+\-*/%&|^<>?.]$/;
const CLOSED_ENDING = /(?:\+\+|--|->)$/;
/** A control statement's head; unless its line ends a block or a statement, its body is on the next line. */
const CONTROL_HEAD = /^(?:\}\s*)?(?:(?:else\s+)?if|for|while|when|switch|guard)\b|(?:^|[\s}])else$/;
const COMPLETE_ENDING = /[{};]$/;

function refusalFor(place: Place | undefined, line: string, previousCode: string): Refusal | undefined {
  if (place === "comment") return "is inside a comment";
  if (place === "string") return "is inside a string";
  if (!COMMENT_LINE.test(line) && CONTINUES.test(line)) return "would split the expression around it";
  if (OPEN_ENDING.test(previousCode) && !CLOSED_ENDING.test(previousCode))
    return "would split the expression around it";
  if (CONTROL_HEAD.test(previousCode) && !COMPLETE_ENDING.test(previousCode))
    return "is the body of the control statement above";
  return undefined;
}

/** The line, from 1, nearest to `line` that a debug log can go above, or undefined when there is none. */
export function nearestAllowed(refused: readonly (Refusal | undefined)[], line: number): number | undefined {
  for (let distance = 1; distance < refused.length; distance++) {
    for (const candidate of [line + distance, line - distance])
      if (candidate >= 1 && candidate <= refused.length && refused[candidate - 1] === undefined)
        return candidate;
  }
  return undefined;
}
