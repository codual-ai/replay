import { type FieldKind, fieldKind, hideFieldValue, isHiddenWhole, type KindOf } from "./personal-names.js";
import { HIDDEN_MARK, hidePersonalText, SECRET_MARK } from "./personal-text.js";

/** An object or array being read, and the kind of field its values are under. */
interface Container {
  isObject: boolean;
  /** Secret or personal when the container itself is under a field named so. */
  under: FieldKind;
  /** In an object, the kind of the key just read. */
  key: FieldKind | undefined;
  /** In an object, the keys written so far, so a key Replay changed never repeats another. */
  keys: ObjectKeys;
}

interface ObjectKeys {
  written: Set<string>;
  /** The keys Replay wrote in place of others. */
  changed: Set<string>;
}

const STRUCTURE = new Set(["{", "}", "[", "]", ",", ":"]);
const WHITESPACE = /\s/;
/** The start of a number, `true`, `false` or `null`. */
const LITERAL_START = /[-\d tfn]/;

/** Hides exact values, such as the run's listed secrets, in a string. */
type Redact = (text: string) => string;

/**
 * JSON text with each value hidden as its field's name says (see `fieldKind`, or `kindOf`), read token by token so
 * the layout, the numbers and a body cut short all stay as they are. Keys are kept, apart from personal data in
 * them, such as an email address used as a key. `redact` runs on each key and value first, so a listed secret is
 * found whole and a number it replaces is written as a string, keeping the JSON valid.
 */
export function hideInJson(
  text: string,
  kindOf: KindOf = fieldKind,
  redact: Redact = (value) => value,
): string {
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
        const key = keyText(token);
        current.key = kindOf(key);
        shown += shownKey(token, key, current, redact);
      } else {
        shown += hiddenString(token, valueKind(current), redact);
      }
      at = end;
    } else if (char === "{" || char === "[") {
      containers.push({
        isObject: char === "{",
        under: valueKind(current),
        key: undefined,
        keys: { written: new Set(), changed: new Set() },
      });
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
      const kind = valueKind(current);
      const isHidden = isHiddenWhole(kind) && token !== "null" && LITERAL_START.test(char);
      const redacted = redact(token);
      if (isHidden) shown += JSON.stringify(hideFieldValue(kind, token));
      else shown += redacted === token ? token : JSON.stringify(redacted);
      at = end;
    }
  }
  return shown;
}

/** The kind of a value in the container: a secret beats personal data, whether the container's or its key's. */
function valueKind(container: Container | undefined): FieldKind {
  if (container === undefined) return "other";
  const { under, isObject, key } = container;
  if (under === "secret" || (isObject && key === "secret")) return "secret";
  if (under === "personal" || !isObject) return under;
  return key ?? "other";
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

/**
 * The key as written, or with its personal data hidden. Under a secret field it is hidden whole, as a token used as
 * a key would be; under a personal one it stays a field name, such as `plan`, and only personal data in it is
 * hidden. A key Replay changed, or one that would repeat such a key, is numbered, as `[hidden] 2`, so no value is
 * lost to a duplicate key.
 */
function shownKey(token: string, key: string, { under, keys }: Container, redact: Redact): string {
  const shown = under === "secret" ? hideFieldValue(under, key) : hidePersonalText(redact(key));
  if (shown === key && !keys.changed.has(key)) {
    keys.written.add(key);
    return token;
  }
  let unique = shown;
  for (let count = 2; keys.written.has(unique); count++) unique = `${shown} ${count}`;
  keys.written.add(unique);
  keys.changed.add(unique);
  return JSON.stringify(unique);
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
function hiddenString(token: string, kind: FieldKind, redact: Redact): string {
  const isClosed = token.length > 1 && token.endsWith('"') && stringEnd(token, 0) === token.length;
  const value = decodedString(isClosed ? token : `${token}"`);
  if (value === undefined) {
    const mark = JSON.stringify(kind === "secret" ? SECRET_MARK : HIDDEN_MARK);
    return isClosed ? mark : mark.slice(0, -1);
  }
  const shown = hideFieldValue(kind, redact(value));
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
