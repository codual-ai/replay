import { defineConfig } from "vitest/config";

export default defineConfig({
  // Workspace packages resolve to their sources, so tests run without building them first.
  ssr: { resolve: { conditions: ["codual-replay-source"] } },
  test: {
    include: ["packages/*/tests/**/*.test.ts", "apps/*/tests/**/*.test.ts"],
    // Times of day print in local time; one zone keeps the expected text the same on every machine.
    env: { TZ: "UTC" },
    unstubEnvs: true,
    // Capture tests start several real processes each; a loaded machine can take a few seconds for them.
    testTimeout: 15_000,
  },
});
