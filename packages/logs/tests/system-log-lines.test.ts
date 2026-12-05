import { describe, expect, it } from "vitest";
import { lastSystemLogLines, type SystemLogRequest } from "../src/crash/index.js";
import { FIXTURE_CRASH, logFixture } from "./helpers/crash-reports.js";
import { fakeTools } from "./helpers/fake-tools.js";

const request: SystemLogRequest = {
  udid: "SIM-1",
  pid: FIXTURE_CRASH.pid,
  launchedAt: Date.parse("2026-11-29T19:59:50.400Z"),
  exitedAt: Date.parse("2026-11-29T20:00:10.200Z"),
};
const logShow = ["xcrun", "simctl", "spawn", request.udid, "log", "show"];

/** Answers the system log query with the fixture: the app's own lines among others' and a closing count. */
const logShows = async () => fakeTools([{ call: logShow, stdout: await logFixture("app-system-log") }]);

describe("reading an ended app's last system log lines", () => {
  it("gives the app's own lines, oldest first, with home folders hidden", async () => {
    const calls = await logShows();
    expect(await lastSystemLogLines(request)).toEqual([
      "loading cart 1",
      "cart has 3 items",
      "price missing for <private> in ~/Shop/prices.json",
      "legacy os_log line",
      "GET /cart failed",
      "Swift/ContiguousArrayBuffer.swift:690: Fatal error: Index out of range",
    ]);
    expect(await calls()).toEqual([
      [
        ...logShow,
        ...["--style", "ndjson", "--info", "--debug", "--start", "@1795982390", "--end", "@1795982411"],
        "--predicate",
        'processIdentifier == 4242 AND (senderImagePath CONTAINS ".app/" OR ' +
          'senderImagePath ENDSWITH "/Foundation.framework/Foundation" OR senderImagePath ENDSWITH "/libswiftCore.dylib")',
      ],
    ]);
  });

  it("keeps only the last lines past the limit", async () => {
    await logShows();
    expect(await lastSystemLogLines({ ...request, limit: 2 })).toEqual([
      "GET /cart failed",
      "Swift/ContiguousArrayBuffer.swift:690: Fatal error: Index out of range",
    ]);
  });

  it("finds the app's lines among more than 1,000 of others'", async () => {
    const [appLine = "", frameworkLine = ""] = (await logFixture("app-system-log")).split("\n");
    const stdout = [appLine, ...Array<string>(1_001).fill(frameworkLine)].join("\n");
    await fakeTools([{ call: logShow, stdout }]);
    expect(await lastSystemLogLines(request)).toEqual(["loading cart 1"]);
  });

  it("gives no lines when the log can't be read", async () => {
    await fakeTools([{ call: logShow, stderr: "Unable to open the log.", exitCode: 1 }]);
    expect(await lastSystemLogLines(request)).toEqual([]);
  });

  it("rejects a request that would put syntax in the query or ends before it starts", async () => {
    const invalid = (field: string) => `The system log can't be read: the request's ${field} isn't valid.`;
    await expect(lastSystemLogLines({ ...request, pid: 0 })).rejects.toThrow(invalid("pid"));
    await expect(lastSystemLogLines({ ...request, udid: "SIM; rm" })).rejects.toThrow(invalid("udid"));
    await expect(lastSystemLogLines({ ...request, limit: 1.5 })).rejects.toThrow(invalid("limit"));
    await expect(lastSystemLogLines({ ...request, exitedAt: request.launchedAt - 1 })).rejects.toThrow(
      invalid("exitedAt"),
    );
  });
});
