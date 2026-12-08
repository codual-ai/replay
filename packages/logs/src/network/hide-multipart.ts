import { parseJson } from "../json.js";
import { hideInJson } from "./hide-in-json.js";
import { formFieldKind, hideFieldValue, isHiddenWhole, type KindOf } from "./personal-names.js";
import { hidePersonalText } from "./personal-text.js";

/** A part's `Content-Disposition` header, which names the part. */
const DISPOSITION = /^content-disposition:(.*)$/im;
/** The `name` parameter, quoted or not; `x-name` or `filename` don't count. */
const NAME_PARAMETER = /(?:^|;)\s*name\s*=\s*(?:"([^"]*)"|([^;\s]*))/i;
const JSON_START = /^\s*[[{]/;

/** Whether the body is a multipart form: a boundary line, then parts named by their `Content-Disposition`. */
export function isMultipart(text: string): boolean {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  return firstLine.startsWith("--") && firstLine.length > 2 && DISPOSITION.test(text.slice(0, 1_000));
}

/**
 * A multipart form with each part hidden: personal data in its headers, such as a file's name, and its value as
 * its name says; a value holding JSON, or starting as JSON where the form was cut, has its fields hidden inside.
 * Boundaries stay, and a part cut short is hidden by its name too.
 */
export function hideMultipart(text: string, hiding: MultipartHiding): string {
  const lineBreak = /\r?\n/.exec(text)?.[0] ?? "\r\n";
  const boundary = text.slice(0, text.indexOf(lineBreak));
  const delimiter = `${lineBreak}${boundary}`;
  const parts = `${lineBreak}${text}`.split(delimiterAt(delimiter));
  const hidden = parts.map((part, index) => {
    if (index === 0) return part;
    return hidePart(part, lineBreak, { ...hiding, isCut: hiding.isCut && index === parts.length - 1 });
  });
  return hidden.join(delimiter).slice(lineBreak.length);
}

const REGEX_SYNTAX = /[.*+?^${}()|[\]\\]/g;

/**
 * Where the delimiter is: at a line's start, and followed by `--`, the line's end or the text's end, so a value
 * holding the boundary's text, mid-line or with more after it, is never split there.
 */
const delimiterAt = (delimiter: string) =>
  new RegExp(`${delimiter.replace(REGEX_SYNTAX, "\\$&")}(?=--|[ \\t]*(?:\\r?\\n|$))`);

/** How to hide a form's parts. */
interface MultipartHiding {
  kindOf: KindOf;
  redact: (text: string) => string;
  /** True when the form was cut; for one part, when it is that cut part. */
  isCut: boolean;
}

/** One part, from just after its boundary: a line break, its headers, a blank line, then its value. */
function hidePart(part: string, lineBreak: string, hiding: MultipartHiding): string {
  const { redact } = hiding;
  const blankLine = `${lineBreak}${lineBreak}`;
  const headEnd = part.indexOf(blankLine, lineBreak.length);
  if (headEnd === -1) return hidePersonalText(redact(part));
  const head = part.slice(0, headEnd + blankLine.length);
  const value = part.slice(head.length);
  return `${hidePersonalText(redact(head))}${hideValue(value, partName(head), hiding)}`;
}

function partName(head: string): string | undefined {
  const parameters = DISPOSITION.exec(head)?.[1];
  const found = parameters === undefined ? null : NAME_PARAMETER.exec(parameters);
  return found === null ? undefined : (found[1] ?? found[2]);
}

function hideValue(
  value: string,
  name: string | undefined,
  { kindOf, redact, isCut }: MultipartHiding,
): string {
  const kind = name === undefined ? "other" : formFieldKind(name, kindOf);
  if (isHiddenWhole(kind)) return hideFieldValue(kind, value);
  const isJson = JSON_START.test(value) && (isCut || parseJson(value) !== undefined);
  return isJson ? hideInJson(value, kindOf, redact) : hideFieldValue(kind, redact(value));
}
