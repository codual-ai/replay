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
- `replay mcp [folder]`: serve the agent's tools over stdio: `run_and_collect(tag, seconds?)`, `tail(tag, seconds)`,
  `get_run(runId)` and `list_runs(tag?)`.

## Packages

- `packages/runner`: builds your app and runs it on Replay's own simulator.
- `packages/logs`: captures tagged lines, saves runs, and the agent's tools over MCP.
- `apps/cli`: the `replay` command.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
