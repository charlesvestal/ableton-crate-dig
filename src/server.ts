import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { DialogState } from "./model.js";

export interface PageServerOptions {
  /** Called with "<method> <path> <status>" for each request, for debugging. */
  onRequest?(line: string): void;
}

export interface PageServer {
  /** `http://localhost:<port>/`. YouTube embeds need a real origin, so the page cannot be a data: URL. */
  url: string;
  close(): Promise<void>;
}

/**
 * Serves the dialog page at `/` and the state at `/state` on 127.0.0.1, random port.
 * Requests with any other Host header are refused, so other sites can't read the
 * state (it holds the Discogs token) through DNS rebinding.
 */
export async function startPageServer(
  html: string,
  state: DialogState,
  options: PageServerOptions = {},
): Promise<PageServer> {
  const page = Buffer.from(html, "utf8");
  const stateJson = Buffer.from(JSON.stringify(state), "utf8");
  let allowedHosts: string[] = [];

  const handle = (req: IncomingMessage, res: ServerResponse) => {
    res.on("finish", () => options.onRequest?.(`${req.method} ${(req.url ?? "").split("?")[0]} ${res.statusCode}`));
    if (!allowedHosts.includes(req.headers.host ?? "")) {
      res.writeHead(403, { "Content-Type": "text/plain" }).end("Forbidden");
      return;
    }
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page);
    } else if (req.method === "GET" && path === "/state") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(stateJson);
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
    }
  };

  const server = createServer(handle);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];

  return {
    url: `http://localhost:${port}/`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
