import { z } from "zod";

const stringsSchema = z.array(z.string());

/** The option's value once checked; throws an error naming the option when it isn't a list of strings. */
export function strings(value: unknown, option: string): string[] {
  const parsed = stringsSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new Error(`The option ${option} isn't valid: it has to be a list of strings.`);
}
