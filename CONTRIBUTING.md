# Contributing

Thanks for helping with Codual Replay.

- **Bugs and ideas:** open an [issue](https://github.com/codual-ai/replay/issues).

By taking part, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Checks

CI runs these; run them before a pull request. You need Node 22.12 or later and pnpm.

```sh
pnpm install
pnpm check
pnpm build
```

`pnpm check` runs `lint`, `typecheck` and `test`, and `pnpm format` fixes formatting.
