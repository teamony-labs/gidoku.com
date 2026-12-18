import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./app/server.ts" with { type: "cf-worker" };

/**
 * モードごとの差分
 *
 * - production: `cf deploy`（mode 省略時）/ `vite build`
 * - staging: `--mode staging`
 * - development: `vite` / `cf dev`（ローカル開発）
 * - test: Vitest（@cloudflare/vitest-plugin）
 */
type Stage = "production" | "staging" | "development" | "test";

const toStage = (mode: string | undefined): Stage => {
  if (mode === "staging" || mode === "development" || mode === "test") return mode;
  return "production";
};

const secretOrTestValue = (stage: Stage, testValue: string) =>
  stage === "test" ? bindings.text<string>(testValue) : bindings.secret();

const resources = {
  production: {
    name: "gidoku-com",
    d1: { id: "49c64334-1ca7-4841-9b35-9d5a33ec2cd4", name: "gidoku-db" },
    kv: "ff87f54f4b8844168840502656699f37",
    rateLimitNamespaces: { auth: "819413001", search: "819413002", api: "819413003" },
    githubClientId: "Ov23li1W8sYXe7C1fWlR",
    googleClientId: "494336925174-ovnmt0b3ssdfqfvgtm1n28va40oau4n1.apps.googleusercontent.com",
    appUrl: "https://gidoku.com",
  },
  staging: {
    name: "gidoku-com-staging",
    d1: { id: "12802069-e41c-41f6-aa59-7a339d9f0744", name: "gidoku-db-staging" },
    kv: "1378483b23f24cd59870e141a9634716",
    rateLimitNamespaces: { auth: "819414001", search: "819414002", api: "819414003" },
    githubClientId: "Ov23liq4okvsI8w6kVsC",
    googleClientId: "494336925174-q3f41lih9r2o58unehpr312oncl3mdft.apps.googleusercontent.com",
    appUrl: "https://staging.gidoku.com",
  },
} as const;

export default defineConfig(({ mode }) => {
  const stage = toStage(mode);
  // development / test はローカルシミュレーションのため本番リソース定義を流用する
  const r = stage === "staging" ? resources.staging : resources.production;
  const rateLimitNamespaces =
    stage === "test"
      ? { auth: "819415001", search: "819415002", api: "819415003" }
      : r.rateLimitNamespaces;

  const appUrl = stage === "development" ? "http://localhost:5173" : r.appUrl;

  return {
    worker: {
      name: r.name,
      compatibilityDate: "2025-12-09",
      compatibilityFlags: ["nodejs_compat"],
      entrypoint,
      // staging は Cloudflare Access の内側（staging.gidoku.com）からだけ見られるようにする。
      // workers.dev や Preview URL は Access を通らないため閉じる
      workersDev: stage !== "staging",
      previewUrls: stage !== "staging",
      domains: stage === "staging" ? ["staging.gidoku.com"] : undefined,
      observability: {
        enabled: true,
        logs: { enabled: true, headSamplingRate: 1 },
      },
      env: {
        DB: bindings.d1(r.d1),
        KV: bindings.kv({ id: r.kv }),

        AUTH_RATE_LIMITER: bindings.rateLimit({
          namespace: rateLimitNamespaces.auth,
          simple: { limit: 10, period: 60 },
        }),
        SEARCH_RATE_LIMITER: bindings.rateLimit({
          namespace: rateLimitNamespaces.search,
          simple: { limit: 30, period: 60 },
        }),
        API_RATE_LIMITER: bindings.rateLimit({
          namespace: rateLimitNamespaces.api,
          simple: { limit: 60, period: 60 },
        }),

        // 値はモードごとに変わるため、リテラル型ではなく string として型を生成する
        ENVIRONMENT: bindings.text<Stage>(stage),
        APP_URL: bindings.text<string>(appUrl),
        GITHUB_CLIENT_ID: bindings.text<string>(r.githubClientId),
        GOOGLE_CLIENT_ID: bindings.text<string>(r.googleClientId),
        RAKUTEN_REQUEST_ORIGIN: bindings.text<string>("https://gidoku.com"),

        // ローカル開発では .dev.vars から読み込む。
        // テストは .dev.vars の有無（手元と CI）で結果が変わらないよう固定値を使う
        RAKUTEN_APP_ID: secretOrTestValue(stage, "test-rakuten-app-id"),
        RAKUTEN_ACCESS_KEY: secretOrTestValue(stage, "test-rakuten-access-key"),
        GITHUB_CLIENT_SECRET: secretOrTestValue(stage, "test-github-client-secret"),
        GOOGLE_CLIENT_SECRET: secretOrTestValue(stage, "test-google-client-secret"),
      },
    },
  };
});
