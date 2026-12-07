import { redacted } from "../crash/redacted.js";
import { hidePersonalBody, hidePersonalHeader, hidePersonalUrl } from "./hide-personal-data.js";
import type { Body, Headers, NetworkEntry } from "./network-entry.js";
import { fieldKindWith, type KindOf } from "./personal-names.js";
import { hidePersonalText } from "./personal-text.js";

export const MAX_BODY_BYTES = 64 * 1024;

/**
 * The entry safe to save: the values of secret headers (`Authorization`, `Cookie`, `Set-Cookie`,
 * `Proxy-Authorization`, and any naming a token, key or secret) become `[secret]`, everything else goes through
 * `redacted` with `secrets`, personal data becomes `[hidden]` (also under the fields `hideFields` names), and a
 * text body is cut to 64 KB.
 */
export function redactEntry(
  entry: NetworkEntry,
  secrets: readonly string[],
  hideFields: readonly string[] = [],
): NetworkEntry {
  const hide = (text: string) => redacted(text, secrets);
  const kindOf = fieldKindWith(hideFields);
  const { request, outcome } = entry;
  return {
    ...entry,
    url: hidePersonalUrl(hide(entry.url), kindOf, hide),
    request: {
      headers: redactHeaders(request.headers, hide, kindOf),
      body: redactBody(request.body, { hide, secrets, kindOf }),
    },
    outcome:
      outcome.kind === "failed"
        ? { kind: "failed", error: hidePersonalText(hide(outcome.error)) }
        : {
            ...outcome,
            headers: redactHeaders(outcome.headers, hide, kindOf),
            body: redactBody(outcome.body, { hide, secrets, kindOf }),
          },
  };
}

// The iOS library (`ios/netlog.m`) hides the same headers before anything leaves the app.
const SECRET_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "proxy-authorization",
]);
const SECRET_NAME_PARTS = ["token", "key", "secret"];

const isSecretHeader = (name: string) => {
  const lower = name.toLowerCase();
  return SECRET_HEADERS.has(lower) || SECRET_NAME_PARTS.some((part) => lower.includes(part));
};

const SECRET_MARK = "[secret]";

const redactHeaders = (headers: Headers, hide: (text: string) => string, kindOf: KindOf): Headers =>
  Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      isSecretHeader(name) ? SECRET_MARK : hidePersonalHeader(name, hide(value), kindOf),
    ]),
  );

interface BodyHiding {
  hide: (text: string) => string;
  secrets: readonly string[];
  kindOf: KindOf;
}

function redactBody(body: Body | undefined, { hide, secrets, kindOf }: BodyHiding): Body | undefined {
  if (body?.kind !== "text") return body;
  const whole = body.truncated ? withoutSecretStart(body.text, secrets) : body.text;
  const shown = hidePersonalBody(hide(whole), { isCut: body.truncated, kindOf, redact: hide });
  const kept = Buffer.from(shown).subarray(0, MAX_BODY_BYTES);
  // A cut in the middle of a character leaves a replacement character, which is dropped.
  const text = kept.length < Buffer.byteLength(shown) ? kept.toString("utf8").replace(/�$/, "") : shown;
  return { ...body, text, truncated: body.truncated || text !== shown };
}

/** A body the app cut may end partway into a secret; the longest such start of one is dropped too. */
function withoutSecretStart(text: string, secrets: readonly string[]): string {
  const starts = secrets.flatMap((secret) =>
    Array.from({ length: secret.length - 1 }, (_, index) => secret.slice(0, index + 1)),
  );
  const longest = Math.max(0, ...starts.filter((start) => text.endsWith(start)).map((start) => start.length));
  return text.slice(0, text.length - longest);
}
