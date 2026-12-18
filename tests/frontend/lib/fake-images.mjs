// SPDX-License-Identifier: MIT
/** tests/frontend/lib/fake-images.mjs — fake OpenAI-compatible image engine (/v1/models, /v1/images/generations): base64 PNG images, held back on request. */
import http from "node:http";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function readJson(req) {
  let body = "";
  for await (const chunk of req) body += chunk;
  return JSON.parse(body);
}

/** `hold()` keeps the answers back until the function it returns is called; `received(n)` waits for the n-th request, `abandoned()` for a request dropped before its answer (false after five seconds). */
export async function startFakeImages() {
  const requests = [];
  let gate = Promise.resolve();
  let onRequest = () => {};
  let drop = () => {};
  const dropped = new Promise((resolve) => (drop = resolve));
  const server = http.createServer(async (req, res) => {
    const url = req.url.split("?")[0];
    const reply = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "GET" && url.endsWith("/models")) return reply(200, { data: [{ id: "m", object: "model" }] });
    if (req.method !== "POST" || !url.endsWith("/images/generations")) return reply(404, {});
    const body = await readJson(req);
    requests.push(body);
    onRequest();
    res.on("close", () => res.writableEnded || drop(true));
    await gate;
    if (res.destroyed) return;
    reply(200, { created: 1, data: Array.from({ length: body.n ?? 1 }, () => ({ b64_json: PNG })) });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    hold() {
      let release = () => {};
      gate = new Promise((resolve) => (release = resolve));
      return release;
    },
    async received(n) {
      while (requests.length < n) await new Promise((resolve) => (onRequest = resolve));
    },
    abandoned() {
      return Promise.race([dropped, new Promise((resolve) => setTimeout(resolve, 5000, false))]);
    },
    stop() {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
