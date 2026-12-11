# Codual Replay: agent instructions

Replay is a coding agent's debug loop for mobile apps. A developer tags log lines with a task, such as
`print("[TASK-123] cart total: \(total)")`; Replay runs the app on Codual's own simulator, captures only the lines
holding `[TASK-123]`, saves them as a numbered run, and hands them to the agent over MCP.

## Layout

- `packages/logs` (`@codual/replay`, the one published package): builds the app and runs it on Replay's own
  simulator with `@codual/runner`, captures tagged lines from the app's output and the unified log, saves runs, adds
  and removes debug logs (`src/debug-logs`), and the agent's tools over MCP. `src/steps` records the taps that reach
  a bug, by what was tapped, and replays them (`step-file.ts` is the saved format, `target.ts` finds a step's
  element, `risky.ts` guards risky taps). `src/cli` is the `replay` command, the package's `bin`.

## Rules

- **Readability first.** Clear types, small modules with one job, plain code over clever code. No comments that
  narrate; add one only for a non-obvious why.
- **Small pull requests**, one thing each, under about 500 lines.
- **Never name other companies' products** in code, docs, commits or pull requests. The one exception: docs may name
  the app frameworks Replay supports and their tools, such as React Native, Expo and Metro.
- Parse anything from outside (files, JSON, tools, agents) with a zod schema; no `any`, no casts on outside data.
- Tools run with `execFile` or `spawn`, never through a shell; a tag only reaches a predicate after `parseTag`.
- Replay only launches apps on its own simulator, and every process it starts stops on every exit path.
- A replayed step acts only on the one element its target finds, and never on a risky one unless the step was recorded
  with a confirmation; the check runs on the element found, not the saved name.
- Every guarantee has a test that fails without it.
- US spelling.

## Checks

Run `pnpm check` (lint, typecheck, test) before every pull request; CI also runs `pnpm build`.
