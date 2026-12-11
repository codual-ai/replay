import { parseArgs } from "node:util";

/** The arguments of a command that takes no options; fails, as the other commands do, when one is given. */
export const readPositionals = (args: readonly string[]) =>
  parseArgs({ args: [...args], allowPositionals: true, options: {} }).positionals;
