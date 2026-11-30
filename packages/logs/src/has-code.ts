/** Whether `error` is a system error with this code, such as ENOENT. */
export const hasCode = (error: unknown, code: string) =>
  error instanceof Error && "code" in error && error.code === code;
