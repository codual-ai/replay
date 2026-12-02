import { allElements, type ScreenElement } from "@codual/runner";
import type { Step } from "./step-file.js";
import { resolveTarget } from "./target.js";

/** Replay never types or saves text where a password may go. */
export const PASSWORD_FIELD_REFUSAL =
  "That's a password field, and Replay never types or saves passwords. Send password (start_sign_in over MCP) and sign in on the simulator yourself.";

/** What the person does at a password step, while recording and on every replay. */
export const SIGN_IN_PROMPT =
  "Sign in on the simulator yourself: the password, submit, and any code it asks for. Then press Enter here to continue.";

const PASSWORD_ROLE = "secureTextField";
const TEXT_FIELD_ROLES: ReadonlySet<string> = new Set(["textField", "textView", "searchField"]);
/** Return or tab moves focus to the next field, so typing them could reach a password field. */
const FIELD_HOP = /[\n\r\t]/;

/** A secure text field, known by its element type alone, whatever its label says. */
export const isPasswordField = ({ role }: { role: string }) => role === PASSWORD_ROLE;

/** Text typed straight after tapping a plain text field, so it can't be going into a password field. */
function isAfterPlainField(
  previous: Step | undefined,
  text: string,
): previous is Extract<Step, { action: "tap" }> {
  return previous?.action === "tap" && TEXT_FIELD_ROLES.has(previous.target.role) && !FIELD_HOP.test(text);
}

/**
 * Whether text may be typed and saved as written: never into a password field just tapped, and, while one is on
 * screen, only straight after tapping a plain text field still on this screen.
 */
export function mayTypeText(
  elements: readonly ScreenElement[],
  previous: Step | undefined,
  text: string,
): boolean {
  if (previous?.action === "tap" && isPasswordField(previous.target)) return false;
  if (!allElements(elements).some(isPasswordField)) return true;
  if (!isAfterPlainField(previous, text)) return false;
  const found = resolveTarget(elements, previous.target);
  return found.kind === "found" && !isPasswordField(found.element);
}

/** Saved text as shown while replaying: hidden unless it plainly went into a plain text field, as older steps may hold
 * a password. */
export const shownText = (previous: Step | undefined, text: string) =>
  isAfterPlainField(previous, text) ? JSON.stringify(text) : "text that may be a password";
