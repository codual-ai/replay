# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- `replay logs <tag> [folder]`: builds and launches the iOS app on Replay's own simulator, shows the lines holding
  `[tag]` from `print()` and the unified log as they come, and saves them in time order as a numbered run in
  `.replay/runs`.
- `replay logs <tag> --attach`: the same for the app already running on the booted simulator, from the unified log.
- `replay mcp`: the agent's tools `run_and_collect`, `tail`, `get_run` and `list_runs`, over stdio.
- Probes: `add_probe`, `list_probes` and `remove_probes` for the agent, and `replay probes add|list|remove|check`,
  add tagged log lines to Swift, Kotlin, Java, JavaScript and TypeScript source, marked so removing them leaves
  the code exactly as it was.
