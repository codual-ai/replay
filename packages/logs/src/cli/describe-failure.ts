export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const problem = describeOptionProblem(error);
  return problem === undefined ? error.message : `${problem} Run replay --help to see the options.`;
}

/** One plain sentence for an option Node couldn't read; undefined for any other error. */
function describeOptionProblem(error: Error): string | undefined {
  const code = "code" in error ? error.code : undefined;
  const option = readQuotedOption(error.message);
  if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") return `Unknown option ${option}.`;
  if (code !== "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") return undefined;
  const takesNoValue = error.message.includes("does not take an argument");
  return takesNoValue ? `${option} takes no value.` : `${option} needs a value.`;
}

/** Node's message names the option first, in quotes, as '--name' or '--name <value>'. */
function readQuotedOption(message: string): string {
  const [, quoted = ""] = message.split("'");
  const [option = ""] = quoted.split(" ");
  return option;
}
