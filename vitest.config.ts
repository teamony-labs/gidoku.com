import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // cloudflare.config.ts を mode "test" で評価してバインディングを読み込む
  plugins: [cloudflareTest({ config: true })],
  test: {
    globals: true,
    include: ["app/**/*.test.ts"],
    setupFiles: ["./app/test/setup.ts"],
  },
});
