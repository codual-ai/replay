# Codual Replay

Your coding agent's debug loop for mobile apps: tagged logs from the running app, straight back to the agent.

> **Status: early work in progress.** Nothing here is ready to install yet.

Tag the log lines for a task, such as `print("[TASK-123] cart total: \(total)")` or
`logger.info("[TASK-123] paid")`. Replay builds your iOS app, launches it on Codual's own simulator and shows only
the lines holding `[TASK-123]`, from `print()` and from `Logger`, `os_log` and `NSLog`, as they arrive. Each capture
is saved as a numbered run in `.replay/runs`, in time order. A time marked `~` is when Replay read the line, not
when it was logged: always for `print()`, whose output carries no time, so its order against log lines can be off by
a moment, and your coding agent can read runs, or start one, over MCP,
so nobody copies logs by hand.

## Commands

- `replay logs TASK-123 [folder]`: build, launch and show the tagged lines until the app exits or Ctrl+C.
- `replay logs TASK-123 --attach [--device <udid>]`: read the unified log of the app already running on the booted
  simulator. `print()` output from an app run in Xcode goes to Xcode's console, so log with `Logger` or `os_log`, or
  run without `--attach`.
- `replay compare <runA> <runB> [--tag <tag>] [--markdown] [--all]`: what changed between two runs, such as a run
  before a fix and one after. A run is its number, or `last` or `previous` for the tag (by default the newest run's).
  Lines pair by their label, the part up to the first `:` or `=` (or, without one, the line with its numbers and ids left
  out), not by position, so `[CART-7] subtotal: 0.0` before and `[CART-7] subtotal: 42.0` after show as one
  change; a repeated label pairs equal values first, then the rest in order. `--markdown` prints a summary and a table to paste into a pull request.
- `replay mcp [folder]`: serve the agent's tools over stdio: `run_and_collect(tag, seconds?)`, `tail(tag, seconds)`,
  `get_run(runId)`, `list_runs(tag?)`, `compare_runs(runA?, runB?, tag?)`, and the debug log tools below.
- `replay logs add <tag> <file>:<line> [message] [--expression <code>]`, `replay logs list [tag]` and
  `replay logs remove [tag]`: add, list and remove debug logs in the project in the current folder.
- `replay logs check`: fail while any debug log is still in the code. `add`, `list`, `remove` and `check` are commands here, so they
  can't be tags.

## Debug logs

Your coding agent can add the tagged lines itself and take them out when it's done, so no debug line is left behind:
`add_debug_log(tag, file, line, expression?, message?)` → `run_and_collect(tag)` → read the lines and fix →
`run_and_collect(tag)` again → `compare_runs()`, whose markdown goes in its final message as the proof →
`remove_debug_logs(tag?)`.

A debug log is one log line in the file's own idiom, above the line you name and indented like it, ending in a marker:

```swift
let _ = print("[TASK-123] total: \(cart.total)") // replay-log:3f9a01c27be4d590
```

Kotlin gets `println`, Java `System.out.println`, and JavaScript and TypeScript `console.log`. Debug logs are listed in
`.replay/debug-logs.json`. The marker's id checks the statement it was written with, so removing one deletes its line
only if, indentation aside, it is still exactly that statement and the marker is its trailing comment on a line
of code (not in a string or comment), so removing every debug log leaves `git diff` as it was before. A debug log line edited since is left
in place and listed for you to remove by hand. Debug log edits take a lock in `.replay`, so the CLI and the agent never
lose each other's entries. `remove` and `check` also look for the marker as a line's trailing comment, through
`git grep` in a git repository (so ignored files are skipped) or the project's source files otherwise, so a debug log
missing from the list, or in a renamed or copied file, is still found, and removed if it still reads as Replay
wrote it. A file holding the marker that can't be read makes `check` fail.

Replay only edits text files inside the project, after following symlinks, and never in `.git`, `node_modules`,
`Pods`, `build`, `DerivedData` or other build output, and drafts its edits in `.replay`. It refuses a line inside a
block comment or a multi-line string, one that carries on the line before (a `.modifier`, `)`, `else`, an
operator), one after a line ending open (`(`, `,`, `=`, an operator, a JSX tag), or the body of an unbraced
`if`, `else`, `for`, `while` or `guard`, and names the nearest line it would take. These are cheap checks, not a parser: a trailing comment can hide an open line, and in JavaScript
quotes in a regular expression or inside `${}` aren't followed, so name a line where a statement can go.

To stop a commit while debug logs remain, add this to `.git/hooks/pre-commit` and make it executable; Replay never
installs hooks itself:

```sh
#!/bin/sh
exec replay logs check
```

## Packages

- `packages/runner`: builds your app and runs it on Replay's own simulator.
- `packages/logs`: captures tagged lines, saves runs, and the agent's tools over MCP.
- `apps/cli`: the `replay` command.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
