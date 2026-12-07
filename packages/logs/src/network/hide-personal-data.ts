import { hideInJson } from "./hide-in-json.js";
import { jsonInValue } from "./json-in-value.js";
import { type FieldKind, fieldKind, hideFieldValue, type KindOf } from "./personal-names.js";
import { HIDDEN_MARK, hidePersonalText } from "./personal-text.js";

/** Hides secrets, such as `redacted` with the run's secrets, in text Replay decodes, as JSON a form field holds. */
type Redact = (text: string) => string;

const asIs: Redact = (text) => text;

/** The address with personal-looking values hidden, and the values of query parameters named for personal data. */
export function hidePersonalUrl(url: string, kindOf: KindOf = fieldKind, redact: Redact = asIs): string {
  const [beforeQuery = "", ...rest] = url.split("?");
  if (rest.length === 0) return hidePersonalText(url);
  const [query = "", ...fragment] = rest.join("?").split("#");
  const tail = fragment.length === 0 ? "" : `#${hidePersonalText(fragment.join("#"))}`;
  return `${hidePersonalText(beforeQuery)}?${hideFormValues(query, kindOf, redact)}${tail}`;
}

/** A header's value, hidden whole when the header is named for personal data. */
export const hidePersonalHeader = (name: string, value: string, kindOf: KindOf = fieldKind) =>
  hideFieldValue(kindOf(name), value);

/**
 * A text body with personal data hidden: in JSON, even cut short, every value under a field named for personal
 * data, keys kept; in a form, such parameters' values; and in any other text, values that look personal.
 */
export function hidePersonalBody(
  text: string,
  { isCut, kindOf = fieldKind, redact = asIs }: { isCut: boolean; kindOf?: KindOf; redact?: Redact },
): string {
  if (isJson(text, isCut)) return hideInJson(text, kindOf);
  return isForm(text) ? hideFormValues(text, kindOf, redact) : hidePersonalText(text);
}

function isJson(text: string, isCut: boolean): boolean {
  const start = text.trimStart()[0];
  if (start !== "{" && start !== "[") return false;
  if (isCut) return true;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** `a=1&b=2`, with no spaces: every part has a name and an `=`. */
export const isForm = (text: string) =>
  text !== "" && !/\s/.test(text) && text.split("&").every((part) => part.indexOf("=") > 0);

function hideFormValues(query: string, kindOf: KindOf, redact: Redact): string {
  return query
    .split("&")
    .map((part) => {
      const at = part.indexOf("=");
      if (at === -1) return hidePersonalText(part);
      const name = part.slice(0, at);
      return `${name}=${hideFormValue(kindOf(decoded(name)), part.slice(at + 1), kindOf, redact)}`;
    })
    .join("&");
}

/**
 * A value as written in an address is checked as decoded too, so `maya%40example%2Ecom` is found. One holding JSON,
 * plain or base64, as analytics libraries send events, has its secrets and personal data hidden inside, so the rest
 * of it stays readable.
 */
function hideFormValue(kind: FieldKind, value: string, kindOf: KindOf, redact: Redact): string {
  const plain = decoded(value);
  const json = kind === "personal" ? undefined : jsonInValue(plain);
  if (json !== undefined) {
    const hidden = hideInJson(redact(json.text), kindOf);
    if (hidden === json.text) return value;
    return encodeURIComponent(json.isBase64 ? Buffer.from(hidden).toString("base64") : hidden);
  }
  if (plain !== value && hideFieldValue(kind, plain) !== plain) return HIDDEN_MARK;
  return hideFieldValue(kind, value);
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
}
