import { describe, expect, it } from "vitest";
import { resolveName, screenTitle, targetOf } from "../src/steps/target.js";
import { app, button, element } from "./helpers/screens.js";

const startPlaying = button(["Start playing"], "sheet-primary");
const deck = element(
  "text",
  { label: "Deck, 64 left", id: "pile-stock" },
  [85, 316, 99, 176],
  [element("text", { label: "Deck" }), element("text", { label: "64 left" })],
);

describe("a screen's title", () => {
  it("is its only navigation bar's name, and none with two", () => {
    expect(screenTitle([app([element("navigationBar", { label: "Tables" })])])).toBe("Tables");
    const two = [app([element("navigationBar", { label: "A" }), element("navigationBar", { label: "B" })])];
    expect(screenTitle(two)).toBeUndefined();
    expect(screenTitle([app([startPlaying])])).toBeUndefined();
  });
});

describe("pointing at an element while recording", () => {
  it("takes a label, an id or the name a control reads as", () => {
    const screen = [app([deck, startPlaying])];
    expect(resolveName(screen, "Deck")).toEqual({ kind: "found", element: deck });
    expect(resolveName(screen, "pile-stock")).toEqual({ kind: "found", element: deck });
    expect(resolveName(screen, "Start playing")).toEqual({ kind: "found", element: startPlaying });
  });

  it("never names the app itself, even when it shares the name", () => {
    const cards = button(["Cards"]);
    expect(resolveName([app([cards])], "Cards")).toEqual({ kind: "found", element: cards });
  });

  it("calls a name on several elements ambiguous, and passes over look-alikes", () => {
    const screen = [app([button(["Join"]), button(["Join"]), button(["Join now"]), button(["join"])])];
    expect(resolveName(screen, "Join")).toEqual({ kind: "ambiguous", count: 2 });
    expect(resolveName(screen, "Join n")).toEqual({ kind: "missing" });
  });

  it("saves the role, the name it reads as, the id and the screen, never a position", () => {
    expect(targetOf(deck, "Game")).toEqual({ role: "text", label: "Deck", id: "pile-stock", screen: "Game" });
    expect(targetOf(element("button", { id: "close" }), undefined)).toEqual({ role: "button", id: "close" });
  });
});
