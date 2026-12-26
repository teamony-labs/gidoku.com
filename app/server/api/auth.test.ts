import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import api from "./index";
import { createTestSession, createTestUser, cleanupDatabase } from "../../test/helpers";
import type { ApiResponseDto, AuthSessionDto, LogoutResponseDto } from "../../types/dto";

describe("Auth API Integration", () => {
  beforeEach(async () => {
    await cleanupDatabase(env.DB);
  });

  it("should redirect and store oauth state", async () => {
    const res = await api.request("/auth/github", {}, env);

    expect([302, 307]).toContain(res.status);
    const location = res.headers.get("Location");
    expect(location).toBeTruthy();
    if (!location) {
      throw new Error("Missing redirect location");
    }

    const url = new URL(location);
    const state = url.searchParams.get("state");
    expect(state).toBeTruthy();

    const storedProvider = await env.KV.get(`oauth_state:${state}`);
    expect(storedProvider).toBe("github");

    // stateはブラウザのCookieにも紐付けられる
    const cookie = res.headers.get("Set-Cookie");
    expect(cookie).toBeTruthy();
    expect(cookie).toContain(`oauth_state=${state}`);
    expect(cookie).toContain("HttpOnly");
  });

  it("should return 400 for invalid provider", async () => {
    const res = await api.request("/auth/invalid", {}, env);
    expect(res.status).toBe(400);
  });

  it("should reject callback with invalid state", async () => {
    const state = "state_mismatch";
    await env.KV.put(`oauth_state:${state}`, "github");

    const res = await api.request(`/auth/google/callback?code=123&state=${state}`, {}, env);
    expect(res.status).toBe(400);
    const body = (await res.json()) as ApiResponseDto;
    expect(body.success).toBe(false);
    expect(body.success).toBe(false);
    if (!body.success) {
      expect(body.error.code).toBe("INVALID_STATE");
    }
  });

  it("should reject callback when oauth_state cookie is missing", async () => {
    const state = "state_without_cookie";
    await env.KV.put(`oauth_state:${state}`, "github");

    const res = await api.request(`/auth/github/callback?code=123&state=${state}`, {}, env);
    expect(res.status).toBe(400);
    const body = (await res.json()) as ApiResponseDto;
    expect(body.success).toBe(false);
    if (!body.success) {
      expect(body.error.code).toBe("INVALID_STATE");
    }
  });

  it("should reject callback when oauth_state cookie does not match state", async () => {
    const state = "state_from_attacker";
    await env.KV.put(`oauth_state:${state}`, "github");

    const res = await api.request(
      `/auth/github/callback?code=123&state=${state}`,
      {
        headers: { Cookie: "oauth_state=victim_own_state" },
      },
      env,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as ApiResponseDto;
    expect(body.success).toBe(false);
    if (!body.success) {
      expect(body.error.code).toBe("INVALID_STATE");
    }
  });

  it("should return session info for authenticated user", async () => {
    const user = await createTestUser(env.DB);
    const sessionId = await createTestSession(env.KV, user.id);

    const res = await api.request(
      "/auth/session",
      {
        headers: { Cookie: `session_id=${sessionId}` },
      },
      env,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as ApiResponseDto<AuthSessionDto>;
    expect(body.success).toBe(true);
    if (body.success) {
      expect(body.data.authenticated).toBe(true);
      expect(body.data.user.id).toBe(user.id);
    }
  });

  it("should delete session on logout", async () => {
    const user = await createTestUser(env.DB);
    const sessionId = await createTestSession(env.KV, user.id);

    const res = await api.request(
      "/auth/logout",
      {
        method: "POST",
        headers: { Cookie: `session_id=${sessionId}` },
      },
      env,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as ApiResponseDto<LogoutResponseDto>;
    expect(body.success).toBe(true);
    if (body.success) {
      expect(body.data.loggedOut).toBe(true);
    }
    const session = await env.KV.get(`session:${sessionId}`);
    expect(session).toBeNull();
  });

  it("should return 401 when accessing session without cookie", async () => {
    const res = await api.request("/auth/session", {}, env);
    expect(res.status).toBe(401);
  });
});
