import { allElements, elementName, type ScreenElement } from "@codual/runner";
import type { Target } from "./step-file.js";

/** Where a step's element stands on the screen just read; only `found` is ever acted on. */
export type Resolution =
  | { kind: "found"; element: ScreenElement }
  | { kind: "missing" }
  | { kind: "ambiguous"; count: number }
  | { kind: "other-screen"; title: string | undefined };

/** The title of the screen: its navigation bar's name, when it has exactly one; none otherwise. */
export function screenTitle(elements: readonly ScreenElement[]): string | undefined {
  const bars = allElements(elements).filter((element) => element.role === "navigationBar");
  const [only, ...others] = bars;
  if (only === undefined || others.length > 0) return undefined;
  return labelName(only) ?? only.id;
}

/** How the element would be pointed at again: its role, label and id, and the screen's title. */
export function targetOf(element: ScreenElement, title: string | undefined): Target {
  const label = labelName(element);
  return {
    role: element.role,
    ...(label === undefined ? {} : { label }),
    ...(element.id === undefined ? {} : { id: element.id }),
    ...(title === undefined ? {} : { screen: title }),
  };
}

/** The one element matching every part the target names, exactly; a match inside a match counts as that one. */
export function resolveTarget(elements: readonly ScreenElement[], target: Target): Resolution {
  if (target.screen !== undefined) {
    const title = screenTitle(elements);
    if (title !== target.screen) return { kind: "other-screen", title };
  }
  return onlyOne(
    outermost(
      elements,
      (element) =>
        element.role === target.role &&
        (target.id === undefined || element.id === target.id) &&
        (target.label === undefined || labelName(element) === target.label),
    ),
  );
}

/** The one element a person named, by its id, its label or the name it reads as. */
export function resolveName(elements: readonly ScreenElement[], name: string): Resolution {
  return onlyOne(
    outermost(
      elements,
      (element) => element.id === name || element.label === name || labelName(element) === name,
    ),
  );
}

/** How the target reads in a message: its label, else its id. */
export const targetText = (target: Target) => `"${target.label ?? `#${target.id ?? ""}`}"`;

/** The element's name from its label, as the runner reads it; none when it has no label. */
const labelName = (element: ScreenElement) =>
  element.label === undefined ? undefined : elementName(element);

/** The app and its window hold everything, so naming them would tap the middle of the screen. */
const WHOLE_SCREEN_ROLES: ReadonlySet<string> = new Set(["application", "window"]);

function outermost(
  elements: readonly ScreenElement[],
  isMatch: (element: ScreenElement) => boolean,
): ScreenElement[] {
  return elements.flatMap((element) =>
    isMatch(element) && !WHOLE_SCREEN_ROLES.has(element.role)
      ? [element]
      : outermost(element.children, isMatch),
  );
}

function onlyOne(matches: readonly ScreenElement[]): Resolution {
  const [only, ...others] = matches;
  if (only === undefined) return { kind: "missing" };
  if (others.length > 0) return { kind: "ambiguous", count: matches.length };
  return { kind: "found", element: only };
}

/** The elements holding `element` on the screen, outermost first; none when it isn't on it. */
export const holdersOf = (elements: readonly ScreenElement[], element: ScreenElement): ScreenElement[] =>
  pathTo(elements, element) ?? [];

/** The elements from the top down to `element`, without it; undefined when it isn't among them. */
function pathTo(elements: readonly ScreenElement[], element: ScreenElement): ScreenElement[] | undefined {
  for (const candidate of elements) {
    if (candidate === element) return [];
    const inside = pathTo(candidate.children, element);
    if (inside !== undefined) return [candidate, ...inside];
  }
  return undefined;
}
