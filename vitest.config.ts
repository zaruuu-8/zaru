import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const pkg = (name: string) =>
  fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "apps/**/*.test.tsx"],
    setupFiles: ["./vitest.setup.ts"]
  },
  resolve: {
    alias: {
      "@zaru/shared": pkg("shared"),
      "@zaru/database": pkg("database"),
      "@zaru/memory": pkg("memory"),
      "@zaru/tool-sdk": pkg("tool-sdk"),
      "@zaru/ai-core": pkg("ai-core"),
      "@zaru/artifact-sdk": pkg("artifact-sdk")
    }
  }
});
