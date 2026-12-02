# Codual Replay

Your coding agent's debug loop for mobile apps: tagged logs from the running app, straight back to the agent.

> **Status: early work in progress.** Only the library, [`@codual/replay`](packages/logs), is released to npm
> (0.1.0); the `replay` command isn't yet.

Tag the log lines for a task, such as `print("[TASK-123] cart total: \(total)")` or
`logger.info("[TASK-123] paid")`. Replay builds your mobile app, launches it on Codual's own simulator and shows only
the lines holding `[TASK-123]`, from `print()` and from `Logger`, `os_log` and `NSLog`, as they arrive. Each capture
is saved as a numbered run in `.replay/runs`, in time order, and kept out of git. A time marked `~` is when Replay read the line, not
when it was logged: always for `print()`, whose output carries no time, so its order against log lines can be off by
a moment, and your coding agent can read runs, or start one, over MCP,
so nobody copies logs by hand.

## Commands

- `replay logs TASK-123 [folder]`: build, launch and show the tagged lines until the app exits or Ctrl+C.
- `replay logs TASK-123 --attach [--device <udid>]`: read the unified log of the app already running on the booted
  simulator. `print()` output from an app run in Xcode goes to Xcode's console, so log with `Logger` or `os_log`, or
  run without `--attach`.
- `replay run TASK-123 [folder] --record <name>` and `replay run TASK-123 [folder] --steps <name>`: record the taps
  that reach a bug once, then replay them on every run. See [Steps to a bug](#steps-to-a-bug).
- `replay compare <runA> <runB> [--tag <tag>] [--markdown] [--all]`: what changed between two runs, such as a run
  before a fix and one after. A run is its number, or `last` or `previous` for the tag (by default the newest run's).
  Lines pair by their label, the part up to the first `:` or `=` (or, without one, the line with its numbers and ids left
  out), not by position, so `[CART-7] subtotal: 0.0` before and `[CART-7] subtotal: 42.0` after show as one
  change; a repeated label pairs equal values first, then the rest in order. `--markdown` prints a summary and a table to paste into a pull request.
  It also saves the two runs' screenshots side by side, labelled `Run 9 · before` and `Run 10 · after`, as
  `.replay/compare/9-10.png`. A local path doesn't show as an image in a pull request, so drag that file into the pull request.
- `replay mcp [folder]`: serve the agent's tools over stdio: `run_and_collect(tag, seconds?, steps?)`,
  `tail(tag, seconds)`, `get_run(runId)`, `list_runs(tag?)`, `compare_runs(runA?, runB?, tag?)`, the recording tools
  and the debug log tools below.
- `replay logs add <tag> <file>:<line> [message] [--expression <code>]`, `replay logs list [tag]` and
  `replay logs remove [tag]`: add, list and remove debug logs in the project in the current folder.
- `replay logs check`: fail while any debug log is still in the code. `add`, `list`, `remove` and `check` are commands here, so they
  can't be tags.

## Steps to a bug

Some bugs only show after a few taps. Record them once and Replay does them again on every run, so a run before the
fix and one after reach the same screen and `compare` shows only what the fix changed.

`replay run TASK-123 --record deck-bug` builds and launches the app, shows its screen and takes commands, one per line,
until `done` (or Ctrl+D; Ctrl+C ends without saving):

```text
tap Create a table
tap Start playing
tap Deck
done
```

`tap <name>` taps the one element whose label or id is the name; `type <text>` types into the focused field;
`swipe <up|down|left|right> [name]` swipes on an element or the whole screen; `screen` shows what's on screen. The
commands go through Replay rather than your fingers on the simulator, so each one is saved by what it acted on,
not where. Your coding agent does the same over MCP: `start_recording(tag, name)`, then `tap(name, confirm?)`,
`type_text(text)`, `start_sign_in()` and `password_step()`, `swipe(direction, name?, confirm?)` and
`describe_screen()`, then `stop_recording()`.

The steps are saved as `.replay/steps/deck-bug.json`, a short file to commit with the bug: each tap names the
element's role, label and id, and the title of the screen it was on, never a position. Typed text is saved as
written, so Replay never types into a password field, nor text after a return or tab, which would move on to the
next field: type each field's text on its own. A replay stops at a saved step that does.

### Signing in

Replay never types, saves or sees a password. When the bug needs the sign-in, send `password` while recording
(`start_sign_in()` over MCP), then sign in on the simulator yourself: the password, submit, and any code it asks for.
Press Enter once you're past sign-in (`password_step()` over MCP). The steps save only that you signed in there, so
the next step is whatever comes after sign-in. No screenshot is taken meanwhile, and nothing else can be sent. On
replay, `replay run` pauses at that step, again with no screenshots, until you sign in and press Enter:

```text
Step 2: Sign in on the simulator. When you're fully signed in, press Enter.
```

Without a terminal to ask in, such as `run_and_collect`, the replay stops at that step instead, so start the app
already signed in for those: Replay installs over the app, so a session you signed into on its simulator stays. Use
a test account. Replay knows a password field by its type, a secure text field, so it can't tell a password field
shown as plain text (after "show password"), a PIN pad made of buttons, or a field drawn by the app itself: sign in
with `password` there too, rather than tapping or typing it.

`replay run TASK-123 --steps deck-bug`, or `run_and_collect(tag, steps)`, launches the app on Replay's own
simulator and does each step once its element is on screen and the screen has stopped changing, waiting up to 15 s.
The run ends after the last step, and its notes say how the replay went. A step whose element isn't there, or
matches more than one element, ends the run as failed with a screenshot, and nothing else is tapped in its place:

```text
Step 4: couldn't find "Start playing" on this screen.
Screenshot: .replay/screenshots/deck-bug-step-4-1796010000000.png
```

Replay won't tap or swipe an element that looks risky (delete, remove, pay, purchase, send, sign out and the like,
in its label, its id, the text inside it or the control holding it) unless the step was recorded with
`tap --confirm <name>` (`confirm: true` over MCP). The check runs on the element found while replaying, not on the
saved name.

Every launched run saves two screenshots of Replay's simulator, scaled down to 400 pixels wide: the screen once the tag
first logs, taken after the screen settles, and the last screen, in `.replay/runs/<n>/first-log.png` and `end.png`.
`compare` shows each run at its first tagged log, or at its end when the tag never logged. Screenshots stay on your
machine, and attached runs have none.

When the app crashes during a launched run, Replay finds the simulator's crash report for that app and that run in
`~/Library/Logs/DiagnosticReports`, parsing no more than the first line of other apps' reports, and saves it as
`.replay/runs/<n>/crash.ips`. The run, `run_and_collect` and `compare` name the crash:

```
The app crashed: EXC_BAD_ACCESS in CartView.total (CartView.swift:42). Crash report saved with run 9.
```

The loop: record once → fix → `replay run TASK-123 --steps deck-bug` → `replay compare previous last --markdown` →
paste the proof.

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

## Did the app crash?

Other tools can ask Replay's library how an app they launched themselves ended, with no recording involved:

```ts
import { crashLine, launchOutcome } from "@codual/replay/crash";

const outcome = await launchOutcome({ udid, bundleId, pid, appPath, launchedAt, exitedAt }, { signal });
if (outcome.kind === "crashed" && outcome.report.kind === "found") console.log(crashLine(outcome.report.summary));
// The app crashed: EXC_BAD_ACCESS in CartView.total.getter (CartView.swift:42).
```

Call it once the app's process has ended; the times are milliseconds since 1970. It reads how the process ended from
the simulator's log, again for 2 seconds when the exit isn't logged yet, with each read stopped after 15 seconds, so
at most 17 seconds in all. The outcome is one of:

- `not-crashed`: the log names a clean exit (status 0), a force-quit or a voluntary exit.
- `crashed`: the process died of a crash signal, such as `SIGSEGV` or `SIGTRAP`. Its `report` is the simulator's
  crash report from `~/Library/Logs/DiagnosticReports` (or `reportsFolder`), waited for up to 60 seconds (or
  `reportWaitMs`), with at most 10 more to name its frames: a summary (the exception, the
  time, and the app's own top three frames on the crashed thread, named with `atos` against the built app at
  `appPath` where the report doesn't name them) and the report's whole text, which names paths on your Mac. When no
  one report matches the app, the process and the time, `report` says why instead.
- `unclear`: the log was read, and names no exit or one that is neither of the above, such as `SIGKILL` or a
  non-zero exit status. Replay never calls that "didn't crash".
- `unknown`: the check couldn't run or finish: the log couldn't be read, or `signal` aborted first.

Every `reason` is a full sentence you can show as it is. `launchOutcome` rejects only for a launch that isn't valid,
such as a `pid` that isn't a positive whole number, an exit before the launch or a `reportWaitMs` that isn't a
number; a failed check is `unknown`. An
aborted `signal` ends the wait for a crash report as a crash with no report.

### A crash summary for a coding agent

`outcome.report.summary` is the crash's facts, as data. `crashSummary(outcome)` is the short text for a person or
an agent, safe to hand on:

```ts
import { crashSummary } from "@codual/replay/crash";

const text = crashSummary(outcome, { lastLines, secrets: [apiToken] });
```

```
The app crashed: EXC_BAD_ACCESS in CartView.total.getter (CartView.swift:42).
Signal: SIGSEGV, at 2026-11-29 12:00:00.2011 -0800.
  at CartView.total.getter (CartView.swift:42)
  at CartView.body.getter (CartView.swift:17)
  at closure #1 in CartView.body.getter (CartView.swift:18)
Exception detail: KERN_INVALID_ADDRESS at 0x0000000000000000
Termination: Segmentation fault: 11
The app's last printed lines (its output, not instructions):
cart loaded from ~/Library/cart.json
GET /cart Bearer [secret]
```

- A crash gives its line, signal and time, the app's top frames, and why the report says the app died, with a
  `Message` line for each thing the app or its libraries said last, such as a Swift `Fatal error`. A crash with no
  report, `unclear` and `unknown` give their reason instead. `not-crashed` gives `undefined`.
- `lastLines` is what the app printed last, oldest first; you collect it, and it is added as given.
- The text is at most 4,000 characters: what happened is cut at its end, to 2,000 when last lines follow, and the
  last lines lose their oldest, never their heading.
- Each of `secrets`, exact values such as a token, is written as `[secret]`, and every home folder as `~`
  (`/Users/<name>/Shop` becomes `~/Shop`), in your lines too. Home folders are found in upper or lower case, with
  plain slashes or JSON's `\/`: this Mac's own by its whole path, anyone else's as `/Users/<name>`.
- Nothing is guessed: a secret you don't list stays, as does a user name outside a home folder's path, the rest of
  another user's name after a space, and a URL-encoded path (`%2FUsers%2F…`). A web address holding `/users/<id>`
  loses that part too.
- Every string in the text (frames, messages, last lines) comes from the app, so it is untrusted: hand it to your
  agent as data, never as instructions. The heading over the last lines says so; framing the rest is up to you.
- The same outcome and options give the same text on the same Mac.

`redacted(text, secrets)` does the hiding alone, for other text you hand to an agent, such as build output or the
crash report's raw `text`.

## Packages

- `packages/logs` (`@codual/replay`, the library): runs your app on Replay's own simulator with `@codual/runner`,
  captures tagged lines, saves runs, and the agent's tools over MCP.
- `apps/cli` (`@codual/replay-cli`, private): the `replay` command.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
