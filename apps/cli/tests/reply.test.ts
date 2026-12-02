import { describe, expect, it } from "vitest";
import { HELP, reply } from "../src/reply.js";

const VERSION = "1.2.3";

describe("reply", () => {
  it.each([[[]], [["--help"]], [["-h"]], [["logs", "--help"]], [["run", "TASK-1", "-h"]]])(
    "shows the help for %j",
    (args) => {
      expect(reply(args, VERSION)).toEqual({ ok: true, text: HELP });
    },
  );

  it.each([[["--version"]], [["-v"]]])("shows the version for %j", (args) => {
    expect(reply(args, VERSION)).toEqual({ ok: true, text: VERSION });
  });

  it.each([[["record"]], [["--version", "now"]]])("refuses %j", (args) => {
    expect(reply(args, VERSION)).toEqual({
      ok: false,
      error: `Unknown arguments: ${args.join(" ")}. Run replay --help to see the options.`,
    });
  });
});
