import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    exclude: [".agents/**", ".claude/**", "tests/e2e/**", "node_modules/**"],
    environment: "node",
  },
});
