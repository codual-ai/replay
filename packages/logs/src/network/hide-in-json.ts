import { type FieldKind, fieldKind, hideFieldValue, type KindOf } from "./personal-names.js";
import { HIDDEN_MARK } from "./personal-text.js";

/** An object or array being read, and the kind of field its values are under. */
interface Container {
  isObject: boolean;
  /** Personal when the container itself is under a field named for personal data. */
  under: FieldKind;
  /** In an object, the kind of the key just read. */
  key: FieldKind | undefined;
}

const STRUCTURE = new Set(["{", "}", "[", "]", ",", ":"]);
const WHITESPACE = /\s/;
/** The start of a number, `true`, `false` or `null`. */
const LITERAL_START = /[-\d tfn]/;

/**
 * JSON text with each value hidden as its field's name says (see `fieldKind`, or `kindOf`), read token by token so the layout,
 * the numbers and a body cut short all stay as they are; keys are kept.
 */
export function hideInJson(text: string, kindOf: KindOf = fieldKind): string {
  const containers: Container[] = [];
  let shown = "";
  let at = 0;
  while (at < text.length) {
    const char = text[at] ?? "";
    const current = containers.at(-1);
    if (char === '"') {
      const end = stringEnd(text, at);
      const token = text.slice(at, end);
      if (current?.isObject === true && nextNonSpace(text, end) === ":") {
        current.key = kindOf(keyText(token));
        shown += token;
      } else {
        shown += hiddenString(token, valueKind(current));
      }
      at = end;
    } else if (char === "{" || char === "[") {
      containers.push({ isObject: char === "{", under: valueKind(current), key: undefined });
      shown += char;
      at++;
    } else if (STRUCTURE.has(char) || WHITESPACE.test(char)) {
      if (char === "}" || char === "]") containers.pop();
      if (char === "," && current?.isObject === true) current.key = undefined;
      shown += char;
      at++;
    } else {
      const end = literalEnd(text, at);
      const token = text.slice(at, end);
      const isHidden = valueKind(current) === "personal" && token !== "null" && LITERAL_START.test(char);
      shown += isHidden ? `"${HIDDEN_MARK}"` : token;
      at = end;
    }
  }
  return shown;
}

function valueKind(container: Container | undefined): FieldKind {
  if (container === undefined) return "other";
  if (container.under === "personal" || !container.isObject) return container.under;
  return container.key ?? "other";
}

/** Where the string starting at `start` ends, past its closing quote; the text's end when it was cut short. */
function stringEnd(text: string, start: number): number {
  for (let at = start + 1; at < text.length; at++) {
    if (text[at] === "\\") at++;
    else if (text[at] === '"') return at + 1;
  }
  return text.length;
}

function literalEnd(text: string, start: number): number {
  let at = start;
  while (
    at < text.length &&
    !STRUCTURE.has(text[at] ?? "") &&
    !WHITESPACE.test(text[at] ?? "") &&
    text[at] !== '"'
  )
    at++;
  return at;
}

function nextNonSpace(text: string, start: number): string | undefined {
  let at = start;
  while (at < text.length && WHITESPACE.test(text[at] ?? "")) at++;
  return text[at];
}

function keyText(token: string): string {
  try {
    return String(JSON.parse(token));
  } catch {
    return token.slice(1);
  }
}

/**
 * A string value, hidden or checked as its field's kind says. It is checked as decoded, so an escape such as `\n`
 * doesn't hide what follows it, and written again only when something was hidden; a string cut short stays
 * without its closing quote.
 */
function hiddenString(token: string, kind: FieldKind): string {
  const isClosed = token.length > 1 && token.endsWith('"') && stringEnd(token, 0) === token.length;
  const value = decodedString(isClosed ? token : `${token}"`);
  if (value === undefined) return isClosed ? `"${HIDDEN_MARK}"` : `"${HIDDEN_MARK}`;
  const shown = hideFieldValue(kind, value);
  if (shown === value) return token;
  const written = JSON.stringify(shown);
  return isClosed ? written : written.slice(0, -1);
}

function decodedString(token: string): string | undefined {
  try {
    const value: unknown = JSON.parse(token);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}
