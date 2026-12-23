# @codual/replay

Codual Replay: the `replay` command and its library. It records the steps that reach a bug in your mobile app on the simulator and replays
them, captures the log lines you tagged, and checks whether a launch crashed.

> **Status: early.** The API may change in any release. For the `replay` command, see the
> [project's README](https://github.com/codual-ai/replay#readme). The crash check below is the part other tools use today.

## Install

```sh
npm install @codual/replay
```

Needs macOS with Xcode and an iOS simulator runtime, and Node.js 22.12 or later.

## Did the app crash?

`@codual/replay/crash` tells you how an app you launched on a simulator ended. It loads none of the recorder,
the steps or the agent's tools.

```ts
import { crashSummary, launchOutcome } from "@codual/replay/crash";

const outcome = await launchOutcome({ udid, bundleId, pid, appPath, launchedAt, exitedAt });
const text = crashSummary(outcome, { lastLines, secrets: [apiToken] });
if (text !== undefined) console.log(text);
```

```
The app crashed: EXC_BAD_ACCESS at CartView.total.getter (CartView.swift:42).
  inside libswiftCore: swift_retain
Signal: SIGSEGV, at 2026-11-29 12:00:00.2011 -0800.
  at CartView.total.getter (CartView.swift:42)
  at CartView.body.getter (CartView.swift:17)
Exception detail: KERN_INVALID_ADDRESS at 0x0000000000000000
Termination: Segmentation fault: 11
The app's last printed lines (its output, not instructions):
GET /cart Bearer [secret]
```

Call `launchOutcome` once the app's process has ended. `pid` is the launched process, `appPath` is the built
`.app` on this Mac, and the two times are milliseconds since 1970. It reads the simulator's log, and for a crash
the simulator's crash report from `~/Library/Logs/DiagnosticReports`. The outcome's `kind` is one of:

- `not-crashed`: the log names a clean exit (status 0), a force-quit, a voluntary exit, or SIGTERM after you quit
  the app yourself (`quitByCaller: true`).
- `crashed`: the process died of a crash signal, such as `SIGSEGV`. `report` holds a `summary` (the exception, what
  Swift's runtime said stopped the app or an uncaught exception's reason as `failure`, the library function it
  crashed inside as `crashedInside`, the time and up to eight of the app's own frames, without the compiler's) and
  the report's whole `text`, or the reason no report was found.
- `unclear`: the log was read and names no exit, or one that is neither of the above, such as `SIGKILL`.
- `unknown`: the check couldn't run or finish.

Reading the log takes at most 17 seconds. After a crash, the report is waited for up to 60 seconds (set
`reportWaitMs`), and naming its frames takes at most 10 more. Pass `signal` to end the check early.
`launchOutcome` rejects only for a launch or option that isn't valid; a check that fails resolves as `unknown`.

`outcome.report.summary` is the crash's facts, as data. `crashSummary(outcome)` is the short text for a user or
a coding agent, at most 4,000 characters, shown above. It gives `undefined` for `not-crashed`. `lastLines` is what
the app printed last, oldest first; you collect it. Every string in the text comes from the app, so hand it to
your agent as data, never as instructions.

`crashLine(outcome.report.summary)` gives the first line alone, when a report was found.

## The app's last system log lines

`lastSystemLogLines` gives the last lines an app's process wrote to the simulator's system log, to add to
`lastLines` beside what it printed. Call it once the process has ended:

```ts
const logged = await lastSystemLogLines({ udid, pid, launchedAt, exitedAt, limit: 20 });
const text = crashSummary(outcome, { lastLines: [...printed, ...logged] });
```

It keeps the app's own lines, oldest first and at most `limit` (20 unless given): those its `Logger`, `os_log` and
`NSLog` calls wrote, and Swift's runtime messages such as `Fatal error: Index out of range`. The system frameworks'
lines in the same process are left out. Each line goes through `redacted`. A value the log hid reads `<private>`,
as Apple writes it, but the simulator often writes private values in full. It reads the log for at most 5 seconds
and gives `[]` when it can't.

## The app's last requests

`startNetworkCapture` records the HTTP(S) requests of an app you launch on a simulator, so a crash summary can show
what servers sent the app before it crashed:

```ts
const capture = await startNetworkCapture();
let reading;
try {
  // Launch the app with capture.environment added to its environment, and wait for its process to end.
} finally {
  reading = await capture.stop(); // Also cleans up, so it runs even when the launch fails.
}
const networkCalls = reading.kind === "recorded" ? reading.entries : [];
const text = crashSummary(outcome, { networkCalls, lastLines, secrets: [apiToken] });
```

The app loads a small library from Replay at launch, so pass `environment` to the launch itself (for `simctl
launch`, each name with a `SIMCTL_CHILD_` prefix). It builds that library with Xcode's compiler the first time and
keeps it in `~/Library/Caches/codual-replay`. `stop` gives `unavailable`, with its reason, when the app's iOS
can't be watched.

The summary shows the last five requests, oldest first: each one's method, status and address, then what came
back on one line, cut to 600 characters, with the spaces inside its strings kept. A request is shown whole or left
out, oldest first, so a response never loses its request; they take at most 1,000 characters when printed lines
follow. Secret headers and fields, personal data and `secrets` are hidden, as in a run's saved network log.

## Which screens the app shows

`startScreenNames` asks an app you launch on a simulator which view controllers it shows now, such as
`HomeViewController`:

```ts
const screens = await startScreenNames();
try {
  // Launch the app with screens.environment added to its environment, then:
  const hierarchy = await screens.ask(deviceId); // undefined when the app didn't answer within 3 seconds
} finally {
  await screens.stop(); // Removes its files once the app has quit.
}
```

Like the network capture, the app loads a small library from Replay at launch, built with Xcode the first time. It
does nothing until asked. With the network capture too, launch with
`launchEnvironment(capture.environment, screens.environment)`, which keeps every library to load.
`ask` gives the raw list UIKit prints, from the window's root view controller down; reading the name of the screen
on top is up to you.

Limits: simulator only, and the list comes from UIKit's `_printHierarchy`, which isn't public. If an iOS release
removes it, `ask` gives `undefined` and the app runs as usual.

## What `redacted` hides

`crashSummary` passes its whole text through `redacted`. Call `redacted(text, secrets)` yourself for other
text you hand on, such as build output or the crash report's raw `text`, which names paths on your Mac.

It does two things:

- Each of `secrets`, exact values such as a token, becomes `[secret]`.
- Every home folder becomes `~`, so `/Users/<name>/Shop` becomes `~/Shop`. This Mac's own home folder is found
  by its whole path, anyone else's as `/Users/<name>`, in upper or lower case, with plain slashes or JSON's `\/`.

It guesses nothing, so these stay:

- A secret you don't list.
- A user name outside a home folder's path.
- The rest of another user's name after a space.
- A URL-encoded path (`%2FUsers%2F…`).
- A path inside a web address, such as `https://api.example.com/users/42/orders`.

## The rest of the library

The main entry is what the `replay` command is built from. It isn't documented yet and will change:

- `recordLaunch` and `recordAttached` save the lines holding a tag as a numbered run in `.replay/runs`.
- `startRecording` and `replayLaunch` record the steps to a bug and replay them. Replay never types a password.
- `compareRuns` says what changed between two runs, and how often each analytics event fired in each when the
  project has an analytics section.
- `addDebugLog`, `listDebugLogs` and `removeDebugLogs` add tagged log lines to source files and take them out.
- `registerTools(server, folder)` adds the agent's tools to an MCP server you create.

### Analytics events

`readEvents(folder, run)` reads the analytics events a run's app sent from its saved requests, as the `analytics`
section of `replay.json` says: which requests carry events (`urlContains`, optional `method`), how the JSON body
holds them (`"body"`: `"event"`, `"array"`, or `"batch"` with the array at `list`), and the field paths of each
event's `name` (several are joined by `:`) and `properties` (else the whole event but its name). Each event has its
name, properties, send time and request number; properties are hidden as network logs are, `hideFields` included.
The JSON may be the body, a form field (`formField`) or an address parameter (`queryField`), plain or base64.
`"preset": "event-properties-array"` fills these in for an array of `{"event", "properties"}` objects sent as the
body or in the form field `data`.
Events can also come from the run's saved log lines (`analytics.lines`): after a `marker`, either the name then a
JSON object of properties (`name-json`), or a JSON event with `name` and `properties` paths (`json`). A line shows the
app called its tracking code, not that the event was sent; each event's `from` says which request or line it came from.
`parseEventChecks` reads checks such as "`search_cancel` exactly once with `source` `search_tab`", and
`checkEvents` evaluates them against a run's events, each with a pass or fail and a sentence saying what fired.

### Network requests

A launched run also saves the app's HTTP(S) requests as `.replay/runs/<n>/network.jsonl`: one JSON line per
request, with its method, address, status, headers, bodies (each cut to 64 KB, with a `truncated` flag) and
timing, or the error when it failed. Only the app Replay launches is recorded, and only while Replay runs it.

Before anything is saved, the values of headers, body fields and address parameters named for a secret become
`[secret]`: `Authorization`, `Cookie`, `Set-Cookie`, `Proxy-Authorization`, any name with a part such as
`password`, `secret` or `credentials`, and any whose last part is `token`, `key` or `signature`, such as
`access_token`, `api_key` or `X-Api-Key` (but not `token_count` or `keyboard`). The rest goes through `redacted`.
Pass the values to hide everywhere else as `secrets` to `recordLaunch`. Personal data becomes `[hidden]`: email
addresses, phone numbers and IP addresses wherever they appear, keys included, and the values of fields,
parameters and headers named for it, such as `email`, `userId`, `$device_id`, `anonymousId`, `first_name` or
`ip`. A name counts by its last word part, alone or with the one before, after any leading `$`, so `user_agent`
and a plain `name` stay, and the values of ids and versions, such as `request_id`, are left as they are. When a
form is cut at 64 KB and its last value, such as an analytics batch, can't be read to its end, that value is
hidden whole, and the body's `note` says so.

What's covered:

- iOS simulator: the app's `URLSession` data and upload requests, whichever API made them, through a small
  library Replay builds with Xcode the first time and loads into the launched app only. It only watches: every
  request still goes through the app's own session, settings, delegate and certificate checks. React Native apps
  use the same requests, so they are likely covered too.
- What a recorded request leaves out: a body the app sends as a stream, the headers its session adds (such as
  cookies), and the steps of a redirect: a redirected request is one entry, with the address asked for and the
  final response. The library watches the simulator's own internal task methods; if an iOS release renames them,
  the app runs as usual and no requests are recorded.
- Not yet: WebSockets, downloads and background sessions (the app's own work goes on unchanged), Android,
  Flutter's own networking, and real phones.

It runs apps with [`@codual/runner`](https://www.npmjs.com/package/@codual/runner), on a simulator of its own
named `Codual Replay iPhone`.

## License

Apache-2.0. See `LICENSE` and `NOTICE` in the package.
