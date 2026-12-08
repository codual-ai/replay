import { parseJson } from "../json.js";

/** JSON a form field or address parameter holds, and whether it was written as base64. */
export interface JsonInValue {
  text: string;
  isBase64: boolean;
}

const JSON_START = /^\s*[[{]/;
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

/** Whether a decoded value starts as JSON, plain or as base64, even when it was cut too short to read. */
export function mayHoldJson(value: string): boolean {
  if (JSON_START.test(value)) return true;
  const base64 = asBase64(value);
  return BASE64.test(base64) && JSON_START.test(Buffer.from(base64.slice(0, 8), "base64").toString("utf8"));
}

// A form decodes `+` as a space, and some libraries leave base64's `+` unescaped.
const asBase64 = (value: string) => value.replace(/[\r\n\t]/g, "").replaceAll(" ", "+");

/**
 * The JSON object or array a decoded value holds, as it is or as base64, which may be split into lines; undefined
 * when it holds neither.
 */
export function jsonInValue(value: string): JsonInValue | undefined {
  if (JSON_START.test(value))
    return parseJson(value) === undefined ? undefined : { text: value, isBase64: false };
  const base64 = asBase64(value);
  if (!BASE64.test(base64)) return undefined;
  const text = Buffer.from(base64, "base64").toString("utf8");
  return JSON_START.test(text) && parseJson(text) !== undefined ? { text, isBase64: true } : undefined;
}
