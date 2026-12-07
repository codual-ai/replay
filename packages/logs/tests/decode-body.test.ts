import { deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodeEntry } from "../src/network/decode-body.js";
import type { CapturedEntry, CompressedBody } from "../src/network/network-entry.js";
import { MAX_BODY_BYTES } from "../src/network/redact-entry.js";

const EVENT = JSON.stringify({ event: "purchase", properties: { total: 42 } });

/** A POST whose body is sent compressed, and whose response is too. */
const posted = (body: CompressedBody): CapturedEntry => ({
  startedAt: 1,
  durationMs: 2,
  method: "POST",
  url: "https://collect.example/batch",
  request: { headers: { "Content-Encoding": body.encoding }, body },
  outcome: { kind: "response", status: 200, headers: {}, body },
});

const compressed = (
  encoding: CompressedBody["encoding"],
  sent: Buffer,
  bytes = sent.length,
): CompressedBody => ({
  kind: "compressed",
  encoding,
  base64: sent.toString("base64"),
  bytes,
});

const decodedRequest = async (body: CompressedBody) => (await decodeEntry(posted(body))).request.body;

describe("compressed bodies", () => {
  it("decode gzip, deflate and raw deflate to their text, request and response alike", async () => {
    const text = { kind: "text", text: EVENT, truncated: false };
    const gzipped = gzipSync(EVENT);
    const entry = await decodeEntry(posted(compressed("gzip", gzipped)));
    expect(entry.request.body).toEqual({ ...text, bytes: gzipped.length, encoding: "gzip" });
    expect(entry.outcome).toMatchObject({ body: { ...text, encoding: "gzip" } });
    for (const sent of [deflateSync(EVENT), deflateRawSync(EVENT)])
      expect(await decodedRequest(compressed("deflate", sent))).toEqual({
        ...text,
        bytes: sent.length,
        encoding: "deflate",
      });
  });

  it("stay binary when they decode to something that isn't text", async () => {
    const sent = gzipSync(Buffer.from([0xff, 0xfe, 0x00, 0x81]));
    expect(await decodedRequest(compressed("gzip", sent))).toEqual({
      kind: "binary",
      bytes: sent.length,
      encoding: "gzip",
    });
  });

  it("stop decoding at 64 KB, so a small body that decodes to far more can't fill memory", async () => {
    const sent = gzipSync(Buffer.alloc(50 * 1024 * 1024, "a"));
    expect(sent.length).toBeLessThan(MAX_BODY_BYTES);
    const body = await decodedRequest(compressed("gzip", sent));
    expect(body).toMatchObject({ kind: "text", truncated: true, encoding: "gzip" });
    expect(body?.kind === "text" ? Buffer.byteLength(body.text) : 0).toBe(MAX_BODY_BYTES);
  });

  it("decode as far as a body cut short when sent goes, and say it was cut", async () => {
    const sent = gzipSync(EVENT);
    const body = await decodedRequest(compressed("gzip", sent.subarray(0, sent.length - 8), sent.length));
    expect(body).toMatchObject({ kind: "text", text: EVENT, truncated: true });
  });

  it("aren't cut when they decode to exactly 64 KB", async () => {
    const sent = gzipSync(Buffer.alloc(MAX_BODY_BYTES, "a"));
    expect(await decodedRequest(compressed("gzip", sent))).toMatchObject({ kind: "text", truncated: false });
  });

  it("stay text when the capture cut them inside a character", async () => {
    const sent = deflateSync(`${"a".repeat(1_000)}${"é".repeat(40_000)}`);
    const body = await decodedRequest(compressed("deflate", sent.subarray(0, sent.length / 2), sent.length));
    expect(body).toMatchObject({ kind: "text", truncated: true });
  });

  it("stay binary with a note when a whole body ends early", async () => {
    const sent = gzipSync("hello world");
    expect(await decodedRequest(compressed("gzip", sent.subarray(0, sent.length - 10)))).toMatchObject({
      kind: "binary",
      note: "Couldn't decode its gzip body.",
    });
  });

  it("stay binary with a note when they aren't valid", async () => {
    const sent = Buffer.from("not gzip at all");
    expect(await decodedRequest(compressed("gzip", sent))).toEqual({
      kind: "binary",
      bytes: sent.length,
      encoding: "gzip",
      note: "Couldn't decode its gzip body.",
    });
  });

  it("leave other bodies as they are", async () => {
    const entry: CapturedEntry = {
      ...posted(compressed("gzip", gzipSync(EVENT))),
      request: { headers: {}, body: { kind: "text", text: "a", bytes: 1, truncated: false } },
      outcome: { kind: "failed", error: "offline" },
    };
    expect(await decodeEntry(entry)).toEqual(entry);
  });
});
