/** An error's message, or the thrown value as text. */
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** An error's message, or only its code for a system error, whose message names paths, such as a home folder. */
export function pathlessErrorText(error: unknown): string {
  if (error instanceof Error && "code" in error && typeof error.code === "string" && "syscall" in error)
    return `a file system error (${error.code})`;
  return errorText(error);
}
