# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- Password steps: Replay never types or saves a password. `password` (`start_sign_in` and `password_step` over MCP)
  marks where the person signs in on the simulator themselves; `replay run` pauses there, with no screenshots, until
  they press Enter, and a replay with no terminal stops there.
- `replay logs <tag> [folder]`: builds and launches the iOS app on Replay's own simulator, shows the lines holding
  `[tag]` from `print()` and the unified log as they come, and saves them in time order as a numbered run in
  `.replay/runs`.
- `replay logs <tag> --attach`: the same for the app already running on the booted simulator, from the unified log.
- `replay mcp`: the agent's tools `run_and_collect`, `tail`, `get_run` and `list_runs`, over stdio.
- Debug logs: `add_debug_log`, `list_debug_logs` and `remove_debug_logs` for the agent, and `replay logs add|list|remove|check`,
  add tagged log lines to Swift, Kotlin, Java, JavaScript and TypeScript source, marked so removing them leaves
  the code exactly as it was.
- `replay compare <runA> <runB>` and the agent's `compare_runs`: what changed between two runs, lines paired by
  label rather than position, with `--markdown` for a pull request.
