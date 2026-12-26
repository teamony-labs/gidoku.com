import { Hono } from "hono";
import { setCookie, deleteCookie, getCookie } from "hono/cookie";
import type { HonoContext } from "../../types/env";
import { userRepo } from "../db/repositories";
import { authMiddleware } from "../lib/auth";
import { validator, getValidated } from "../lib/validator";
import { oauthProviderParamSchema, oauthCallbackSchema } from "./schemas";
import type { OAuthProvider, OAuthCallbackInput } from "./schemas/auth";
import { deleteSession, regenerateSession, SESSION_COOKIE_OPTIONS } from "../lib/session";
import { toUserDto } from "../lib/mapper";
import { successResponse, errorResponse } from "../lib/response";
import * as oauthService from "../services/oauth";
import { authRateLimiter } from "../lib/rate-limit";

const app = new Hono<HonoContext>();

// 認証エンドポイントにRate Limiting適用
app.use("*", authRateLimiter);

const OAUTH_STATE_COOKIE = "oauth_state";
const OAUTH_STATE_TTL = 600;

const OAUTH_STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "Lax" as const,
  path: "/api/auth",
  maxAge: OAUTH_STATE_TTL,
};

/**
 * ログアウト
 * POST /api/auth/logout
 */
app.post("/logout", authMiddleware, async (c) => {
  const sessionId = getCookie(c, "session_id");

  if (sessionId) {
    await deleteSession(c.env.KV, sessionId);
  }

  deleteCookie(c, "session_id", { path: "/" });

  return successResponse(c, { loggedOut: true });
});

/**
 * セッション確認
 * GET /api/auth/session
 */
app.get("/session", authMiddleware, async (c) => {
  const user = c.get("user");
  return successResponse(c, {
    authenticated: true,
    user: toUserDto(user),
  });
});

/**
 * OAuth認証開始
 * GET /api/auth/:provider
 */
app.get("/:provider", validator("param", oauthProviderParamSchema), async (c) => {
  const provider = c.req.param("provider") as OAuthProvider | undefined;
  if (provider !== "github" && provider !== "google") {
    return errorResponse(c, "Invalid provider", "INVALID_PROVIDER", 400);
  }
  const state = crypto.randomUUID();

  // stateをセッションに保存（CSRF対策）
  await c.env.KV.put(`oauth_state:${state}`, provider, {
    expirationTtl: OAUTH_STATE_TTL,
  });

  // stateをブラウザのCookieにも紐付け、コールバック時に同一ブラウザからの
  // リクエストであることを検証する（ログインCSRF / セッション固定化対策）
  setCookie(c, OAUTH_STATE_COOKIE, state, OAUTH_STATE_COOKIE_OPTIONS);

  const authUrl = oauthService.getAuthUrl(provider, state, c.env);

  return c.redirect(authUrl);
});

/**
 * OAuthコールバック
 * GET /api/auth/:provider/callback
 */
app.get(
  "/:provider/callback",
  validator("param", oauthProviderParamSchema),
  validator("query", oauthCallbackSchema),
  async (c) => {
    const provider = c.req.param("provider") as OAuthProvider | undefined;
    if (provider !== "github" && provider !== "google") {
      return errorResponse(c, "Invalid provider", "INVALID_PROVIDER", 400);
    }
    const { code, state } = getValidated<OAuthCallbackInput>(c, "query");

    // state検証（CSRF対策）
    // 1. KVに保存されたstateか（サーバー発行のstateであること）
    const savedProvider = await c.env.KV.get(`oauth_state:${state}`);
    if (savedProvider !== provider) {
      return errorResponse(c, "Invalid state", "INVALID_STATE", 400);
    }

    // 2. 同一ブラウザが開始したフローか（Cookieに紐付いたstateと一致すること）
    const cookieState = getCookie(c, OAUTH_STATE_COOKIE);
    if (!cookieState || cookieState !== state) {
      return errorResponse(c, "Invalid state", "INVALID_STATE", 400);
    }

    await c.env.KV.delete(`oauth_state:${state}`);
    deleteCookie(c, OAUTH_STATE_COOKIE, { path: "/api/auth" });

    try {
      // アクセストークン取得
      const accessToken = await oauthService.getAccessToken(provider, code, c.env);

      // ユーザー情報取得
      const oauthUser = await oauthService.getUser(provider, accessToken);

      // 既存ユーザー検索
      let user = await userRepo.findByProvider(c.env.DB, provider, oauthUser.providerId);

      if (!user) {
        // 新規ユーザー作成
        const now = new Date().toISOString();
        user = await userRepo.create(c.env.DB, {
          id: crypto.randomUUID(),
          username: await generateUniqueUsername(c.env.DB, oauthUser.username),
          email: oauthUser.email,
          name: oauthUser.name,
          bio: oauthUser.bio || null,
          avatar_url: oauthUser.avatarUrl || null,
          provider,
          provider_id: oauthUser.providerId,
          created_at: now,
          updated_at: now,
        });
      }

      // セッションを再生成
      // 既存のセッションがあれば削除して新しいセッションを作成
      const oldSessionId = getCookie(c, "session_id");
      const sessionId = await regenerateSession(c.env.KV, oldSessionId, user.id);

      // Cookie設定
      setCookie(c, "session_id", sessionId, SESSION_COOKIE_OPTIONS);

      // フロントエンドへリダイレクト
      return c.redirect(`${c.env.APP_URL}/`);
    } catch (error) {
      console.error("OAuth error:", error);
      return c.redirect(`${c.env.APP_URL}/login?error=auth_failed`);
    }
  },
);

/**
 * ユニークなユーザー名を生成
 */
async function generateUniqueUsername(db: D1Database, baseUsername: string): Promise<string> {
  // 無効な文字を除去
  let username = baseUsername.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 20);

  if (username.length < 3) {
    username = "user";
  }

  let candidate = username;
  let counter = 1;

  while (await userRepo.isUsernameTaken(db, candidate)) {
    candidate = `${username}${counter}`;
    counter++;
    if (counter > 1000) {
      // 無限ループ防止
      candidate = `${username}${Date.now()}`;
      break;
    }
  }

  return candidate;
}

export default app;
