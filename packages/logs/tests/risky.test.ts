import { describe, expect, it } from "vitest";
import { riskyPhrase } from "../src/steps/risky.js";
import { app, button, element } from "./helpers/screens.js";

describe("risky elements", () => {
  it("finds a risky word in the label, the id or the text inside the control", () => {
    expect(riskyPhrase(button(["Delete table"]), [])).toBe("delete");
    expect(riskyPhrase(element("button", { id: "removeRow" }), [])).toBe("remove");
    expect(riskyPhrase(button(["Account", "Sign out"]), [])).toBe("sign out");
    expect(riskyPhrase(button(["Pay now"], "primary"), [])).toBe("pay");
  });

  it("passes over words that only hold a risky word", () => {
    for (const label of ["Payment history", "Removal notes", "Sender", "Undeleted", "Signoff", "Resetting"])
      expect(riskyPhrase(button([label]), [])).toBeUndefined();
  });

  it("finds a risky word on the control holding a safe text, but not on the app", () => {
    const label = element("text", { label: "Continue", id: "continue-label" });
    const holder = element("button", { label: "Delete account" }, [0, 0, 100, 40], [label]);
    expect(riskyPhrase(label, [app([holder]), holder])).toBe("delete");
    expect(riskyPhrase(label, [element("application", { label: "Send It" })])).toBeUndefined();
  });

  it("reads the whole control holding a safe text, but only a container's own name", () => {
    const label = element("text", { label: "Continue", id: "continue-label" });
    const control = element(
      "button",
      {},
      [0, 0, 100, 40],
      [label, element("text", { label: "Delete account" })],
    );
    expect(riskyPhrase(label, [app([control]), control])).toBe("delete");
    const list = element(
      "scrollView",
      {},
      [0, 0, 393, 852],
      [label, element("text", { label: "Send the code" })],
    );
    expect(riskyPhrase(label, [app([list]), list])).toBeUndefined();
  });

  it("doesn't join two names into a phrase", () => {
    expect(riskyPhrase(element("button", { label: "Sign", id: "out" }), [])).toBeUndefined();
  });
});
