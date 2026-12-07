import { isForm } from "../network/hide-personal-data.js";
import { jsonInValue } from "../network/json-in-value.js";
import type { NetworkEntry } from "../network/network-entry.js";
import type { KindOf } from "../network/personal-names.js";
import { MAX_BODY_BYTES } from "../network/redact-entry.js";
import type { RequestEvents } from "./analytics-settings.js";

/** The JSON text a request's events are in, or why it couldn't be found. */
export type Payload = { kind: "json"; text: string } | { kind: "unreadable"; reason: string };

const JSON_START = /^\s*[[{]/;

/**
 * The JSON text the events are in: the address parameter `queryField` names, the form field `formField` names when
 * the body is a form, or else the body. A parameter or field may hold the JSON as base64.
 */
export function payloadOf({ url, request }: NetworkEntry, kind: RequestEvents, kindOf: KindOf): Payload {
  const field = kind.queryField ?? kind.formField;
  if (field !== undefined && kindOf(field) === "personal")
    return unreadable(
      `its ${field} ${kind.queryField === undefined ? "field" : "parameter"} is hidden as personal data.`,
    );
  if (kind.queryField !== undefined) {
    const value = queryValue(url, kind.queryField);
    if (value === undefined) return unreadable(`its address has no ${kind.queryField} parameter.`);
    return jsonIn(value, `its ${kind.queryField} parameter`);
  }
  const { body } = request;
  if (body === undefined) return unreadable("it has no body.");
  if (body.kind === "binary") return unreadable("its body isn't text.");
  if (body.truncated) return unreadable(`its body was cut at ${MAX_BODY_BYTES / 1024} KB.`);
  if (JSON_START.test(body.text)) return { kind: "json", text: body.text };
  if (kind.formField === undefined)
    return unreadable(
      isForm(body.text)
        ? "its body is a form; name the field holding the events with formField."
        : "its body isn't JSON.",
    );
  const value = new URLSearchParams(body.text).get(kind.formField);
  if (value === null) return unreadable(`its body has no ${kind.formField} field.`);
  return jsonIn(value, `its ${kind.formField} field`);
}

const unreadable = (reason: string): Payload => ({ kind: "unreadable", reason });

function queryValue(url: string, name: string): string | undefined {
  try {
    return new URL(url).searchParams.get(name) ?? undefined;
  } catch {
    return undefined;
  }
}

function jsonIn(value: string, where: string): Payload {
  const json = jsonInValue(value);
  return json === undefined
    ? unreadable(`${where} holds neither JSON nor base64 JSON.`)
    : { kind: "json", text: json.text };
}
