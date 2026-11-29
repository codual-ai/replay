# Codual Replay: agent instructions

Replay is a coding agent's debug loop for mobile apps. A developer tags log lines with a task, such as
`print("[TASK-123] cart total: \(total)")`; Replay runs the app on Codual's own simulator, captures only the lines
holding `[TASK-123]`, saves them as a numbered run, and hands them to the agent over MCP.

## Layout

- `packages/runner`: builds the app and runs it on Replay's own simulator. A copy of the parts of Constellation's
  runner that Replay needs, until `@codual/runner` is published.
- `packages/logs`: captures tagged lines from the app's output and the unified log, saves runs, adds and removes
  debug logs (`src/debug-logs`), and the agent's tools over MCP.
- `apps/cli`: the `replay` command.

## Rules

- **Readability first.** Clear types, small modules with one job, plain code over clever code. No comments that
  narrate; add one only for a non-obvious why.
- **Small pull requests**, one thing each, under about 500 lines.
- **Never name other companies' products** in code, docs, commits or pull requests.
- Parse anything from outside (files, JSON, tools, agents) with a zod schema; no `any`, no casts on outside data.
- Tools run with `execFile` or `spawn`, never through a shell; a tag only reaches a predicate after `parseTag`.
- Replay only launches apps on its own simulator, and every process it starts stops on every exit path.
- Every guarantee has a test that fails without it.
- US spelling.

## Checks

Run `pnpm check` (lint, typecheck, test) before every pull request; CI also runs `pnpm build`.
