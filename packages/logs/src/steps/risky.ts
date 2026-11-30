import { allElements, type ScreenElement } from "@codual/runner";

/** Words and phrases that mark a tap that loses data, spends money, sends something or ends a session. */
const RISKY_PHRASES: readonly string[] = [
  "delete",
  "remove",
  "erase",
  "reset",
  "pay",
  "purchase",
  "buy",
  "checkout",
  "subscribe",
  "unsubscribe",
  "send",
  "transfer",
  "sign out",
  "log out",
  "logout",
  "signout",
  "deactivate",
];
const CAMEL_CASE_BOUNDARY = /(\p{Ll})(\p{Lu})/gu;
const NOT_A_WORD = /[^\p{L}\p{N}]+/u;

/**
 * The risky phrase in the element, anything inside it (a button's own text counts) or anything holding it (a tap on
 * a text lands on its button), matched as whole words, so "Payment history" or "Removal" are not "pay" or
 * "remove". The app itself is passed over: its name holds every element. Undefined when there is none.
 */
export function riskyPhrase(element: ScreenElement, holders: readonly ScreenElement[]): string | undefined {
  const held = holders.filter((holder) => holder.role !== "application");
  const names = [...allElements([element]), ...held].flatMap((each) => [each.label, each.id]);
  const spaced = names.flatMap((name) => (name === undefined ? [] : [spacedWords(name)]));
  return RISKY_PHRASES.find((phrase) => spaced.some((words) => words.includes(` ${phrase} `)));
}

/** The name's words, lowercase, between single spaces and with one at each end: `deleteRow` is ` delete row `. */
function spacedWords(name: string): string {
  const words = name.replace(CAMEL_CASE_BOUNDARY, "$1 $2").toLowerCase().split(NOT_A_WORD);
  return ` ${words.filter((word) => word !== "").join(" ")} `;
}
