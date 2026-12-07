import { HIDDEN_MARK, hideEmails, hidePersonalText } from "./personal-text.js";

/** What a field's name says about its value: personal data, an ordinary id or version, or neither. */
export type FieldKind = "personal" | "ordinary" | "other";

/** Field names whose last word part alone names personal data, such as `email` or `userEmail`. */
const PERSONAL_WORDS: ReadonlySet<string> = new Set([
  "email",
  "mail",
  "phone",
  "mobile",
  "msisdn",
  "ip",
  "user",
  "username",
  "firstname",
  "lastname",
  "fullname",
  "surname",
  "nickname",
  "idfa",
  "idfv",
  "gaid",
]);

/** The word parts before a last part that make the field personal, such as `user` in `user_id`. */
const PERSONAL_PAIRS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "id",
    new Set([
      "user",
      "distinct",
      "device",
      "advertising",
      "ad",
      "customer",
      "account",
      "member",
      "person",
      "profile",
      "install",
      "installation",
      "instance",
    ]),
  ],
  ["name", new Set(["first", "last", "full", "given", "family", "middle", "display", "user", "nick"])],
  ["address", new Set(["email", "mail", "ip"])],
  ["number", new Set(["phone", "mobile"])],
]);

/** Last word parts of fields that hold ids and versions, whose values aren't checked for personal-looking data. */
const ORDINARY_WORDS: ReadonlySet<string> = new Set([
  "id",
  "ids",
  "uuid",
  "guid",
  "version",
  "build",
  "hash",
]);

/** Longer names aren't split: no field named for personal data is this long. */
const MAX_NAME_LENGTH = 100;

/**
 * What a field, parameter or header's name says about its value. The name is split into lowercase word parts (at
 * `_`, `-`, `.`, spaces and camelCase), and only its last part counts, alone or with the part before it: `userId`,
 * `device_id`, `X-User-Email` and `first_name` are personal; `username_length`, `user_agent` and a plain `name`, as
 * in an event's name, aren't; `request_id` and `version` are ordinary.
 */
export function fieldKind(name: string): FieldKind {
  if (name.length > MAX_NAME_LENGTH) return "other";
  const parts = wordParts(name);
  const last = parts.at(-1) ?? "";
  const before = parts.at(-2) ?? "";
  if (PERSONAL_WORDS.has(last) || (PERSONAL_PAIRS.get(last)?.has(before) ?? false)) return "personal";
  return ORDINARY_WORDS.has(last) ? "ordinary" : "other";
}

/** A field's kind, read from its name. */
export type KindOf = (name: string) => FieldKind;

/**
 * Like `fieldKind`, with the project's own names (`hideFields` in `replay.json`) personal too, matched by word parts
 * as the built-in names are: a name matches when its parts end with one's parts, so `cust_ref` matches `custRef`
 * and `order_cust_ref`, but not `cust_ref_count`.
 */
export function fieldKindWith(names: readonly string[]): KindOf {
  const named = names.map(wordParts).filter((parts) => parts.length > 0);
  if (named.length === 0) return fieldKind;
  return (name) => {
    // Only the name's end is matched, so a long name is cut to its end rather than passed over.
    const parts = wordParts(name.slice(-MAX_NAME_LENGTH));
    return named.some((own) => endsWith(parts, own)) ? "personal" : fieldKind(name);
  };
}

const endsWith = (parts: readonly string[], end: readonly string[]) =>
  end.length <= parts.length && end.every((part, index) => parts[parts.length - end.length + index] === part);

/**
 * A value under a field of this kind: hidden whole when personal; when ordinary, only an email address in it is,
 * since an id can look like a phone number; else checked for all personal data.
 */
export function hideFieldValue(kind: FieldKind, value: string): string {
  if (kind === "personal") return HIDDEN_MARK;
  return kind === "ordinary" ? hideEmails(value) : hidePersonalText(value);
}

const CAMEL_CASE_BREAK = /([a-z\d])([A-Z])|([A-Z]+)([A-Z][a-z])/g;
const SEPARATORS = /[\s_.-]+/;

const wordParts = (name: string) =>
  name
    .replace(CAMEL_CASE_BREAK, (_, lower, upper, run, next) =>
      lower ? `${lower} ${upper}` : `${run} ${next}`,
    )
    .split(SEPARATORS)
    .filter((part) => part !== "")
    .map((part) => part.toLowerCase());
