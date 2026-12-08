import { isIPv4, isIPv6 } from "node:net";

export const HIDDEN_MARK = "[hidden]";
export const SECRET_MARK = "[secret]";

/** `name@example.com`, with its `@` plain or written `%40`; each part is bounded, so long text reads fast. */
const EMAIL = /(?<![\w.%+-])[\w.%+-]{1,64}(?:@|%40)[a-z\d-]{1,63}(?:\.[a-z\d-]{1,63}){0,8}\.[a-z]{2,24}/gi;
/** An image's scale in its file name, such as `icon@2x.png`, which reads like an email address. */
const IMAGE_SCALE = /@\dx\./i;
/** A number starting with `+` and a country code, its 8 to 15 digits maybe split by spaces, dashes, dots or brackets. */
const INTERNATIONAL_PHONE = /(?<![\w+])\+\d[\d\s().-]{6,20}\d(?!\d)/g;
const PHONE_DIGITS = { min: 8, max: 15 };
/**
 * A ten-digit number written `555-123-4567`, `555 123 4567` or `(555) 123-4567`, maybe after `1-`: separators are
 * required.
 */
const LOCAL_PHONE = /(?<!\w|\d[.-])(?:1[\s.-])?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\w|[.-]\d)/g;
/** Four numbers joined by dots, checked as an IPv4 address after. */
const IPV4_CANDIDATE = /(?<!\w|\d\.)\d{1,3}(?:\.\d{1,3}){3}(?!\w|\.\d)/g;
/** Up to 39 hex digits and colons, as long as an IPv6 address gets, checked as one after. */
const IPV6_CANDIDATE = /(?<![\w:])[\da-f:]{2,39}(?![\w:])/gi;

/** The text with email addresses written as `[hidden]`. */
export const hideEmails = (text: string) =>
  text.replace(EMAIL, (found) => (IMAGE_SCALE.test(found) ? found : HIDDEN_MARK));

/** The text with email addresses, phone numbers and IP addresses written as `[hidden]`. */
export function hidePersonalText(text: string): string {
  return hideEmails(text)
    .replace(INTERNATIONAL_PHONE, (found) => (isPhoneLength(found) ? HIDDEN_MARK : found))
    .replace(LOCAL_PHONE, HIDDEN_MARK)
    .replace(IPV4_CANDIDATE, (found) => (isIPv4(found) ? HIDDEN_MARK : found))
    .replace(IPV6_CANDIDATE, (found) => (isIpv6Address(found) ? HIDDEN_MARK : found));
}

function isPhoneLength(found: string): boolean {
  const digits = found.replace(/\D/g, "").length;
  return digits >= PHONE_DIGITS.min && digits <= PHONE_DIGITS.max;
}

/**
 * A group of three or more hex digits is required, so `a::b` in code and `12:30:45` in a time are passed over; so
 * are short ones such as `::1`, which name this device rather than a person's.
 */
const isIpv6Address = (found: string) => isIPv6(found) && found.split(":").some((group) => group.length >= 3);
