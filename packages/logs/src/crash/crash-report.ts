import { open } from "node:fs/promises";
import { z } from "zod";
import { parseJson } from "../json.js";

// An .ips crash report is two JSON documents: a one-line header naming the app, then the report itself.
const headerSchema = z.object({ bundleID: z.string().optional() });

const frameSchema = z.object({
  imageIndex: z.number().int().nonnegative(),
  imageOffset: z.number().int().nonnegative(),
  symbol: z.string().optional(),
  sourceFile: z.string().optional(),
  sourceLine: z.number().int().optional(),
});
export type ReportFrame = z.infer<typeof frameSchema>;

const imageSchema = z.object({
  path: z.string().optional(),
  name: z.string().optional(),
  base: z.number().int().nonnegative().optional(),
});
export type ReportImage = z.infer<typeof imageSchema>;

const bodySchema = z.object({
  pid: z.number().int(),
  captureTime: z.string(),
  exception: z.object({ type: z.string(), signal: z.string().optional() }),
  faultingThread: z.number().int().nonnegative(),
  threads: z.array(z.object({ frames: z.array(frameSchema).optional() })),
  usedImages: z.array(imageSchema),
});
export type ReportBody = z.infer<typeof bodySchema>;

/** A crash report read in full: its text, as saved with the run, and the fields Replay uses. */
export interface CrashReportFile {
  text: string;
  body: ReportBody;
}

const HEADER_BYTES = 4_096;
/** Crash reports larger than this aren't read; an app's own are tens of kilobytes. */
export const MAX_REPORT_BYTES = 4 * 1024 * 1024;

/**
 * The bundle id in a report's header, parsing only its first line from at most HEADER_BYTES; undefined when it names
 * none or can't be read.
 */
export async function reportBundleId(file: string): Promise<string | undefined> {
  const [firstLine = ""] = (await readStart(file, HEADER_BYTES)).toString("utf8").split("\n");
  return headerSchema.safeParse(parseJson(firstLine)).data?.bundleID;
}

/** The whole report; fails when it is over MAX_REPORT_BYTES or isn't a crash report. */
export async function readCrashReport(file: string): Promise<CrashReportFile> {
  const bytes = await readStart(file, MAX_REPORT_BYTES + 1);
  if (bytes.length > MAX_REPORT_BYTES) throw new Error("The crash report is too large to read.");
  const text = bytes.toString("utf8");
  return { text, body: parseCrashReport(text) };
}

/** The report's fields after its header line; unknown fields are passed over. */
function parseCrashReport(text: string): ReportBody {
  const parsed = bodySchema.safeParse(reportBodyJson(text));
  if (!parsed.success) throw new Error("The file isn't a crash report Replay can read.");
  return parsed.data;
}

/** What follows a report's header line, as JSON; undefined when the text has no such line or it isn't JSON. */
export function reportBodyJson(text: string): unknown {
  const bodyStart = text.indexOf("\n");
  return bodyStart === -1 ? undefined : parseJson(text.slice(bodyStart + 1));
}

async function readStart(file: string, maxBytes: number): Promise<Buffer> {
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(maxBytes), 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
