// SPDX-License-Identifier: MIT
/** tests/frontend/image-server.mjs — mocked routes for image-verify.mjs: images drawn by the model's tool, a reloaded conversation, the Studio's gallery and creations, the account's preferences. POST /__test/image sets the scenario, GET /__test/calls gives the requests received. */
// Run: PERF_PORT=8934 node tests/frontend/image-server.mjs
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { appliquerEntrees } from "./lib/entrees.mjs";
import { makePng } from "./lib/fake-sd-server.mjs";

const ROOT = decodeURIComponent(new URL("../../apps/frontend", import.meta.url).pathname);
const PORT = Number(process.env.PERF_PORT || 8934);
const MIME = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".json": "application/json",
};
const COLORS = [[59, 130, 246], [16, 185, 129], [245, 158, 11], [239, 68, 68]];

/** `scenario` of the next creation or turn: ok, error, slow (until stopped) or refused (403 before the stream). */
const DEFAULTS = {
  prefs: { ratio: "16:9", side: 1024, n: 1, enhance: false },
  scenario: "ok",
  delay: 120,
};
const emptyCalls = () => ({ turns: [], settings: [], deletes: [], gallery: [], creations: [], dropped: 0 });
let state = structuredClone(DEFAULTS);
let calls = emptyCalls();
let counter = 0;
let created = [];
const gone = new Set(["gone01"]);

const ref = (id, width, height, seed) => ({
  id,
  url: `/api/images/${id}`,
  thumb_url: `/api/images/${id}?thumb=1`,
  width,
  height,
  seed,
  mime: "image/png",
});
const stored = (id, width, height, seed, extra) => ({
  ...ref(id, width, height, seed),
  chat_id: null,
  prompt: "",
  model: "Qwen-Image",
  created_at: 1000,
  source: "generated",
  parent_id: null,
  versions: 0,
  ...extra,
});
const GALLERY = Array.from({ length: 60 }, (_, i) =>
  stored(`gal${i}`, 1024, i % 3 ? 576 : 1024, 300 + i, {
    chat_id: i % 2 ? "img1" : "other",
    prompt: `Image ${i}`,
    created_at: 1000 - i,
  }),
);

/** A conversation from before: an image turn (one image expired), a failed one, then images of the model's tool. */
const OLD_CHAT = {
  id: "img1",
  title: "Phares",
  messages: [
    { role: "user", content: "Un phare sous l’orage", image_request: { size: "1024x576", n: 2, ratio: "16:9", side: 1024 } },
    {
      role: "assistant",
      content: "[2 images générées : « Un phare sous l’orage »]",
      generated_images: [ref("keep01", 1024, 576, 4812), ref("gone01", 1024, 576, 4813)],
      image_meta: { model: "Qwen-Image", duration_s: 14 },
      revised_prompt: "A lighthouse in a storm, engraving style",
    },
    { role: "user", content: "Un chat sur un toit", image_request: { size: "1024x1024", n: 1 } },
    {
      role: "assistant",
      content: "[Échec de la génération d’image : délai dépassé]",
      image_error: { code: "timeout", message: "Délai dépassé", retryable: true },
    },
    { role: "user", content: "Dessine-moi trois moutons" },
    {
      role: "assistant",
      content: "Voici les moutons demandés.",
      tool_images: [ref("tool01", 1024, 1024, 77), ref("tool02", 1024, 1024, 78), ref("tool03", 1024, 1024, 79)],
    },
  ],
};

const status = () => ({
  ready: true,
  available: true,
  provider: "sdcpp",
  model: "Qwen-Image",
  ratios: ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9", "9:21"],
  sides: [512, 768, 1024, 1280, 1536, 2048],
  default_side: 1024,
  max_side: 2048,
  step: 64,
  max_n: 4,
  size_policy: "free",
  sizes: [],
  features: { seed: true, negative: true, steps: true, strength: true, edit: true, mask: true },
  prefs: state.prefs,
  enhance_enabled: true,
  video: { ratios: ["1:1", "16:9", "9:16"], sides: [512, 768, 1024], default_side: 768, max_side: 1024, step: 64, max_seconds: 5, start_image: true },
  tool_enabled: true,
  keep_per_user: 50,
  stored: 37,
});

function json(res, body, code = 200) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
async function readJson(req) {
  let body = "";
  for await (const chunk of req) body += chunk;
  return JSON.parse(body || "{}");
}

/** Writes the events one by one; `open` keeps the stream open after the last, until the page drops it. */
async function stream(res, events, open = false) {
  res.writeHead(200, { "content-type": "application/x-ndjson" });
  let closed = false;
  const drop = new Promise((resolve) => res.on("close", () => resolve((closed = true))));
  for (const event of events) {
    if (closed) break;
    res.write(`${JSON.stringify(event)}\n`);
    await new Promise((resolve) => setTimeout(resolve, state.delay));
  }
  if (open) await drop;
  if (closed) calls.dropped += 1;
  else res.end();
}

/** A turn whose model calls the image tool. */
function toolTurn(res) {
  const progress = (event) => ({
    queue_position: null,
    eta_s: null,
    pct: null,
    pct_real: false,
    width: 1024,
    height: 1024,
    n: 1,
    ...event,
    source: "tool",
    type: "image_progress",
  });
  const image = ref(`tool${++counter}x`, 1024, 1024, 5);
  return stream(res, [
    { type: "content_token", text: "Je dessine. " },
    progress({ state: "queued", queue_position: 1, elapsed_s: 0 }),
    progress({ state: "generating", elapsed_s: 0, eta_s: 20 }),
    progress({ state: "generating", elapsed_s: 1, eta_s: 20 }),
    { type: "image", prompt: "x", source: "tool", items: [image] },
    { type: "content_token", text: "Voilà." },
    { type: "final", run_ids: [], metrics: {}, chat_id: "cnew", persisted: true, assistant: "Je dessine. Voilà." },
  ]);
}

/** A creation of the Studio. */
function creation(res, body) {
  if (state.scenario === "refused") return json(res, { detail: "Images non autorisées pour ce compte." }, 403);
  const [width, height] = body.size.split("x").map(Number);
  const events = [
    { event: "queued", position: 2 },
    ...(body.enhance ? [{ event: "progress", status: "enhancing", pct: null }] : []),
    { event: "progress", status: "generating", pct: 40 },
  ];
  if (state.scenario === "slow") return stream(res, events, true);
  if (state.scenario === "error") return stream(res, [...events, { event: "error", message: "Délai dépassé" }]);
  const images = Array.from({ length: body.n }, () =>
    stored(`new${++counter}`, width, height, 1000 + counter, {
      prompt: body.prompt,
      created_at: 2000 + counter,
      ...(body.enhance ? { revised_prompt: `Enhanced: ${body.prompt}` } : {}),
    }),
  );
  created = [...images, ...created];
  return stream(res, [...events, { event: "done", images }]);
}

const images = () => [...created, ...GALLERY].filter((it) => !gone.has(it.id));

function galleryPage(params) {
  calls.gallery.push(Object.fromEntries(params));
  const chat = params.get("chat_id");
  const kept = images().filter((it) => !chat || it.chat_id === chat);
  const rest = kept.filter((it) => it.created_at < Number(params.get("before") ?? Infinity));
  const items = rest.slice(0, Number(params.get("limit") ?? 24));
  return {
    items,
    next_before: items.length < rest.length ? items.at(-1).created_at : null,
    total: kept.length,
    keep: 50,
  };
}

async function imageRoute(req, res, id, part, thumb) {
  if (req.method === "DELETE") {
    calls.deletes.push(id);
    gone.add(id);
    return json(res, { ok: true });
  }
  if (gone.has(id)) return json(res, { detail: "Image introuvable ou expirée." }, 404);
  if (part === "versions") {
    const original = images().find((it) => it.id === id) ?? stored(id, 1024, 1024, 77, { chat_id: "img1" });
    return json(res, { original, versions: [] });
  }
  const color = COLORS[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % COLORS.length];
  res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
  res.end(makePng(thumb ? 32 : 64, 36, () => color));
}

const FIXED = {
  "/api/public-config": { app_info: { name: "Elpis" }, features: {} },
  "/api/me-lite": { logged_in: true, id: 1, username: "alice", is_admin: false, role: "user", avatar: null },
  "/api/saved/chats": { items: [{ id: "img1", title: "Phares", updated_at: 1 }] },
  "/api/saved/chats/img1": OLD_CHAT,
  "/api/saved/chats/new": { id: "cnew", title: "Essai" },
  "/api/llm/models": { models: ["m1"], models_with_status: [{ id: "m1", status: "loaded" }], server_reachable: true, status: "ok" },
  "/api/mcp/categories": { ok: true, categories: [] },
  "/api/skills": { skills: [], count: 0 },
  "/api/notifications/unread-count": { count: 0 },
  "/api/notifications": { items: [], unread: 0 },
};

async function route(req, res) {
  const { pathname, searchParams } = new URL(req.url, "http://mock");
  const posted = req.method === "POST";
  if (pathname === "/__test/image") {
    state = { ...structuredClone(DEFAULTS), ...(await readJson(req)) };
    calls = emptyCalls();
    gone.clear();
    gone.add("gone01");
    return json(res, { ok: true });
  }
  if (pathname === "/__test/calls") return json(res, calls);
  if (pathname === "/api/image/status") return json(res, status());
  if (pathname === "/api/images/generate" && posted) {
    const body = await readJson(req);
    calls.creations.push(body);
    return creation(res, body);
  }
  if (pathname === "/api/images/video") return json(res, { job: null });
  if (pathname === "/api/images") return json(res, galleryPage(searchParams));
  const image = /^\/api\/images\/([A-Za-z0-9]+)(?:\/(versions))?$/.exec(pathname);
  if (image) return imageRoute(req, res, image[1], image[2], searchParams.has("thumb"));
  if (pathname === "/api/settings" && req.method === "PUT") {
    const body = await readJson(req);
    calls.settings.push(body);
    if (body.image_prefs) state.prefs = body.image_prefs;
    return json(res, { ok: true });
  }
  if (pathname === "/api/settings")
    return json(res, {
      hide_thinking: false,
      live_shell_enabled: true,
      image_ready: true,
      image_enabled: true,
      image_available: true,
      image_tool_enabled: true,
      image_prefs: state.prefs,
    });
  if (pathname === "/api/chat-saved-stream3" && posted) {
    calls.turns.push(await readJson(req));
    return toolTurn(res);
  }
  if (pathname === "/api/system-events") {
    res.writeHead(200, { "content-type": "text/event-stream" });
    return res.write(": ping\n\n");
  }
  if (pathname in FIXED) return json(res, FIXED[pathname]);
  if (pathname.startsWith("/api/")) return json(res, {});
  if (pathname === "/") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(appliquerEntrees(fs.readFileSync(path.join(ROOT, "index.html"), "utf8")));
  }
  const file = path.join(ROOT, pathname.replace(/^\/(static\/)?/, ""));
  if (!file.startsWith(`${ROOT}/`) || !fs.existsSync(file)) return json(res, { detail: "not found" }, 404);
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
  res.end(fs.readFileSync(file));
}

http
  .createServer((req, res) => {
    route(req, res).catch((err) => {
      console.error(`${req.method} ${req.url}:`, err);
      if (!res.headersSent) json(res, { detail: String(err) }, 500);
      else res.end();
    });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`image-server on http://127.0.0.1:${PORT}`));
