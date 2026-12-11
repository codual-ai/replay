# Codual Replay

Replay shows your coding agent what your mobile app does while it runs. You tag the log lines for a task. Replay
builds the app, runs it on a simulator of its own and saves the tagged lines, so your agent reads them and nobody
copies logs by hand. A launched run can also save screenshots, the requests the app made (with secrets and personal
data it recognizes hidden) and the crash report when the app crashed. Runs stay in your app's `.replay` folder,
and Replay keeps them out of git ([Where things go](#where-things-go)).

```swift
print("[TASK-123] cart total: \(total)")
```

```sh
replay logs TASK-123 path/to/MyApp
```

```text
~12:00:01.204 print [TASK-123] cart total: 42.0
```

## Status

Early. The `replay` command and its library, [`@codual/replay`](packages/logs/README.md), are on npm as one package.

## What you need

- macOS with Xcode and an iOS simulator runtime.
- Node.js 22.12 or later.
- Your app's folder, with one `.xcworkspace` or one `.xcodeproj` in it, or in its `ios` folder (name another folder
  with `iosFolder` in `replay.json`).
- One scheme in the app, or one named like the project.

## Install

```sh
npm install -g @codual/replay
replay --help
```

## Commands

| Command | What it does |
| --- | --- |
| `replay logs <tag> [folder]` | Builds the app, launches it and shows the lines holding `[tag]` until the app exits or Ctrl+C. Saves them as a run. |
| `replay logs <tag> [folder] --attach` | Reads the log of the app already running on a simulator you booted. |
| `replay run <tag> [folder] --record <name>` | Launches the app and records the taps, typing and swipes you type in. |
| `replay run <tag> [folder] --steps <name>` | Launches the app, replays the recorded steps and saves the tagged lines as a run. |
| `replay compare <runA> <runB> [folder]` | Shows what changed between two runs, and in how often each analytics event fired when `replay.json` has an analytics section. |
| `replay network <run> [folder]` | Shows the HTTP(S) requests a launched run's app made, one line each. |
| `replay events <run> [folder]` | Shows the analytics events a run's app sent: each name with its count and requests. |
| `replay events <run> [folder] --expect <file>` | Checks the run's events against the file's checks; fails when any fails. |
| `replay logs add <tag> <file>:<line> [message]` | Adds a tagged log line above that line of your code. |
| `replay logs list [tag]` | Lists the debug logs Replay added. |
| `replay logs remove [tag]` | Removes them. |
| `replay logs check` | Fails while any debug log is still in the code. |
| `replay mcp [folder]` | Serves Replay's tools to your coding agent over MCP. |

| Option | Goes with | Default | What it does |
| --- | --- | --- | --- |
| `[folder]` | `logs <tag>`, `run`, `compare`, `network`, `events`, `mcp` | The current folder | Your app's folder. |
| `--attach` | `logs <tag>` | Off | Reads a running app's log instead of launching it. |
| `--device <name or udid>` | `logs <tag> --attach` | The only booted simulator | Picks the simulator when several are booted. |
| `--record <name>` | `run` | None | Records steps under this name. `run` needs this or `--steps`. |
| `--steps <name>` | `run` | None | Replays the steps saved under this name. |
| `--tag <tag>` | `compare` | The tag of a numbered run, or else of the newest run | The tag that `last` and `previous` count in. |
| `--markdown` | `compare` | Off | Prints a summary and a table to paste into a pull request. |
| `--all` | `compare` | Off | Lists the unchanged lines and events too. |
| `--url <text>` | `network` | None | Shows only requests whose address holds the text. |
| `--status <code or class>` | `network` | None | Shows only requests that got this status, such as `404`, or class, such as `4xx`. |
| `--method <method>` | `network` | None | Shows only requests with this method, such as `POST`. |
| `--json` | `network`, `events` | Off | Prints the matching requests or events in full, one JSON line each. Not with `--list`. |
| `--name <text>` | `events` | None | Shows only events whose name holds the text. |
| `--list` | `events` | Off | Shows one line per event in time order, with its properties shortened. |
| `--expect <file>` | `events` | None | Checks the events instead of showing them: each check passes or fails with a sentence, and the command fails when any fails. Goes without `--list`, `--json` and `--name`. |
| `--no-network` | `logs <tag>`, `run` | Recording on | Leaves out the app's requests for this run. Not with `--attach`, which records none. |
| `--expression <code>` | `logs add` | None | Code whose value the debug log prints. |
| `--help`, `-h` | Every command | | Shows the help. |
| `--version`, `-v` | `replay` alone | | Shows the version. |

- A tag is 1 to 64 letters, digits, dots, dashes or underscores, such as `TASK-123`. `add`, `list`, `remove` and
  `check` are commands, so they can't be tags.
- A steps name is 1 to 64 letters, digits, dashes or underscores, such as `deck-bug`. It starts with a letter or
  digit.
- A run is its number, or `last` or `previous` for the tag. For `network` and `events`, `last` and `previous` count every run.
- `logs add`, `list`, `remove` and `check` work on the project in the current folder.
- A checks file for `events --expect` lists what should have fired: the event's exact name, a `count` of
  `"never"`, `{"exactly": n}` or `{"atLeast": n}`, and optional `properties` the event must have, by field path:

  ```json
  { "checks": [
    { "event": "search_cancel", "count": { "exactly": 1 }, "properties": { "source": "search_tab" } },
    { "event": "search_error", "count": "never" }
  ] }
  ```

  A failing check says what fired instead, such as `search_cancel fired 2 times, expected exactly 1 (requests #5,
  #6).`. A check is `UNSURE`, and the command fails too, when a value it names is hidden as personal data or
  some events couldn't be read.

Replay shows lines from `print()` and from `Logger`, `os_log` and `NSLog`. Saved runs are in time order. A time
marked `~` is when Replay read the line, not when it was logged. That is always so for `print()`, whose output
carries no time.
With `--attach`, Replay sees no `print()` lines: an app run in Xcode prints to Xcode's console.

## Use it from your coding agent

Add this command to your coding agent's MCP settings, with the full path to your app:

```sh
replay mcp /path/to/MyApp
```

If your agent can't find `replay`, use its full path, which `which replay` prints.

| Tool | What it does |
| --- | --- |
| `run_and_collect(tag, seconds?, steps?)` | Builds, launches and returns the tagged lines once the app exits or after `seconds` (default 60, at most 600). With `steps`, it replays them and takes no `seconds`. |
| `tail(tag, seconds, device?)` | Reads the log of the app already running on a booted simulator for `seconds` (1 to 600). `device` is the simulator's name or UDID, when several are booted. |
| `get_run(runId)`, `list_runs(tag?)` | Reads one saved run, or lists the newest 200. |
| `compare_runs(runA?, runB?, tag?)` | Compares two runs, by default `previous` and `last`, their analytics event counts included. |
| `get_network(run, urlContains?, status?, method?, request?)` | Lists a run's requests, at most 200, filtered; with `request`, shows that one in full, bodies included. |
| `get_events(run, nameContains?, list?, checks?)` | Shows a run's analytics events grouped by name with counts, or one line each with `list`, at most 200 lines; with `checks` (as in a checks file), says pass, FAIL or UNSURE for each. |
| `start_recording(tag, name)`, `stop_recording()` | Starts and saves a recording of steps. |
| `describe_screen()`, `tap(name, confirm?)`, `type_text(text)`, `swipe(direction, name?, confirm?)` | Reads the screen, or acts on it and records the step. |
| `start_sign_in()`, `password_step()` | Mark where the user signs in. |
| `add_debug_log(tag, file, line, expression?, message?)`, `list_debug_logs(tag?)`, `remove_debug_logs(tag?)` | Adds, lists and removes debug logs. |

## Steps to a bug

Some bugs only show after a few taps. Record them once and Replay does them again on every run, so a run before
the fix and a run after it reach the same screen.

```sh
replay run TASK-123 --record deck-bug
```

Replay launches the app, shows its screen and takes commands, one per line:

```text
tap Create a table
tap Deck
done
```

`tap <name>` taps the one element whose label or id is the name. `type <text>` types into the focused field,
`swipe <up|down|left|right> [name]` swipes on an element or the whole screen, and `screen` shows what is on screen.
`done` saves the steps, as does Ctrl+D. Ctrl+C ends without saving. Replay lists the commands when recording starts.

Then replay the steps and compare the two runs:

```sh
replay run TASK-123 --steps deck-bug
replay compare previous last --markdown
```

Each step is saved by what it acted on, never by a position. A replay waits up to 15 seconds for a step's
element. It stops at the first step it can't do, saves a screenshot and taps nothing else in its place.

Replay won't tap or swipe an element that looks risky: one that names a word such as delete, remove, pay, buy,
send or sign out. To do it anyway, record the step with `--confirm`. The word list covers English, Spanish, German,
French, Portuguese and Turkish; in any other language a risky element is not recognized.

## Signing in

Replay won't type into a password field, and the steps never hold a password you enter as below. Send `password`
while recording and Replay asks:

```text
Sign in on the simulator. When you're fully signed in, press Enter.
```

Sign in on the simulator yourself, then press Enter. The steps save only that you signed in there. On every replay,
`replay run` pauses at that step with the same prompt, and takes no screenshot while you sign in.

A replay your agent starts has no terminal to ask in, so it stops at that step. Replay installs over the app, so a
session you signed into on its simulator stays: start those runs already signed in. Use a test account.

Replay knows a password field by its type. It can't tell a password shown as plain text, or a PIN pad made of
buttons: use `password` there too. It also never types text after a return or tab, which could reach a password
field, so type each field's text on its own.

## Debug logs

Your coding agent can add the tagged lines itself and take them out when it's done.

```sh
replay logs add TASK-123 Sources/CartView.swift:42 total --expression cart.total
```

```swift
let _ = print("[TASK-123] total: \(cart.total)") // replay-log:3f9a01c27be4d590
```

Replay writes the line in the file's own language: Swift, Kotlin, Java, JavaScript or TypeScript. `replay logs
remove` deletes a line only if it is still exactly as Replay wrote it. A line you edited since is left in place
and listed for you to remove by hand.

Replay refuses a line where a statement can't go, and names the nearest line it would take. It refuses a line
inside a comment or a string, and a line that carries on the one before it or follows one that ends open. It also
refuses the line after an `if`, `else`, `for`, `while`, `when`, `switch` or `guard` line that doesn't end in
`{`, `}` or `;`. These are cheap checks, not a parser.

To stop a commit while debug logs remain, put this in `.git/hooks/pre-commit` and make it executable. A hook
checks the current folder, so your app must be at the root of its
repository. Replay never installs hooks itself.

```sh
#!/bin/sh
exec replay logs check
```

If the hook can't find `replay`, use its full path, which `which replay` prints.

## Project settings

`replay.json` in your app's folder sets how Replay treats the project. Every field is optional, and without the
file Replay uses its defaults.

```json
{
  "network": false,
  "hideFields": ["cust_ref", "loyalty_number"]
}
```

| Field | Default | What it does |
| --- | --- | --- |
| `network` | `true` | `false` turns off recording the app's requests: runs save no network log, and their notes say "Network log off for this project." |
| `iosFolder` | `ios` | The folder inside your app's folder that holds the Xcode project, looked in when your app's folder has none of its own, such as `iosApp` or `ios/App`. Replay's own files stay in your app's folder. |
| `hideFields` | None | Field names whose values the network log saves as `[hidden]`, beside the built-in personal ones such as `email` or `userId`. A name matches by its word parts, so `cust_ref` also hides `custRef` and `order_cust_ref`. |
| `analytics` | None | Which requests carry analytics events and where each event's name and properties are, for `replay events`. For an array of `{"event", "properties"}` objects, sent as the JSON body or in the form field `data` (plain or base64): `{"requests": [{"urlContains": "api.example.com/track", "preset": "event-properties-array"}]}`. Otherwise give `body` (`event`, `array` or `batch` with `list`), `name` and `properties`, plus `formField` or `queryField` when the JSON is in a form field or an address parameter; see the library's README. Events can also come from the run's saved log lines, `"lines": [{"marker": "event:", "format": "name-json"}]` for a line such as `[TASK-1] event: fold_completed {"steps": 32}`, or `"format": "json"` with `name` and `properties` paths. A line only shows the app called its tracking code, not that the event was sent; runs save only lines holding their tag. With this section and the network log on, a run that ends on its own (not stopped by you, not ended by the app) sends the app to the background before quitting it and waits 3 to 10 s for its requests to finish, as analytics libraries send queued events then; the run's notes say how long. |

Replay checks the file before building and names each field it can't use.

## React Native

Run Replay from your app's folder, the one with `package.json`. It builds the Xcode project in `ios/` (set
`iosFolder` in `replay.json` for another folder), and keeps `.replay/` and `replay.json` beside `package.json`, so
debug logs can go in your JavaScript and TypeScript files.

- **Start Metro first** (`npx react-native start`). Replay builds the debug configuration, which loads your
  JavaScript from Metro; without it the app opens on the red "No script URL provided" screen and your JavaScript
  never loads.
- **`console.log` lines holding the tag are captured**, as `log` lines: `console.log("[TASK-123] total:", total)`.
- **`fetch` requests are in the network log**, and with an `analytics` section in `replay.json`, the events they
  send are read from them. The app's requests to Metro, on `localhost:8081` by default, are there too.
- **A JavaScript error doesn't crash a debug build.** The app shows the red error screen and keeps running, so the
  run doesn't end as crashed. The error's message is captured only when it holds the tag, so log errors with
  the tag where you catch them.

## Where things go

In your app's folder:

| Path | What it holds | In git |
| --- | --- | --- |
| `replay.json` | The project's settings. | Commit it. |
| `.replay/steps/<name>.json` | Recorded steps, with any text typed through Replay. | Commit it with the bug, once you've read it. |
| `.replay/debug-logs.json` | The debug logs Replay added. | Not ignored by Replay. |
| `.replay/runs/<n>.log` | A run's tagged lines. | Kept out. |
| `.replay/runs/<n>/` | A launched run's screenshots (`first-log.png`, `end.png`), its requests (`network.jsonl`, secrets hidden), and `crash.ips` when the app crashed. | Kept out. |
| `.replay/screenshots/` | The screen a replay stopped on. | Kept out. |
| `.replay/compare/<a>-<b>.png` | Two runs' screenshots side by side. | Kept out. |

Replay keeps `runs`, `screenshots` and `compare` out of git with a `.gitignore` in each folder. They show your
app's screens, and a crash report names your Mac's user. To stop tracking files committed earlier, run
`git rm -r --cached --ignore-unmatch .replay/runs .replay/screenshots .replay/compare`.

On your Mac:

- A simulator named `Codual Replay iPhone`. Replay creates it the first time it launches your app, and launches
  and taps only there. It never changes a simulator of yours; `--attach` and `tail` only read the log of one.
- A cache folder, `~/Library/Caches/codual-replay`, with builds of your app, of Replay's helper and of the
  library that records your app's requests. Set `REPLAY_CACHE_DIR` to use another folder.
- A lock file, `~/Library/Caches/codual-runner/locks/replay.lock`.

To remove the simulator and the cache:

```sh
xcrun simctl delete "Codual Replay iPhone"
rm -rf ~/Library/Caches/codual-replay
```

## When the app crashes

When the app crashes during a launched run, Replay saves the simulator's crash report with the run and names the
crash:

```text
The app crashed: EXC_BAD_ACCESS at CartView.total (CartView.swift:42). Crash report saved with run 9.
```

Other Codual tools use the same check from the library, for apps they launch themselves. See
[`@codual/replay`](packages/logs/README.md).

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md). Report a security problem privately, as [SECURITY.md](SECURITY.md) says.
Apache-2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE).
