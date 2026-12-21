import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { defaultSettings, type DialogState } from "../src/model.js";
import { startPageServer } from "../src/server.js";

const state: DialogState = { settings: { ...defaultSettings(), discogsToken: "secret" }, history: [], saved: [], ytDlpFound: true, platform: "mac" };
const html = "<!DOCTYPE html><p>héllo</p>";

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function get(port: number, path: string, host = `127.0.0.1:${port}`, method = "GET", body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: host };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

describe("startPageServer", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  async function start() {
    const server = await startPageServer(html, state);
    close = server.close;
    const match = /^http:\/\/localhost:(\d+)\/$/.exec(server.url);
    expect(match).not.toBeNull();
    return Number(match![1]);
  }

  it("serves the page at /", async () => {
    const port = await start();
    const reply = await get(port, "/");
    expect(reply.status).toBe(200);
    expect(reply.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(reply.body).toBe(html);
  });
  it("serves the state as JSON at /state, not cached", async () => {
    const port = await start();
    const reply = await get(port, "/state", `localhost:${port}`);
    expect(reply.status).toBe(200);
    expect(reply.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(reply.headers["cache-control"]).toBe("no-store");
    expect(JSON.parse(reply.body)).toEqual(state);
  });
  it("ignores a query string", async () => {
    const port = await start();
    expect((await get(port, "/state?x=1")).status).toBe(200);
  });
  it("returns 404 for other paths and methods", async () => {
    const port = await start();
    expect((await get(port, "/other")).status).toBe(404);
    expect((await get(port, "/state", undefined, "POST")).status).toBe(404);
    expect((await get(port, "/open", undefined, "POST", JSON.stringify({ url: "https://brew.sh/" }))).status).toBe(404);
  });
  it("refuses other Host headers", async () => {
    const port = await start();
    expect((await get(port, "/state", "evil.example")).status).toBe(403);
    expect((await get(port, "/state", `evil.example:${port}`)).status).toBe(403);
    expect((await get(port, "/", "localhost:1")).status).toBe(403);
  });
  it("stops listening after close", async () => {
    const port = await start();
    await close!();
    close = undefined;
    await expect(get(port, "/")).rejects.toThrow();
  });
});
