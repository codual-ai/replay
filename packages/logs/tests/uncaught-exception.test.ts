import { describe, expect, it } from "vitest";
import { reasonIn } from "../src/crash/uncaught-exception.js";

const terminating = (name: string, reason: string) =>
  `*** Terminating app due to uncaught exception '${name}', reason: '${reason}'\n*** First throw call stack:\n(\n\t0   CoreFoundation\n)`;

describe("an uncaught exception's reason", () => {
  it("is the reason's first line, without the quote that ends it", () => {
    const message = terminating(
      "NSRangeException",
      "*** -[__NSArrayM objectAtIndex:]: index 5 beyond bounds [0 .. 2]",
    );
    expect(reasonIn(message)).toBe("*** -[__NSArrayM objectAtIndex:]: index 5 beyond bounds [0 .. 2]");
  });

  it("leaves out a JavaScript error's stack", () => {
    const message = terminating(
      "RCTFatalException: Unhandled JS Exception: Error: boom",
      "Error: boom, stack:\nonPress@1:200\nanonymous@1:100",
    );
    expect(reasonIn(message)).toBe("Error: boom");
  });

  it("keeps quotes inside the reason, and a native reason's own ending", () => {
    expect(reasonIn(terminating("NSInvalidArgumentException", "can't add 'nil'"))).toBe("can't add 'nil'");
    expect(reasonIn(terminating("E", "can't add 'nil'\nto the list"))).toBe("can't add 'nil'");
    expect(reasonIn(terminating("E", "Bad header, stack:"))).toBe("Bad header, stack:");
  });

  it("finds the reason after an exception name that holds the same words", () => {
    const name = "Unhandled JS Exception: Error: bad input, reason: 'x'";
    expect(reasonIn(terminating(name, "Error: bad input, stack:\nonPress@1:200"))).toBe("Error: bad input");
  });

  it("reads a reason with no stack after it to its closing quote, and none from a message cut short", () => {
    const start = "*** Terminating app due to uncaught exception 'E', reason: ";
    expect(reasonIn(`${start}'no stack after it'  \n`)).toBe("no stack after it");
    expect(reasonIn(`${start}'cut before its quote`)).toBeUndefined();
  });

  it("hides home folders, and is undefined for no reason or an empty one", () => {
    expect(reasonIn(terminating("E", "No file at /Users/maya/Shop/data.json"))).toBe(
      "No file at ~/Shop/data.json",
    );
    expect(reasonIn("*** Terminating app due to uncaught exception 'E'")).toBeUndefined();
    expect(reasonIn(terminating("E", " "))).toBeUndefined();
  });
});
