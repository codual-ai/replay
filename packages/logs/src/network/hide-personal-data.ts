import { hideInJson } from "./hide-in-json.js";
import { hideMultipart, isMultipart } from "./hide-multipart.js";
import { jsonInValue, mayHoldJson } from "./json-in-value.js";
import {
  type FieldKind,
  fieldKind,
  formFieldKind,
  hideFieldValue,
  isHiddenWhole,
  type KindOf,
} from "./personal-names.js";
import { HIDDEN_MARK, hidePersonalText, SECRET_MARK } from "./personal-text.js";

/** Hides secrets, such as `redacted` with the run's secrets, in text Replay decodes, as JSON a form field holds. */
type Redact = (text: string) => string;

const asIs: Redact = (text) => text;

/**
 * The address with listed secrets and personal-looking values hidden, and the values of query parameters named for
 * a secret or personal data; each query value is redacted as decoded, so JSON it holds stays readable.
 */
export function hidePersonalUrl(url: string, kindOf: KindOf = fieldKind, redact: Redact = asIs): string {
  const [beforeQuery = "", ...rest] = url.split("?");
  if (rest.length === 0) return hidePersonalText(redact(url));
  const [query = "", ...fragment] = rest.join("?").split("#");
  const tail = fragment.length === 0 ? "" : `#${hidePersonalText(redact(fragment.join("#")))}`;
  return `${hidePersonalText(redact(beforeQuery))}?${hideFormValues(query, kindOf, redact).text}${tail}`;
}

/** A header's value, `[secret]` or `[hidden]` whole when the header is named for a secret or personal data. */
export const hidePersonalHeader = (name: string, value: string, kindOf: KindOf = fieldKind) =>
  hideFieldValue(kindOf(name), value);

/** A body's text with its secrets and personal data hidden, and a note when a value was hidden whole for being cut. */
export interface HiddenBody {
  text: string;
  note?: string;
}

/** Why the cut end of a form was hidden whole. */
export const CUT_VALUE_NOTE =
  "Its last value was cut at 64 KB before it could be read, so it is hidden whole.";

/**
 * A text body with secrets and personal data hidden: in JSON, even cut short, every value under a field named for
 * a secret or personal data, keys kept; in a form, such parameters' values; and in any other text, values that
 * look personal.
 */
export function hidePersonalBody(
  text: string,
  { isCut, kindOf = fieldKind, redact = asIs }: { isCut: boolean; kindOf?: KindOf; redact?: Redact },
): HiddenBody {
  // A structured body has `redact` run on each name and value it decodes, never on its whole text, so a listed
  // secret can't break what it is read as, or an escape in it.
  if (isJson(text, isCut)) return { text: hideInJson(text, kindOf, redact) };
  if (isMultipart(text)) return { text: hideMultipart(text, { kindOf, redact, isCut }) };
  if (!isForm(text)) return { text: hidePersonalText(redact(text)) };
  const form = hideFormValues(text, kindOf, redact, isCut);
  // A listed secret that spans a name and its value, as base64 with its `=` padding does, is found in the whole.
  const shown = redact(form.text);
  return form.hidCutValue ? { text: shown, note: CUT_VALUE_NOTE } : { text: shown };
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

/**
 * `a=1&b=2`, with no spaces, where at least one part is a name and its value after `=`. Other parts, such as a bare
 * `debug`, an empty one after a trailing `&` or an odd `=x`, don't stop the rest being read as a form.
 */
export function isForm(text: string): boolean {
  return !/\s/.test(text) && text.split("&").some((part) => part.indexOf("=") > 0);
}

/**
 * The form with each value hidden as its name says. When the form was cut, its last value may be JSON cut short,
 * which can't be read to hide what is inside, so it is hidden whole.
 */
function hideFormValues(
  query: string,
  kindOf: KindOf,
  redact: Redact,
  isCut = false,
): { text: string; hidCutValue: boolean } {
  const parts = query.split("&");
  let hidCutValue = false;
  const shown = parts.map((part, index) => {
    const at = part.indexOf("=");
    if (at === -1) return hideFormName(part, redact);
    const name = part.slice(0, at);
    const value = part.slice(at + 1);
    const plain = decoded(value);
    if (isCut && index === parts.length - 1 && jsonInValue(plain) === undefined && mayHoldJson(plain)) {
      hidCutValue = true;
      return `${hideFormName(name, redact)}=${HIDDEN_MARK}`;
    }
    const kind = formFieldKind(decoded(name), kindOf);
    return `${hideFormName(name, redact)}=${hideFormValue(kind, value, kindOf, redact)}`;
  });
  return { text: shown.join("&"), hidCutValue };
}

/**
 * A name holding a listed secret or personal data, as text that only looks like a form may, checked as decoded, is
 * hidden whole.
 */
function hideFormName(name: string, redact: Redact): string {
  const plain = decoded(name);
  if (redact(plain) !== plain || redact(name) !== name) return SECRET_MARK;
  return hidePersonalText(plain) === plain ? name : HIDDEN_MARK;
}

/**
 * A value as written in an address is checked as decoded too, so `maya%40example%2Ecom` is found. One holding JSON,
 * plain or base64, as analytics libraries send events, has its secrets and personal data hidden inside, so the rest
 * of it stays readable.
 */
function hideFormValue(kind: FieldKind, value: string, kindOf: KindOf, redact: Redact): string {
  if (isHiddenWhole(kind)) return hideFieldValue(kind, value);
  const plain = decoded(value);
  const json = jsonInValue(plain);
  if (json !== undefined) {
    const hidden = hideInJson(json.text, kindOf, redact);
    const shown =
      hidden === json.text
        ? value
        : encodeURIComponent(json.isBase64 ? Buffer.from(hidden).toString("base64") : hidden);
    return shown;
  }
  // A listed secret is looked for as decoded, before personal data is hidden in it.
  const redacted = redact(plain);
  if (redacted !== plain) return encodeURIComponent(hideFieldValue(kind, redacted));
  if (plain !== value && hideFieldValue(kind, plain) !== plain) return HIDDEN_MARK;
  return hideFieldValue(kind, value);
}

/** Escapes a cut may have ended inside: a partial one, after up to three of a character's other bytes. */
const CUT_ESCAPES = /(?:%[\da-f]{2}){0,3}%[\da-f]?$|(?:%[\da-f]{2}){1,3}$/i;

/**
 * The text decoded as a form writes it. A value cut inside an escape, or inside a character written as several,
 * is decoded up to there.
 */
function decoded(text: string): string {
  const plain = text.replaceAll("+", " ");
  for (const candidate of [plain, plain.replace(CUT_ESCAPES, "")]) {
    try {
      return decodeURIComponent(candidate);
    } catch {
      // Cut inside an escape; tried again without it.
    }
  }
  return text;
}
