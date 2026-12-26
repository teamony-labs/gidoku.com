import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import middleware from "./_middleware";

describe("public profile cache middleware", () => {
  it("should not allow shared caches to store the page", async () => {
    const app = new Hono();
    app.use("*", ...middleware);
    app.get("/user/:username", (c) => c.text("ok"));

    const res = await app.request("/user/someone");

    expect(res.status).toBe(200);
    const cacheControl = res.headers.get("Cache-Control");
    expect(cacheControl).toBeTruthy();
    expect(cacheControl).toContain("private");
    expect(cacheControl).not.toContain("public");
    expect(cacheControl).not.toContain("s-maxage");
  });
});
