import { z } from "zod";
import { reportBodyJson } from "./crash-report.js";

// Each field is read on its own, so a report that shapes one differently still gives the others.
const detail = z.string().optional().catch(undefined);
const reasonsSchema = z.object({
  exception: z.object({ subtype: detail }).optional().catch(undefined),
  termination: z.object({ indicator: detail }).optional().catch(undefined),
  // What each library said as the app died, such as Swift's `Fatal error: Index out of range`.
  asi: z.record(z.string(), z.array(z.string())).optional().catch(undefined),
});

/**
 * Why a crash report says the app died, one to a line: the exception's detail, how the process was ended and
 * the app's last messages. Empty when `reportText` names none of them or isn't a crash report.
 */
export function crashReasons(reportText: string): string[] {
  const { exception, termination, asi = {} } = reasonsSchema.safeParse(reportBodyJson(reportText)).data ?? {};
  const messages = Object.values(asi).flat();
  return [
    ...labelled("Exception detail", exception?.subtype),
    ...labelled("Termination", termination?.indicator),
    ...messages.flatMap((message) => labelled("Message", message)),
  ];
}

const labelled = (label: string, text: string | undefined) =>
  text === undefined ? [] : [`${label}: ${text}`];
