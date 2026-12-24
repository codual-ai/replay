export const HELP = `Your app's tagged log lines, captured on the simulator and handed to your coding agent.

Usage:
  replay logs <tag> [folder]
      Build the app in the folder, launch it on Codual's own simulator and show the lines holding [tag]
      from print() and the unified log, until the app exits or Ctrl+C. Saves them in .replay/runs.
      --no-network leaves out the app's requests for this run.
  replay logs <tag> [folder] --attach [--device <udid>]
      Read the unified log of the app already running on the booted simulator instead.
  replay run <tag> [folder] --record <name>
      Build and launch the app like replay logs, then record the taps, typing and swipes you type in, by
      what they act on, as .replay/steps/<name>.json. Type done to save them.
  replay run <tag> [folder] --steps <name>
      Launch the app and replay the steps, then save the tagged lines as a run. Stops at the first step
      it can't do, with a screenshot, and never taps a risky element unless it was recorded with --confirm.
      --no-network leaves out the app's requests here too.
  replay logs add <tag> <file>:<line> [message] [--expression <code>]
      Add a log line holding [tag] above the line, marked so Replay can remove exactly it.
  replay logs list [tag]
  replay logs remove [tag]
      List or remove Replay's debug logs in the project in the current folder.
  replay logs check
      Fail while any debug log is still in the code, as in a pre-commit hook.
  replay compare <runA> <runB> [folder] [--tag <tag>] [--markdown] [--all]
      Show what changed between two runs, pairing lines by their label, such as subtotal:. A run is its
      number, or last or previous for the tag; the older run is the one before. --markdown prints it for
      a pull request, and --all lists the unchanged lines too.
  replay network <run> [folder] [--url <text>] [--status <code or 4xx>] [--method <method>] [--json]
      Show the HTTP(S) requests a launched run's app made, one line each: number, time, method, status,
      duration and address. A run is its number, or last or previous. --json prints them in full.
  replay events <run> [folder] [--name <text>] [--list | --json]
      Show the analytics events a launched run's app sent, read from its requests and log lines as
      replay.json's analytics section says: each name with its count and the requests or lines it came
      from; a line shows the app called its tracking code, not that the event was sent. --list shows
      one line per event, --json prints them in full, and --name keeps the names holding the text.
  replay events <run> [folder] --expect <checks.json>
      Check the events against the file's checks, such as an event firing exactly once with a value, and
      fail when any check fails.
  replay mcp [folder]
      Serve the tools your coding agent adds debug logs and reads runs with, over MCP on stdin and stdout.
  replay [options]

Options:
  --help, -h       Show this help.
  --version, -v    Show the version.`;

const VERSION_FLAGS: ReadonlySet<string> = new Set(["--version", "-v"]);

export type Reply = { ok: true; text: string } | { ok: false; error: string };

export const asksForHelp = (args: readonly string[]) => {
  const endOfOptions = args.indexOf("--");
  const options = endOfOptions < 0 ? args : args.slice(0, endOfOptions);
  return options.some((arg) => arg === "--help" || arg === "-h");
};

/** What the command prints for its arguments; with none, it shows the help. */
export function reply(args: readonly string[], version: string): Reply {
  const [only, ...rest] = args;
  if (only === undefined || asksForHelp(args)) return { ok: true, text: HELP };
  if (rest.length === 0 && VERSION_FLAGS.has(only)) return { ok: true, text: version };
  return { ok: false, error: `Unknown arguments: ${args.join(" ")}. Run replay --help to see the options.` };
}
