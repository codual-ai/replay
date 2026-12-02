import { checkTyping, isPasswordField, type ScreenElement, type TypingRefusal } from "@codual/runner";
import type { Step } from "./step-file.js";
import { resolveTarget } from "./target.js";

/** Why text is refused while recording, and what to do instead. */
export const TYPING_REFUSALS: Readonly<Record<TypingRefusal, string>> = {
  "password-field":
    "That's a password field, and Replay never types or saves passwords. Send password (start_sign_in over MCP) and sign in on the simulator yourself.",
  "field-hop":
    "A return or tab moves on to the next field, which may be a password field, and Replay never types passwords. Type each field's text on its own, and leave out the return or tab.",
};

/** What the person does at a password step, while recording and on every replay. */
export const SIGN_IN_PROMPT = "Sign in on the simulator. When you're fully signed in, press Enter.";

/**
 * Why text may not be typed and saved as written; undefined when it may. Never into a password field just tapped,
 * never with text after a return or tab, and, while a password field is on screen, only straight after tapping a
 * plain text field still on this screen.
 */
export function typingRefusal(
  elements: readonly ScreenElement[],
  previous: Step | undefined,
  text: string,
): TypingRefusal | undefined {
  if (previous?.action !== "tap") return checkTyping(text, elements);
  // The saved target says what was tapped even once the field itself has gone.
  if (isPasswordField(previous.target)) return "password-field";
  const tapped = resolveTarget(elements, previous.target);
  return checkTyping(text, elements, tapped.kind === "found" ? { into: tapped.element } : {});
}

const HIDDEN_TEXT = "text that may be a password";
const PASSWORD_FIELD: ScreenElement = { role: "secureTextField", frame: [0, 0, 0, 0], children: [] };

/**
 * Saved text as shown while replaying, before the screen is read: hidden unless it could be typed even beside a
 * password field, as older steps may hold a password.
 */
export function shownText(previous: Step | undefined, text: string): string {
  if (previous?.action !== "tap") return HIDDEN_TEXT;
  const tapped: ScreenElement = { ...PASSWORD_FIELD, role: previous.target.role };
  const refusal = checkTyping(text, [tapped, PASSWORD_FIELD], { into: tapped });
  return refusal === undefined ? JSON.stringify(text) : HIDDEN_TEXT;
}
