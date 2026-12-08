import { HIDDEN_MARK, hideEmails, hidePersonalText, SECRET_MARK } from "./personal-text.js";

/** What a field's name says about its value: a secret, personal data, an ordinary id or version, or neither. */
export type FieldKind = "secret" | "personal" | "ordinary" | "other";

/** Word parts that make a field secret wherever they are in its name, such as `password_confirmation`. */
const SECRET_WORDS: ReadonlySet<string> = new Set([
  "password",
  "passwords",
  "passwd",
  "passcode",
  "secret",
  "secrets",
  "credential",
  "credentials",
  "authorization",
  "cookie",
  "cookies",
]);

/**
 * Last word parts that make a field secret, such as `access_token`, `api_key` or `X-Request-Signature`. Only the
 * last part counts, so `token_count`, `tokens_used`, `key_code` and `keyboard` aren't secret.
 */
const SECRET_LAST_WORDS: ReadonlySet<string> = new Set(["token", "key", "apikey", "signature"]);

/**
 * Their plurals, which are secret after another part, as in `access_tokens` or `api_keys`; alone, `tokens` and
 * `keys` more often count or list something.
 */
const SECRET_PLURAL_LAST_WORDS: ReadonlySet<string> = new Set(["tokens", "keys", "apikeys", "signatures"]);

/**
 * Last word parts of fields that describe a secret rather than hold it, such as `password_reset_count` or
 * `cookie_enabled`.
 */
const ABOUT_A_SECRET_WORDS: ReadonlySet<string> = new Set([
  "count",
  "enabled",
  "disabled",
  "length",
  "required",
  "strength",
  "policy",
  "type",
  "at",
]);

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
      "anonymous",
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

/** How much of a name's end is read: no field named for personal data or a secret is longer. */
const MAX_NAME_LENGTH = 100;

/**
 * What a field, parameter or header's name says about its value. The name is split into lowercase word parts (at
 * `_`, `-`, `.`, `$`, brackets, spaces and camelCase). It is secret when a part names a password or secret, unless
 * its last part only describes one (`password_reset_count`, `cookie_enabled`), or its last part is a token, key or
 * signature: `password`, `client_secret`, `refresh_token`, `x-api-key`, `Cookie`. Otherwise only
 * its last part counts, alone or with the part before it: `userId`, `$device_id`, `anonymousId`, `X-User-Email` and
 * `first_name` are personal; `username_length`, `user_agent` and a plain `name`, as in an event's name, aren't;
 * `request_id` and `version` are ordinary.
 */
export function fieldKind(name: string): FieldKind {
  // Only a name's end is read, so a long name is cut to its end rather than passed over.
  const parts = wordParts(name.slice(-MAX_NAME_LENGTH));
  const last = parts.at(-1) ?? "";
  const before = parts.at(-2) ?? "";
  const namesSecret = parts.some((part) => SECRET_WORDS.has(part)) && !ABOUT_A_SECRET_WORDS.has(last);
  const isSecretPlural = parts.length > 1 && SECRET_PLURAL_LAST_WORDS.has(last);
  if (namesSecret || SECRET_LAST_WORDS.has(last) || isSecretPlural) return "secret";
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
    const kind = fieldKind(name);
    return kind !== "secret" && named.some((own) => endsWith(parts, own)) ? "personal" : kind;
  };
}

const endsWith = (parts: readonly string[], end: readonly string[]) =>
  end.length <= parts.length && end.every((part, index) => parts[parts.length - end.length + index] === part);

/** The names a form's bracketed name nests, as `auth[tokens][0]` nests `auth`, `tokens` and `0`. */
const BRACKETED = /[^[\]]+/g;

/**
 * The kind of a form field whose name may nest others in brackets, as JSON nests objects: secret when any name on
 * its path is, as `access_tokens[primary]` or `user[password]` is, else personal when any is; else as its last
 * name says.
 */
export function formFieldKind(name: string, kindOf: KindOf): FieldKind {
  const path = name.match(BRACKETED) ?? [name];
  const kinds = path.map(kindOf);
  if (kinds.includes("secret")) return "secret";
  return kinds.includes("personal") ? "personal" : (kinds.at(-1) ?? "other");
}

/** Whether values under a field of this kind are hidden whole, and so is everything inside them. */
export const isHiddenWhole = (kind: FieldKind) => kind === "secret" || kind === "personal";

/**
 * A value under a field of this kind: `[secret]` or `[hidden]` whole when secret or personal; when ordinary, only
 * an email address in it is hidden, since an id can look like a phone number; else checked for all personal data.
 */
export function hideFieldValue(kind: FieldKind, value: string): string {
  if (kind === "secret") return SECRET_MARK;
  if (kind === "personal") return HIDDEN_MARK;
  return kind === "ordinary" ? hideEmails(value) : hidePersonalText(value);
}

const CAMEL_CASE_BREAK = /([a-z\d])([A-Z])|([A-Z]+)([A-Z][a-z])/g;
// Brackets split names as forms write them, such as `user[password]`.
const SEPARATORS = /[\s_.$[\]-]+/;

const wordParts = (name: string) =>
  name
    .replace(CAMEL_CASE_BREAK, (_, lower, upper, run, next) =>
      lower ? `${lower} ${upper}` : `${run} ${next}`,
    )
    .split(SEPARATORS)
    // An index, as in `access_token[0]`, says nothing about the value.
    .filter((part) => part !== "" && !/^\d+$/.test(part))
    .map((part) => part.toLowerCase());
