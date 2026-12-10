import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fieldKindWith } from "../src/network/personal-names.js";
import { redactEntry } from "../src/network/redact-entry.js";
import { readSettings } from "../src/settings/project-settings.js";
import { tempFolder } from "./helpers/fake-tools.js";

async function folderWith(settings: string): Promise<string> {
  const folder = await tempFolder();
  await writeFile(path.join(folder, "replay.json"), settings);
  return folder;
}

describe("replay.json", () => {
  it("sets nothing when there is no file", async () => {
    expect(await readSettings(await tempFolder())).toEqual({});
  });

  it("reads network and hideFields", async () => {
    const folder = await folderWith('{ "network": false, "hideFields": ["cust_ref", "loyalty.number"] }');
    expect(await readSettings(folder)).toEqual({
      network: false,
      hideFields: ["cust_ref", "loyalty.number"],
    });
  });

  it("reads the folder that holds the iOS project, and refuses one outside the app's folder", async () => {
    for (const folder of ["ios/App", "iOS App", "apps/mobile/ios/App/Shop"])
      expect(await readSettings(await folderWith(JSON.stringify({ iosFolder: folder })))).toEqual({
        iosFolder: folder,
      });
    for (const folder of ["../other", "/tmp/app", "ios/../..", ".", "", "ios/", "ios\u0000App"])
      await expect(readSettings(await folderWith(JSON.stringify({ iosFolder: folder })))).rejects.toThrow(
        "- iosFolder: has to be a folder inside the app's folder, such as iosApp or ios/App",
      );
  });

  it("names each bad field, and the line of JSON that isn't valid", async () => {
    await expect(readSettings(await folderWith('{ "network": "no" }'))).rejects.toThrow(
      "replay.json isn't valid:\n- network: Invalid input: expected boolean, received string",
    );
    await expect(readSettings(await folderWith('{ "hideFields": ["ok", "not a name"] }'))).rejects.toThrow(
      "- hideFields.1: has to be a field name: up to 64 letters, digits, _, - or .",
    );
    await expect(readSettings(await folderWith('{ "hideFields": ["---"] }'))).rejects.toThrow(
      "- hideFields.0: has to hold a letter or digit",
    );
    const many = JSON.stringify({ hideFields: Array.from({ length: 101 }, (_, index) => `f${index}`) });
    await expect(readSettings(await folderWith(many))).rejects.toThrow(
      "- hideFields: lists more than 100 fields",
    );
    await expect(readSettings(await folderWith(" ".repeat(70_000)))).rejects.toThrow(
      "replay.json is too big",
    );
    await expect(readSettings(await folderWith('{ "netwrok": false }'))).rejects.toThrow(
      "- (top level): has a field it doesn't know: netwrok",
    );
    await expect(readSettings(await folderWith('{\n  "network": false,\n}'))).rejects.toThrow(
      "replay.json isn't valid JSON (line 3).",
    );
  });
});

describe("the project's own fields to hide", () => {
  it("match by word parts, as the built-in names do", () => {
    const kindOf = fieldKindWith(["cust_ref"]);
    for (const name of ["cust_ref", "custRef", "X-Cust-Ref", "order_cust_ref"])
      expect(kindOf(name), name).toBe("personal");
    for (const name of ["cust_ref_count", "ref", "customer_ref"])
      expect(kindOf(name), name).not.toBe("personal");
    expect(kindOf("email")).toBe("personal");
    expect(kindOf(`${"x".repeat(120)}_cust_ref`)).toBe("personal");
  });

  it("are hidden in the address, headers and body of a saved request", () => {
    const saved = redactEntry(
      {
        startedAt: 1,
        durationMs: 2,
        method: "POST",
        url: "https://shop.example/orders?custRef=C-77&n=2",
        request: {
          headers: { "X-Cust-Ref": "C-77" },
          body: { kind: "text", text: '{"cust_ref":"C-77","total":3}', bytes: 29, truncated: false },
        },
        outcome: { kind: "response", status: 200, headers: {} },
      },
      [],
      ["cust_ref"],
    );
    expect(saved.url).toBe("https://shop.example/orders?custRef=[hidden]&n=2");
    expect(saved.request.headers).toEqual({ "X-Cust-Ref": "[hidden]" });
    expect(saved.request.body).toMatchObject({ text: '{"cust_ref":"[hidden]","total":3}' });
  });
});
