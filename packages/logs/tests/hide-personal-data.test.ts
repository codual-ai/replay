import { describe, expect, it } from "vitest";
import { hidePersonalBody, hidePersonalHeader, hidePersonalUrl } from "../src/network/hide-personal-data.js";
import type { NetworkEntry } from "../src/network/network-entry.js";
import { fieldKind } from "../src/network/personal-names.js";
import { hidePersonalText } from "../src/network/personal-text.js";
import { redactEntry } from "../src/network/redact-entry.js";

const WHOLE = { isCut: false };
const hiddenBody = (...args: Parameters<typeof hidePersonalBody>) => hidePersonalBody(...args).text;

describe("values that look personal", () => {
  it("hides email addresses, plain or written in an address", () => {
    expect(hidePersonalText("sent to maya.lee+shop@example.co.uk today")).toBe("sent to [hidden] today");
    expect(hidePersonalText("/invite/maya%40example.com/accept")).toBe("/invite/[hidden]/accept");
  });

  it("hides phone numbers written as phone numbers", () => {
    expect(hidePersonalText("call +1 (555) 123-4567 or +447911123456")).toBe("call [hidden] or [hidden]");
    expect(hidePersonalText("home 555-123-4567, office (555) 765.4321")).toBe(
      "home [hidden], office [hidden]",
    );
    expect(hidePersonalText("Call 415 555 2671 or 415-555-2671.")).toBe("Call [hidden] or [hidden].");
    expect(hidePersonalText("US 1-415-555-2671")).toBe("US [hidden]");
  });

  it("hides IPv4 and IPv6 addresses", () => {
    expect(hidePersonalText("from 203.0.113.42 via 2001:db8::8a2e:370:7334 and fe80::1")).toBe(
      "from [hidden] via [hidden] and [hidden]",
    );
    expect(hidePersonalText("Address 203.0.113.42.")).toBe("Address [hidden].");
  });

  it("leaves times, counts, versions, dates and plain ids alone", () => {
    const ordinary = [
      "1796473442076",
      "count=12345678",
      "version 18.6.1",
      "2026-12-05T04:24:02+01:00",
      "at 12:30:45",
      "order 5f3a9c2e-1b2d-4e5f-8a9b-0c1d2e3f4a5b",
      "std::vector and a::b",
      "icon@2x.png",
      "+1 more",
      "999.999.999.999",
    ];
    for (const text of ordinary) expect(hidePersonalText(text)).toBe(text);
  });

  it("stays fast on long text that almost matches", () => {
    const started = Date.now();
    for (const piece of ["x", "1", "a:", "+1 ", "a.", "a@", "1.", "f"]) {
      hiddenBody(piece.repeat(65_536 / piece.length), WHOLE);
      hiddenBody(`${piece.repeat(32_768 / piece.length)}g`, WHOLE);
    }
    hiddenBody(`{"${"A".repeat(65_000)}":1}`, WHOLE);
    hiddenBody("[".repeat(6_000), { isCut: true });
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe("fields named for personal data", () => {
  it("goes by the name's last word part, alone or with the part before it", () => {
    const personal = [
      "email",
      "userEmail",
      "user_id",
      "userID",
      "X-User-Id",
      "deviceId",
      "device_id",
      "adId",
    ];
    const more = [
      "advertising_id",
      "IDFA",
      "first_name",
      "lastName",
      "phone_number",
      "ip",
      "X-Real-IP",
      "user",
    ];
    const installs = ["install_id", "installId", "installation_id", "app_instance_id"];
    const distinct = ["distinct_id", "distinctId", "Distinct-Id"];
    for (const name of [...personal, ...more, ...installs, ...distinct])
      expect(fieldKind(name), name).toBe("personal");
    // A session's id lasts minutes and groups events, so it stays.
    for (const name of ["session_id", "sessionId"]) expect(fieldKind(name), name).toBe("ordinary");
    const other = ["username_length", "user_agent", "User-Agent", "traceparent", "name", "event_name", "zip"];
    for (const name of [...other, "email_verified"]) expect(fieldKind(name), name).toBe("other");
    for (const name of ["request_id", "X-Request-Id", "id", "client_id", "version"])
      expect(fieldKind(name), name).toBe("ordinary");
  });

  it("hides every value under such a field in JSON, keeping the keys and the layout", () => {
    const body = JSON.stringify(
      {
        event: "purchase",
        name: "checkout",
        user: { id: 42, plan: "pro" },
        properties: { email: "maya@example.com", count: 3, note: "ip 203.0.113.42" },
        request_id: "req-123",
      },
      null,
      2,
    );
    const hidden = hiddenBody(body, WHOLE);
    expect(JSON.parse(hidden)).toEqual({
      event: "purchase",
      name: "checkout",
      user: { id: "[hidden]", plan: "[hidden]" },
      properties: { email: "[hidden]", count: 3, note: "ip [hidden]" },
      request_id: "req-123",
    });
    expect(hidden).toContain('\n  "event": "purchase"');
  });

  it("keeps numbers exact and ids and versions as they are", () => {
    const ordinary = '{"request_id":9007199254740993,"order_id":"123-456-7890","version":"1.2.3.4","n":2}';
    expect(hiddenBody(ordinary, WHOLE)).toBe(ordinary);
  });

  it("still hides an email address an id or version holds, but not a number that looks like a phone", () => {
    const body =
      '{"request_id":"maya@example.com","trace_id":"4f1c-2b9e","order_id":"+44 7911 123456","distinct_id":"7"}';
    expect(hiddenBody(body, WHOLE)).toBe(
      '{"request_id":"[hidden]","trace_id":"4f1c-2b9e","order_id":"+44 7911 123456","distinct_id":"[hidden]"}',
    );
    expect(hiddenBody("request_id=maya%40example.com&session_id=s-1", WHOLE)).toBe(
      "request_id=[hidden]&session_id=s-1",
    );
    expect(hidePersonalHeader("X-Request-Id", "maya@example.com")).toBe("[hidden]");
  });

  it("reads a JSON string's escapes before looking in it, and keeps the JSON valid", () => {
    const body = '{"note":"Contact:\\nmaya@example.com","call":"\\n+447911123456","ok":"a\\"b"}';
    expect(JSON.parse(hiddenBody(body, WHOLE))).toEqual({
      note: "Contact:\n[hidden]",
      call: "\n[hidden]",
      ok: 'a"b',
    });
  });

  it("hides such fields in a JSON body cut short", () => {
    const cut = '{"first_name":"Maya","userId":42,"emails":["a@b.co"],"tail":"m@x.io and mo';
    expect(hiddenBody(cut, { isCut: true })).toBe(
      '{"first_name":"[hidden]","userId":"[hidden]","emails":["[hidden]"],"tail":"[hidden] and mo',
    );
  });

  it("hides such parameters in a form and in an address's query, decoded too", () => {
    expect(hiddenBody("event=open&user_id=42&deviceId=ABC-1&count=3", WHOLE)).toBe(
      "event=open&user_id=[hidden]&deviceId=[hidden]&count=3",
    );
    expect(hidePersonalUrl("https://a.example/t?e=open&email=m%40x.io&v=1.2.3#user=7")).toBe(
      "https://a.example/t?e=open&email=[hidden]&v=1.2.3#user=7",
    );
    expect(hidePersonalUrl("https://a.example/s?q=maya%40example%2Ecom&p=%2B447911123456&n=3")).toBe(
      "https://a.example/s?q=[hidden]&p=[hidden]&n=3",
    );
  });

  it("hides inside JSON a form field or parameter holds, plain or base64, so the rest stays readable", () => {
    const events = JSON.stringify([
      { event: "signed_up", properties: { plan: "free", user_email: "maya@example.com" } },
    ]);
    const hidden = events.replace("maya@example.com", "[hidden]");
    const base64 = (text: string) => Buffer.from(text).toString("base64");
    expect(hiddenBody(`data=${encodeURIComponent(events)}`, WHOLE)).toBe(
      `data=${encodeURIComponent(hidden)}`,
    );
    expect(hiddenBody(`data=${encodeURIComponent(base64(events))}&verbose=1`, WHOLE)).toBe(
      `data=${encodeURIComponent(base64(hidden))}&verbose=1`,
    );
    expect(hidePersonalUrl(`https://pixel.example.com/e?data=${base64(events)}`)).toBe(
      `https://pixel.example.com/e?data=${encodeURIComponent(base64(hidden))}`,
    );
    const plain = `data=${encodeURIComponent(JSON.stringify([{ event: "opened" }]))}`;
    expect(hiddenBody(plain, WHOLE)).toBe(plain);
  });

  it("hides such headers whole, and personal-looking values in others", () => {
    expect(hidePersonalHeader("X-User-Email", "anything")).toBe("[hidden]");
    expect(hidePersonalHeader("X-Forwarded-For", "203.0.113.42, 198.51.100.7")).toBe("[hidden], [hidden]");
    expect(hidePersonalHeader("X-Request-Id", "req-123")).toBe("req-123");
  });
});

describe("saving a request", () => {
  it("hides personal data everywhere, after the secrets", () => {
    const entry: NetworkEntry = {
      startedAt: 1,
      durationMs: 2,
      method: "POST",
      url: "https://api.example/invites/maya@example.com?userId=42",
      request: {
        headers: { Authorization: "Bearer t", "X-Device-Id": "D-1" },
        body: { kind: "text", text: '{"email":"m@x.io","token":"tok_1"}', bytes: 34, truncated: false },
      },
      outcome: { kind: "failed", error: "Couldn't reach 203.0.113.42" },
    };
    const saved = redactEntry(entry, ["tok_1"]);
    expect(saved.url).toBe("https://api.example/invites/[hidden]?userId=[hidden]");
    expect(saved.request.headers).toEqual({ Authorization: "[secret]", "X-Device-Id": "[hidden]" });
    expect(saved.request.body).toMatchObject({ text: '{"email":"[hidden]","token":"[secret]"}' });
    expect(saved.outcome).toEqual({ kind: "failed", error: "Couldn't reach [hidden]" });
  });
});
