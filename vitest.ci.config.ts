import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "src/**/*.spec.ts"],
    exclude: [
      "**/*.live.test.ts",
      "**/*.live.spec.ts",
      "src/modules/ai/tools/market.tools.test.ts",
      "src/modules/ai/tools/tool-reliability.test.ts",
    ],
    setupFiles: ["./vitest.ci.setup.ts"],
  },
});
