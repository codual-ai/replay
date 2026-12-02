import type { ScreenElement } from "@codual/runner";

type Frame = readonly [number, number, number, number];

/** A screen element as the runner reads it, at `frame`. */
export const element = (
  role: string,
  names: { label?: string; id?: string },
  frame: Frame = [0, 0, 100, 40],
  children: readonly ScreenElement[] = [],
): ScreenElement => ({ role, ...names, frame, children });

/** A button whose label joins its texts, as SwiftUI reads one: `"Create a table, You get a code."`. */
export const button = (texts: readonly string[], id?: string, frame: Frame = [20, 200, 300, 60]) =>
  element(
    "button",
    { label: texts.join(", "), ...(id === undefined ? {} : { id }) },
    frame,
    texts.map((text) => element("text", { label: text }, frame)),
  );

/** The app's root, holding the screen's elements. */
export const app = (children: readonly ScreenElement[]) =>
  element("application", { label: "Cards" }, [0, 0, 393, 852], children);

/** The UI-test helper's raw element types, for the fake helper's screens. */
const HELPER_TYPES: Record<string, number> = {
  application: 2,
  button: 9,
  text: 48,
  textField: 49,
  secureTextField: 50,
  navigationBar: 21,
};

/** The element as the UI-test helper sends it, for the fake helper. */
export const helperElement = (screen: ScreenElement): unknown => ({
  type: HELPER_TYPES[screen.role] ?? 1,
  label: screen.label ?? "",
  identifier: screen.id ?? "",
  frame: screen.frame,
  children: screen.children.map(helperElement),
});
