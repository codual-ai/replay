# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## @codual/replay 0.1.5 - 2026-12-23

### Added

- `startScreenNames` asks an app launched on the simulator which view controllers it shows. `launchEnvironment` lets
  it run alongside the network capture.

## @codual/replay 0.1.4 - 2026-12-10

The first release with the `replay` command: `npm install -g @codual/replay` installs it with the library.
Uses `@codual/runner` 0.7.1, which reuses only the simulator it created and retries when the simulator is busy.

### Added

- A React Native section in the README: run from the app's folder, start Metro first, and what a run captures.
- A crash from an exception nothing caught names its reason, from the simulator's log: `The app crashed: Error: boom
  at …` for a JavaScript error, or `*** -[__NSArrayM objectAtIndex:]: index 5 beyond bounds [0 .. 2] at …`, not
  only `EXC_CRASH`.
- Run from your app's folder when its Xcode project is in a folder inside it: Replay looks in `ios`, or in the folder
  `iosFolder` names in `replay.json`, such as `iosApp` or `ios/App`. `.replay/`, `replay.json` and debug logs stay in
  your app's folder.
- With an `analytics` section in `replay.json` and the network log on, a run that ends on its own sends the app to the background and waits
  (3 to 10 s) for its requests to finish before quitting it, so events an analytics library queued are sent within
  the run. The run's notes say how long it waited, or how many requests were still in progress.
- Analytics events from a run's saved log lines (`analytics.lines` in `replay.json`): a marker, then the event's
  name and JSON properties, or a JSON event. A line shows the app called its tracking code, not that the event was
  sent. `replay events`, checks, `get_events` and `compare` show where each came from (`#5` or `line 12`).
- Analytics events in a form field or an address parameter, plain or base64 (`formField`, `queryField`), and the
  `event-properties-array` preset for an array of `{"event", "properties"}` objects. Network logs now hide personal
  data inside JSON a form field or parameter holds, instead of the whole value.
- Network logs and analytics events hide `distinct_id` like `user_id`, and an email address even in an id or
  version field such as `request_id`.
- Compressed (gzip, deflate) request bodies are saved decoded, so their events can be read.
- `replay compare` and `compare_runs` show how often each analytics event fired in the two runs (changed, new,
  gone; unchanged with `--all`) when `replay.json` has an analytics section. Property values aren't compared.
- `get_events` over MCP shows a run's analytics events, grouped or one line each, and checks them as
  `replay events --expect` does.
- `replay events <run> --expect <checks.json>` checks a run's events (exact name, `never`, exactly or at least
  N times, property values) and fails when any check fails, saying what fired instead.
- `replay events <run>` shows the analytics events a run's app sent, grouped by name with counts and requests;
  `--list` shows each event, `--json` prints them in full, `--name` filters.
- Analytics events: `readEvents` turns a run's saved requests into events (name, properties, request), as the
  `analytics` section of `replay.json` describes them, personal data hidden.
- `replay.json`, the project's settings: `"network": false` turns off recording the app's requests, and
  `hideFields` names more fields whose values are saved as `[hidden]`. `--no-network` turns recording off for one run.
- Network logs: a launched run saves the app's HTTP(S) requests, secrets hidden (iOS simulator for now). `replay
  network <run>` and `get_network` over MCP list them, filtered by address, status and method.
- Password steps: Replay never types or saves a password. `password` (`start_sign_in` and `password_step` over MCP)
  marks where the user signs in on the simulator themselves; `replay run` pauses there, with no screenshots, until
  they press Enter, and a replay with no terminal stops there.
- Text after a return or tab is never typed or saved, on any screen, since it could reach a password field: type
  each field's text on its own. A replay stops at a saved step that has such text, typing none of it. Text may
  still end with a return, except beside a password field.
- `replay logs <tag> [folder]`: builds and launches the app on Replay's own simulator, shows the lines holding
  `[tag]` from `print()` and the unified log as they come, and saves them in time order as a numbered run in
  `.replay/runs`.
- `replay logs <tag> --attach`: the same for the app already running on the booted simulator, from the unified log.
- `replay mcp`: the agent's tools `run_and_collect`, `tail`, `get_run` and `list_runs`, over stdio.
- Debug logs: `add_debug_log`, `list_debug_logs` and `remove_debug_logs` for the agent, and `replay logs add|list|remove|check`,
  add tagged log lines to Swift, Kotlin, Java, JavaScript and TypeScript source, marked so removing them leaves
  the code exactly as it was.
- `replay compare <runA> <runB>` and the agent's `compare_runs`: what changed between two runs, lines paired by
  label rather than position, with `--markdown` for a pull request.

### Fixed

- A run on iOS 27 no longer ends as "Couldn't tell whether the app crashed": quitting the app there logs SIGTERM,
  which counts as a quit when Replay quit the app. A SIGTERM the app got any other way stays unclear.
- Event checks: a note that can't hide events, such as "Run 3 made no requests.", no longer makes a check unsure,
  and a check that might be met by events that weren't recorded is unsure, not failed.
- Event checks: an event whose checked value is known to differ no longer counts as a possible match because another
  checked value is hidden.
- Events in an address parameter are read when the host, an IP address, is saved as `[hidden]`.
- `replay events --help` says events come from log lines too, and `get_network` says personal data shows as
  `[hidden]`.
- Network logs no longer save passwords and tokens: values of fields and parameters named for a secret
  (`password`, `client_secret`, `access_token`, `api_key` and the like) become `[secret]` in bodies, forms and
  addresses, by the same rule as headers.
- Network logs hide personal data that slipped through: names with a leading `$` (`$device_id`), anonymous ids,
  email addresses used as JSON keys, and a form value cut at 64 KB before it could be read, which is now hidden
  whole with a note.
- Network logs and analytics events also hide install and app-instance ids; session ids stay visible.
- Saved network logs no longer keep personal data in plain text: email addresses, phone numbers, IP addresses
  and the values of fields named for personal data (such as `email`, `userId` or `device_id`) become `[hidden]`.
- Screenshots (`.replay/screenshots`) and comparison pictures (`.replay/compare`) are kept out of git, as runs are.
  To stop tracking pictures already committed: `git rm -r --cached .replay/screenshots .replay/compare`.
- First-run mistakes get one plain sentence: an unknown option, a folder that isn't there, a Mac without Xcode, or a
  folder with no app. Every command shows its help for `--help` or `-h`.

## @codual/replay 0.1.3

### Added

- `startNetworkCapture` in `@codual/replay/crash` records the requests of an app you launch on a simulator, and
  `crashSummary` takes them as `networkCalls`: the summary shows the app's last five requests and what came back,
  with secrets and personal data hidden.

## @codual/replay 0.1.2

### Added

- `lastSystemLogLines` on `@codual/replay/crash`: the last lines an ended app wrote to the system log (`Logger`,
  `os_log`, `NSLog`), to add to `crashSummary`'s `lastLines`.
- `quitByCaller` for `launchOutcome`: say you quit the app yourself, so a SIGTERM exit counts as that quit.

### Changed

- Runs apps with `@codual/runner` 0.6.0, and takes its Xcode advice from the runner.
- `launchOutcome`'s crash summary gives an uncaught exception's reason as `failure`.

## @codual/replay 0.1.1

### Changed

- Runs apps with `@codual/runner` 0.3.0.

### Fixed

- A crash's summary names the app's own code: the library function it crashed inside, if any, then up to eight of
  its frames, without the compiler's; `crashLine` names the first with a line, such as `Index out of range at
  GameScreen.score(at:) (GameScreen.swift:152)`.

## @codual/replay 0.1.0

The first release of Replay's library, published for Codual's other tools. Its API is early and may change.

### Added

- `@codual/replay/crash`: `launchOutcome` tells another tool whether an app it launched on a simulator crashed,
  with the crash report's summary and text, and `crashLine` puts a summary in one line. It is the check Replay runs
  after its own launches, and loads none of the recorder, the steps or the MCP tools.
- `crashSummary`, on the same entry: a launch's outcome as a short text for a person or a coding agent, with the
  app's top frames, why it died and its last printed lines, at most 4,000 characters, with home folders written as
  `~` and the secrets you list as `[secret]`. `redacted` does that hiding for any other text. The crash's facts, as
  data, are the report's `summary`.
- The main entry, which the `replay` command is built from: `recordLaunch` and `recordAttached` save tagged lines
  as runs, `startRecording` and `replayLaunch` record steps and replay them, `compareRuns` says what changed between
  two runs, `addDebugLog`, `listDebugLogs` and `removeDebugLogs` manage debug logs, and `registerTools` adds the
  agent's tools to an MCP server.
- Runs apps with `@codual/runner` 0.2.0 and uses its sign-in checks, shared by Codual's tools. Xcode doesn't save
  the terminal's environment when the runner's UI-test helper is built or run.
