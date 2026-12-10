import { z } from "zod";
import type { AppLaunch, LaunchOutcomeOptions } from "./launch-outcome.js";

const time = z.number().nonnegative();
// The udid is an argument to simctl, and the bundle id and pid go inside a log query: none may carry syntax.
const launchSchema: z.ZodType<AppLaunch> = z
  .object({
    udid: z.string().regex(/^\w[\w-]*$/),
    bundleId: z.string().regex(/^[\w.-]+$/),
    pid: z.number().int().positive(),
    appPath: z.string().min(1),
    launchedAt: time,
    exitedAt: time,
  })
  .refine((launch) => launch.launchedAt <= launch.exitedAt, { path: ["exitedAt"] });
const optionsSchema = z.object({
  quitByCaller: z.boolean().optional(),
  reportWaitMs: z.number().nonnegative().optional(),
  reportsFolder: z.string().min(1).optional(),
});

/** The launch once checked; throws an error naming the first field that isn't valid. */
export const validLaunch = (launch: AppLaunch): AppLaunch => valid(launchSchema, launch, "launch's");

/** Throws an error naming the first option that isn't valid. */
export function checkOptions(options: LaunchOutcomeOptions): void {
  valid(optionsSchema, options, "options'");
}

function valid<T>(schema: z.ZodType<T>, value: unknown, owner: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path.join(".") || "value";
  throw new Error(`The crash can't be checked: the ${owner} ${field} isn't valid.`);
}
