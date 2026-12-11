import { describe, expect, it } from "vitest";
import { HELP, reply } from "../../src/cli/reply.js";

const VERSION = "1.2.3";

describe("reply", () => {
  it.each([[[]], [["--help"]], [["-h"]], [["logs", "--help"]], [["run", "TASK-1", "-h"]]])(
    "shows the help for %j",
    (args) => {
      expect(reply(args, VERSION)).toEqual({ ok: true, text: HELP });
    },
  );

  it("says events come from requests and log lines, and what a line shows", () => {
    expect(HELP).toContain("read from its requests and log lines");
    expect(HELP).toContain("a line shows the app called its tracking code, not that the event was sent");
  });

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
