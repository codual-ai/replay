import { describe, expect, it } from "vitest";
import { hideInJson } from "../src/network/hide-in-json.js";
import { CUT_VALUE_NOTE, hidePersonalBody, hidePersonalUrl } from "../src/network/hide-personal-data.js";
import type { NetworkEntry } from "../src/network/network-entry.js";
import { fieldKind } from "../src/network/personal-names.js";
import { redactEntry } from "../src/network/redact-entry.js";

const WHOLE = { isCut: false };

describe("fields named for a secret", () => {
  it("are secret when a part names a password or secret, or the last part a token, key or signature", () => {
    const secret = [
      "password",
      "newPassword",
      "password_confirmation",
      "passwd",
      "client_secret",
      "secretAnswer",
    ];
    const more = ["access_token", "refreshToken", "id_token", "api_key", "apiKey", "X-Api-Key", "privateKey"];
    const headers = ["Authorization", "Proxy-Authorization", "Cookie", "Set-Cookie", "X-Request-Signature"];
    const plural = ["passwords", "access_tokens", "api_keys", "client_secrets"];
    for (const name of [...secret, ...more, ...headers, ...plural, "credentials"])
      expect(fieldKind(name), name).toBe("secret");
  });

  it("leave counts and other names that only hold such a word", () => {
    for (const name of [
      "token_count",
      "tokens",
      "keys",
      "password_reset_count",
      "cookie_enabled",
      "passwordStrength",
      "tokens_used",
      "tokenExpiresAt",
      "key_code",
      "keyboard",
      "monkey",
      "token_type",
    ])
      expect(fieldKind(name), name).not.toBe("secret");
  });

  it("are written as [secret] in JSON bodies, forms and addresses, inside and out", () => {
    const json =
      '{"email":"m@x.io","password":"hunter2","auth":{"refresh_token":"r-1","expires":3600},"n":1}';
    expect(JSON.parse(hidePersonalBody(json, WHOLE).text)).toEqual({
      email: "[hidden]",
      password: "[secret]",
      auth: { refresh_token: "[secret]", expires: 3600 },
      n: 1,
    });
    expect(JSON.parse(hidePersonalBody('{"credentials":{"user":"maya","pin":1234}}', WHOLE).text)).toEqual({
      credentials: { "[secret]": "[secret]", "[secret] 2": "[secret]" },
    });
    expect(
      hidePersonalBody("grant_type=password&username=maya&password=hunter2&client_secret=s3", WHOLE).text,
    ).toBe("grant_type=password&username=[hidden]&password=[secret]&client_secret=[secret]");
    expect(hidePersonalUrl("https://api.example/v1/items?api_key=abc123&access_token=t0k&page=2")).toBe(
      "https://api.example/v1/items?api_key=[secret]&access_token=[secret]&page=2",
    );
    expect(hidePersonalBody("user%5Bpassword%5D=hunter2&auth[access_token]=abc&n=1", WHOLE).text).toBe(
      "user%5Bpassword%5D=[secret]&auth[access_token]=[secret]&n=1",
    );
  });

  it("are found in forms with a trailing &, a bare name, or indexed names", () => {
    expect(hidePersonalBody("username=maya&password=hunter2&", WHOLE).text).toBe(
      "username=[hidden]&password=[secret]&",
    );
    expect(hidePersonalBody("password=hunter2&debug", WHOLE).text).toBe("password=[secret]&debug");
    expect(hidePersonalBody("access_token[0]=abc&user_id[0]=u-1&tags[0]=new", WHOLE).text).toBe(
      "access_token[0]=[secret]&user_id[0]=[hidden]&tags[0]=new",
    );
  });

  it("are found anywhere on a bracketed form name's path", () => {
    expect(
      hidePersonalBody("access_tokens[primary]=abc&api_keys[production]=xyz&user[plan]=pro&cart[n]=2", WHOLE)
        .text,
    ).toBe("access_tokens[primary]=[secret]&api_keys[production]=[secret]&user[plan]=[hidden]&cart[n]=2");
  });

  it("are found in multipart forms by each part's name", () => {
    const part = (name: string, value: string) =>
      `--b0undary\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const body = `${part("username", "maya")}${part("password", "hunter2")}${part("note", "hi m@x.io")}--b0undary--\r\n`;
    expect(hidePersonalBody(body, WHOLE).text).toBe(
      `${part("username", "[hidden]")}${part("password", "[secret]")}${part("note", "hi [hidden]")}--b0undary--\r\n`,
    );
  });

  it("are hidden inside a multipart part holding JSON, and in its headers", () => {
    const body = [
      "--b0undary",
      'Content-Disposition: form-data; name="data"',
      "Content-Type: application/json",
      "",
      '{"password":"hunter2","device_id":"d-1","n":1}',
      "--b0undary",
      'Content-Disposition: form-data; name="file"; filename="maya@example.com.txt"',
      "",
      "plain",
      "--b0undary--",
    ].join("\r\n");
    const hidden = hidePersonalBody(body, WHOLE).text;
    expect(hidden).toContain('{"password":"[secret]","device_id":"[hidden]","n":1}');
    expect(hidden).toContain('filename="[hidden]"');
    expect(hidden).not.toMatch(/hunter2|maya@|d-1/);
  });

  it("read a part as JSON only when it is JSON, or a cut part that starts as JSON", () => {
    const part = (name: string, value: string, end = "\r\n--b0undary--") =>
      `--b0undary\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}${end}`;
    expect(
      hidePersonalBody(part("log", "[INFO] contact maya@example.com from 203.0.113.42"), WHOLE).text,
    ).toBe(part("log", "[INFO] contact [hidden] from [hidden]"));
    expect(hidePersonalBody(part("data", '{"password":"hunter2","n', ""), { isCut: true }).text).toBe(
      part("data", '{"password":"[secret]","n', ""),
    );
  });

  it("read a part's name quoted or not, and never from another parameter", () => {
    const part = (disposition: string, value: string) =>
      `--b0undary\r\nContent-Disposition: form-data; ${disposition}\r\n\r\n${value}\r\n`;
    const body = `${part("name=password", "hunter2")}${part('x-name="note"; name=password', "pw2")}--b0undary--`;
    expect(hidePersonalBody(body, WHOLE).text).not.toMatch(/hunter2|pw2/);
  });

  it("split a multipart form only at a line starting with its boundary", () => {
    const body = `--b0undary\r\nContent-Disposition: form-data; name="password"\r\n\r\nfirst--b0undarysecond\r\n--b0undary--`;
    expect(hidePersonalBody(body, WHOLE).text).toBe(
      `--b0undary\r\nContent-Disposition: form-data; name="password"\r\n\r\n[secret]\r\n--b0undary--`,
    );
  });

  it("split a multipart form only where the boundary ends its line", () => {
    const body = `--b0undary\r\nContent-Disposition: form-data; name="password"\r\n\r\nfirst\r\n--b0undarySuffix\r\n--b0undary--`;
    expect(hidePersonalBody(body, WHOLE).text).toBe(
      `--b0undary\r\nContent-Disposition: form-data; name="password"\r\n\r\n[secret]\r\n--b0undary--`,
    );
  });

  it("hide a parameter name that holds personal data, even encoded", () => {
    expect(hidePersonalBody("maya%40example%2Eorg=pro&n=1", WHOLE).text).toBe("[hidden]=pro&n=1");
    expect(hidePersonalUrl("https://a.example/p?maya%40example%2Eorg=pro")).toBe(
      "https://a.example/p?[hidden]=pro",
    );
  });

  it("are hidden in a form however odd its other pairs are", () => {
    expect(hidePersonalBody("password=hunter2&=unused", WHOLE).text).toBe("password=[secret]&=unused");
  });

  it("are hidden in headers by the same rule, apart from ordinary ones", () => {
    const entry: NetworkEntry = {
      startedAt: 1,
      durationMs: 2,
      method: "GET",
      url: "https://api.example/me",
      request: { headers: { "X-Auth-Token": "t", Cookie: "s=1", Accept: "application/json" } },
      outcome: { kind: "failed", error: "offline" },
    };
    expect(redactEntry(entry, []).request.headers).toEqual({
      "X-Auth-Token": "[secret]",
      Cookie: "[secret]",
      Accept: "application/json",
    });
  });
});

describe("listed secrets", () => {
  it("are hidden after fields are, so a body stays readable as JSON", () => {
    const entry: NetworkEntry = {
      startedAt: 1,
      durationMs: 2,
      method: "POST",
      url: "https://api.example/verify",
      request: {
        headers: {},
        body: {
          kind: "text",
          text: '{"code":1234,"password":"hunter2","user_id":"u-17"}',
          bytes: 50,
          truncated: false,
        },
      },
      outcome: { kind: "failed", error: "offline" },
    };
    expect(redactEntry(entry, ["1234"]).request.body).toMatchObject({
      text: '{"code":"[secret]","password":"[secret]","user_id":"[hidden]"}',
    });
  });

  it("can't break JSON a form or multipart part holds", () => {
    const redact = (text: string) => text.replaceAll("1234", "[secret]");
    const json = '{"code":1234,"password":"hunter2","user_id":"u-17"}';
    const hidden = '{"code":"[secret]","password":"[secret]","user_id":"[hidden]"}';
    expect(hidePersonalBody(`data=${encodeURIComponent(json)}`, { isCut: false, redact }).text).toBe(
      `data=${encodeURIComponent(hidden)}`,
    );
    const part = `--b0undary\r\nContent-Disposition: form-data; name="data"\r\n\r\n${json}\r\n--b0undary--`;
    expect(hidePersonalBody(part, { isCut: false, redact }).text).toContain(hidden);
  });

  it("can't break JSON in an address, or an escape in a JSON body", () => {
    const redact = (text: string) => text.replaceAll("1234", "[secret]").replaceAll("2028", "[secret]");
    const json = '{"code":1234,"password":"hunter2","user_id":"u-17"}';
    const hidden = '{"code":"[secret]","password":"[secret]","user_id":"[hidden]"}';
    expect(hidePersonalUrl(`https://a.example/t?q=${encodeURIComponent(json)}`, undefined, redact)).toBe(
      `https://a.example/t?q=${encodeURIComponent(hidden)}`,
    );
    expect(hidePersonalBody('{"note":"\\u2028"}', { isCut: false, redact }).text).toBe('{"note":"\\u2028"}');
  });

  it("are found in a form value as written, where a + is not a space", () => {
    const redact = (text: string) => text.replaceAll("abC+def/ghi==", "[secret]");
    expect(hidePersonalBody("data=abC+def/ghi==&n=1", { isCut: false, redact }).text).toBe(
      "data=[secret]&n=1",
    );
    expect(hidePersonalBody("abC+def/ghi==", { isCut: false, redact }).text).toBe("[secret]");
  });

  it("holding a +, are found in JSON a form sends unescaped, as the form decodes it", () => {
    const entry: NetworkEntry = {
      startedAt: 1,
      durationMs: 2,
      method: "POST",
      url: "https://api.example/t",
      request: {
        headers: {},
        body: {
          kind: "text",
          text: 'data={"note":"abC+def/ghi==","password":"hunter2"}',
          bytes: 49,
          truncated: false,
        },
      },
      outcome: { kind: "failed", error: "offline" },
    };
    const text = redactEntry(entry, ["abC+def/ghi=="]).request.body;
    expect(text?.kind === "text" ? decodeURIComponent(text.text) : "").not.toMatch(/abC|hunter2/);
  });

  it("leave personal data beside them hidden too", () => {
    const redact = (text: string) => text.replaceAll("abc", "[secret]");
    expect(hidePersonalBody("q=abc%20maya%40example%2Ecom", { isCut: false, redact }).text).not.toMatch(
      /abc|maya/,
    );
  });

  it("are found whole before personal data is hidden in them", () => {
    const json = '{"message":"maya@example.org:hunter2"}';
    expect(
      hidePersonalBody(json, {
        isCut: false,
        redact: (text) => text.replaceAll("maya@example.org:hunter2", "[secret]"),
      }).text,
    ).toBe('{"message":"[secret]"}');
  });
});

describe("analytics-style names", () => {
  it("are read past a leading $, and anonymous ids are personal", () => {
    for (const name of ["$device_id", "$user_id", "$first_name", "$email", "anonymousId", "anonymous_id"])
      expect(fieldKind(name), name).toBe("personal");
    expect(fieldKind("$os")).toBe("other");
  });
});

describe("JSON keys", () => {
  it("lose personal data, each kept apart from the others, and the JSON stays valid", () => {
    const json = '{"maya@example.org":{"plan":"pro"},"sam@example.org":{"plan":"free"},"total":2}';
    expect(JSON.parse(hideInJson(json))).toEqual({
      "[hidden]": { plan: "pro" },
      "[hidden] 2": { plan: "free" },
      total: 2,
    });
  });

  it("are hidden whole under a secret field, and stay field names under a personal one", () => {
    const json = '{"credentials":{"hunter2":true,"pw":1},"user":{"plan":"pro"}}';
    expect(JSON.parse(hideInJson(json))).toEqual({
      credentials: { "[secret]": "[secret]", "[secret] 2": "[secret]" },
      user: { plan: "[hidden]" },
    });
  });

  it("are hidden whole under a secret field below a personal one", () => {
    expect(JSON.parse(hideInJson('{"user":{"access_tokens":{"token-abc123":"read"},"plan":"pro"}}'))).toEqual(
      {
        user: { access_tokens: { "[secret]": "[secret]" }, plan: "[hidden]" },
      },
    );
  });

  it("never repeat a key the object already has", () => {
    const json = '{"[hidden]":1,"maya@example.org":2,"[hidden] 2":3,"sam@example.org":4}';
    const keys = Object.keys(JSON.parse(hideInJson(json)));
    expect(new Set(keys).size).toBe(4);
    const after = '{"maya@example.org":1,"[hidden]":2}';
    expect(Object.keys(JSON.parse(hideInJson(after)))).toHaveLength(2);
  });
});

describe("a form cut at 64 KB", () => {
  const events = JSON.stringify([{ event: "open", properties: { email: "maya@example.org", n: 1 } }]);
  const base64 = Buffer.from(events).toString("base64");

  it("hides a cut value that is the form's only one", () => {
    expect(hidePersonalBody(`data=${encodeURIComponent(base64.slice(0, 40))}`, { isCut: true })).toEqual({
      text: "data=[hidden]",
      note: CUT_VALUE_NOTE,
    });
  });

  it("hides a last value that can't be read to its end whole, and says so", () => {
    const cut = `v=2&data=${encodeURIComponent(base64.slice(0, 40))}`;
    expect(hidePersonalBody(cut, { isCut: true })).toEqual({
      text: "v=2&data=[hidden]",
      note: CUT_VALUE_NOTE,
    });
    const inEscape = "v=2&data=W3siZXZlbnQiOiJvcGVu%2";
    expect(hidePersonalBody(inEscape, { isCut: true }).text).toBe("v=2&data=[hidden]");
    const plain = `v=2&data=${encodeURIComponent(events.slice(0, 30))}`;
    expect(hidePersonalBody(plain, { isCut: true })).toEqual({
      text: "v=2&data=[hidden]",
      note: CUT_VALUE_NOTE,
    });
  });

  it("hides a last value cut inside a character written as several escapes", () => {
    const json = encodeURIComponent('{"device_id":"d-1","note":"5 €');
    const cut = `v=2&data=${json.slice(0, json.lastIndexOf("%"))}`;
    expect(hidePersonalBody(cut, { isCut: true })).toEqual({
      text: "v=2&data=[hidden]",
      note: CUT_VALUE_NOTE,
    });
  });

  it("still hides the whole fields of a form cut inside its next name", () => {
    expect(hidePersonalBody("password=hunter2&email=m%40x.io&pad=aaa&nex", { isCut: true }).text).toBe(
      "password=[secret]&email=[hidden]&pad=aaa&nex",
    );
  });

  it("keeps a last value that is whole or plain text", () => {
    expect(hidePersonalBody(`v=2&data=${encodeURIComponent(base64)}`, { isCut: true }).note).toBeUndefined();
    expect(hidePersonalBody("v=2&q=hello%20there", { isCut: true })).toEqual({ text: "v=2&q=hello%20there" });
  });
});
