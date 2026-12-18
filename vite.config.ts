import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import honox from "honox/vite";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { defineConfig, type Plugin, type PluginOption } from "vite";

/**
 * HonoX は @hono/vite-dev-server を常に組み込むが、
 * 開発サーバーは @cloudflare/vite-plugin に任せるため取り除く
 */
const honoxWithoutDevServer = (options: Parameters<typeof honox>[0]): PluginOption[] =>
  honox(options).filter(
    (plugin) =>
      !(
        plugin &&
        typeof plugin === "object" &&
        "name" in plugin &&
        plugin.name === "@hono/vite-dev-server"
      ),
  );

/**
 * dist/.vite/manifest.json は Worker のビルド時に埋め込むためだけのもの。
 * 静的アセットとして公開しないよう、client 環境の出力から取り除く
 */
const stripViteManifestFromAssets = (): Plugin => ({
  name: "gidoku:strip-vite-manifest-from-assets",
  applyToEnvironment: (environment) => environment.name === "client",
  async writeBundle(options) {
    if (options.dir) await rm(join(options.dir, ".vite"), { recursive: true, force: true });
  },
});

const clientInput = ["/app/client.ts", "/app/style.css"];

export default defineConfig(({ command, mode }) => {
  // 1 回目: `vite build --mode client` で island 用のクライアントバンドルと manifest を dist/ に出力する
  if (mode === "client") {
    return {
      plugins: [honox({ client: { input: clientInput } }), tailwindcss()],
      oxc: { jsx: { importSource: "hono/jsx/dom" } },
    };
  }

  // 2 回目: Worker のビルドと開発サーバー（設定は cloudflare.config.ts）
  return {
    plugins: [
      honoxWithoutDevServer({ client: { input: clientInput } }),
      tailwindcss(),
      cloudflare(),
      stripViteManifestFromAssets(),
    ],
    environments: {
      client: {
        // island は動的 import のため起動時の走査で見つからない。
        // 初回アクセス時に再最適化が走ると hono/jsx/dom が二重に読み込まれ、ハイドレーションが壊れる
        optimizeDeps: {
          include: [
            "@lordicon/element",
            "honox/client",
            "honox/vite/components",
            "hono/jsx/dom",
            "hono/jsx/jsx-dev-runtime",
          ],
        },
      },
      ssr: {
        // routes は import.meta.glob で遅延読み込みされるため、起動時に app/ 全体を走査して
        // 依存の事前バンドルを一度で済ませる（途中で再最適化されると Worker が読み込みに失敗する）
        optimizeDeps: {
          entries: ["app/**/*.{ts,tsx}", "!app/**/*.test.ts", "!app/test/**"],
          // HonoX が変換時に差し込む import は走査で見つからないため明示する
          include: ["hono/utils/http-status", "honox/vite/components"],
        },
      },
    },
    // ビルド時は 1 回目の出力（public/ のコピーを含む）をそのまま静的アセットにする
    publicDir: command === "build" ? "dist" : "public",
    oxc: { jsx: { importSource: "hono/jsx" } },
  };
});
