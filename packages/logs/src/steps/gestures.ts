import { centerOf, type Point, type ScreenElement } from "@codual/runner";
import type { AppScreen } from "../app-screen.js";
import type { Direction } from "./step-file.js";

/** How far a swipe drags, as a share of the element's width or height. */
const SWIPE_SHARE = 0.4;

const tapOn = (screen: AppScreen, element: ScreenElement) => {
  const { x, y } = centerOf(element);
  return screen.tap(x, y);
};

/** Swipes across the middle of the element, toward `direction`: `up` drags the finger up. */
function swipeOn(screen: AppScreen, element: ScreenElement, direction: Direction): Promise<void> {
  const center = centerOf(element);
  const [, , width, height] = element.frame;
  const half = { x: (width * SWIPE_SHARE) / 2, y: (height * SWIPE_SHARE) / 2 };
  const toward: Record<Direction, Point> = {
    up: { x: 0, y: -half.y },
    down: { x: 0, y: half.y },
    left: { x: -half.x, y: 0 },
    right: { x: half.x, y: 0 },
  };
  const { x, y } = toward[direction];
  return screen.swipe({ x: center.x - x, y: center.y - y }, { x: center.x + x, y: center.y + y });
}

/** The whole screen, as the outermost element read; fails when nothing is on screen. */
function wholeScreen(elements: readonly ScreenElement[]): ScreenElement {
  const [root] = elements;
  if (root === undefined) throw new Error("Nothing is on screen to swipe.");
  return root;
}

export { swipeOn, tapOn, wholeScreen };
