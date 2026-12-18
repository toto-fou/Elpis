// SPDX-License-Identifier: MIT
/** apps/core/test/images/studio-routes.test.ts — Studio routes against a fake sd-server: status features, versions, upload (decoded, bounded, re-encoded), creation, AI edit (payload sent, instruction rewritten by the main model, NDJSON events, pending then kept, refusals, cancel when the client leaves). */
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";

import { createUser } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { imageJobEventSchema, imageStatusResponseSchema, storedImageSchema } from "@elpis/contracts";
import type { ImageJobEvent } from "@elpis/contracts";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";

import { getImage, readSource, root, saveImages } from "../../src/images/magasin";
import { installerAppelEnrichissement } from "../../src/images/ports";
import type { MessageLlm } from "../../src/images/ports";
import { creerFamilleImages } from "../../src/images/routes";
import { forgetCapabilities } from "../../src/images/service";
import { UPLOAD_BODY_MAX } from "../../src/images/upload";
import { appTest, enTetesSeules } from "../aides";
import { jpeg, lireJpeg, lirePng, png } from "./fabrique";
import { FauxMoteur } from "./faux-moteur";

const RESULT = png(192, 64, [10, 120, 220, 255]).toString("base64");
const dataUrl = (bytes: Buffer, mime = "image/png"): string =>
  `data:${mime};base64,${bytes.toString("base64")}`;
const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

const gardes = {
  session: (req: { headers: Record<string, unknown>; utilisateur?: unknown }) => {
    const uid = req.headers["x-uid"];
    if (!uid) throw new HttpError(401, "not logged in");
    req.utilisateur = { id: Number(uid), username: null };
  },
};

/** What the fake sd-server announces and how its jobs go. */
const engine = {
  features: { ref_images: true, mask_image: true } as Dict | null,
  /** States returned by the job polls before it completes; `hold`: never completes. */
  states: [] as Dict[],
  hold: false,
  jobs: 0,
};

let sd: FauxMoteur;
let t: BaseDeTest;
let folder: string;
let restore: () => void;
let app: FastifyInstance;

const reply = (rep: ServerResponse, status: number, body: unknown): void => {
  rep.writeHead(status, { "content-type": "application/json" });
  rep.end(JSON.stringify(body));
};
const submissions = (): Dict[] =>
  sd.sur("/sdcpp/v1/img_gen").map((r) => JSON.parse(r.corps.toString()) as Dict);

beforeAll(async () => {
  sd = await FauxMoteur.demarrer();
  sd.route("GET /sdcpp/v1/capabilities", (_r, rep) =>
    reply(rep, 200, {
      model: { stem: "flux-klein" },
      current_mode: "img_gen",
      limits: { max_batch_count: 8, max_width: 4096, max_height: 4096 },
      ...(engine.features === null ? {} : { features_by_mode: { img_gen: engine.features } }),
    }),
  );
  sd.route("POST /sdcpp/v1/img_gen", (_r, rep) => {
    engine.jobs += 1;
    reply(rep, 202, { id: `job${engine.jobs}`, status: "queued" });
  });
  sd.route("*", (r, rep) => {
    const job = /^\/sdcpp\/v1\/jobs\/(job\d+)(\/cancel)?$/.exec(r.chemin);
    if (job === null) return reply(rep, 404, {});
    if (job[2] !== undefined) return reply(rep, 200, {});
    if (engine.hold) return reply(rep, 200, { status: "queued", queue_position: 3 });
    const next = engine.states.shift();
    if (next !== undefined) return reply(rep, 200, next);
    const n = Number(submissions().at(-1)?.["batch_count"] ?? 1);
    return reply(rep, 200, {
      status: "completed",
      result: { images: Array.from({ length: n }, () => RESULT) },
    });
  });
});
afterAll(async () => {
  await sd.arreter();
});

beforeEach(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  folder = mkdtempSync(join(tmpdir(), "elpis-studio-routes-"));
  restore = surchargerConfig({
    DB_PATH: join(folder, "user_db", "app.db"),
    CONFIG_JSON_PATH: join(folder, "config.json"),
  });
  writeConfig({ enabled: true, url: sd.url, max_n: 2 });
  await createUser(t.base, "alice", "pw-alice-12");
  await createUser(t.base, "bob", "pw-bob-1234");
  Object.assign(engine, { features: { ref_images: true, mask_image: true }, states: [], hold: false });
  sd.requetes.length = 0;
  forgetCapabilities();
  app = await appTest({ familles: [creerFamilleImages({ base: t.base })], gardes });
});
afterEach(async () => {
  await app.close();
  restore();
  invalidateConfigCache();
  await t.fermer();
  rmSync(folder, { recursive: true, force: true });
});

function writeConfig(image: Dict): void {
  writeFileSync(join(folder, "config.json"), JSON.stringify({ image }));
  invalidateConfigCache();
}

async function original(uid = 1, chatId: string | null = "c1"): Promise<string> {
  const [ref] = await saveImages(t.base, uid, chatId, "a red car", {
    model: "flux-klein",
    params: {},
    results: [
      {
        data: png(200, 100, [200, 20, 20, 255]),
        mime: "image/png",
        width: 200,
        height: 100,
        seed: 5,
        revisedPrompt: "",
        extra: {},
      },
    ],
    keep: 50,
  });
  if (ref === undefined) throw new Error("no reference");
  return ref.id;
}

const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: unknown, uid = 1) =>
  app.inject({
    method,
    url,
    headers: { "x-uid": String(uid) },
    ...(payload === undefined ? {} : { payload: payload as Dict }),
  });

/** Runs a job of the Studio and reads its NDJSON lines. */
async function job(
  url: string,
  body: Dict,
  uid: number,
): Promise<{ status: number; events: ImageJobEvent[] }> {
  const r = await call("POST", url, body, uid);
  if (r.statusCode !== 200) return { status: r.statusCode, events: [] };
  expect(r.headers["content-type"]).toContain("application/x-ndjson");
  const events = r.body
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => imageJobEventSchema.parse(JSON.parse(l)));
  return { status: 200, events };
}
const edit = (id: string, body: Dict, uid = 1) => job(`/api/images/${id}/edit`, body, uid);
const generate = (body: Dict, uid = 1) => job("/api/images/generate", body, uid);

describe("status", () => {
  it("features read from the sd-server's capabilities", async () => {
    const status = async () => {
      forgetCapabilities();
      const s = imageStatusResponseSchema.parse((await call("GET", "/api/image/status")).json());
      return s.ready ? [s.features.edit, s.features.mask, s.model] : null;
    };
    expect(await status()).toEqual([true, true, "flux-klein"]);
    engine.features = { ref_images: true };
    expect(await status()).toEqual([true, false, "flux-klein"]);
    engine.features = null;
    expect(await status()).toEqual([false, false, "flux-klein"]);
  });
});

describe("versions", () => {
  it("the original and its versions; another account's image is unknown", async () => {
    const id = await original();
    const r = await call("GET", `/api/images/${id}/versions`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ original: { id, versions: 0, source: "generated" }, versions: [] });
    expect((await call("GET", `/api/images/${id}/versions`, undefined, 2)).statusCode).toBe(404);
    expect((await call("GET", `/api/images/${"0".repeat(32)}/versions`)).statusCode).toBe(404);
  });
});

describe("upload", () => {
  it("an import: decoded whatever its declared type, stored with a thumbnail, counted", async () => {
    const r = await call("POST", "/api/images", {
      image: dataUrl(png(100, 50, [1, 2, 3, 255]), "image/jpeg"),
    });
    expect(r.statusCode).toBe(200);
    const item = storedImageSchema.parse(r.json());
    expect(item).toMatchObject({
      source: "imported",
      parent_id: null,
      mime: "image/png",
      width: 100,
      height: 50,
    });
    expect(existsSync(join(root(), "1", `${item.id}.thumb.webp`))).toBe(true);
    const gallery = (await call("GET", "/api/images")).json() as { items: Dict[]; total: number };
    expect([gallery.items.map((i) => i["id"]), gallery.total]).toEqual([[item.id], 1]);
  });

  it("a version: of the original of the given image, with its conversation and prompt unless one is given", async () => {
    const id = await original();
    const first = (
      await call("POST", "/api/images", { image: dataUrl(png(200, 100, [9, 9, 9, 255])), parent_id: id })
    ).json() as Dict;
    expect(first).toMatchObject({ parent_id: id, source: "edited", chat_id: "c1", prompt: "a red car" });
    const second = (
      await call("POST", "/api/images", {
        image: dataUrl(png(200, 100, [9, 9, 9, 255])),
        parent_id: first["id"],
        prompt: "cropped",
      })
    ).json() as Dict;
    expect(second).toMatchObject({ parent_id: id, prompt: "cropped" });
    expect((await call("GET", `/api/images/${id}/versions`)).json()).toMatchObject({
      original: { versions: 2 },
    });
    const other = await call(
      "POST",
      "/api/images",
      { image: dataUrl(png(8, 8, [0, 0, 0, 255])), parent_id: id },
      2,
    );
    expect(other.statusCode).toBe(404);
  });

  it("orientation applied, a larger image brought within 4096 px with its ratio, JPEG kept JPEG", async () => {
    const turned = (
      await call("POST", "/api/images", { image: dataUrl(jpeg(40, 20, [0, 90, 0, 255], 90, 6)) })
    ).json() as Dict;
    expect([turned["width"], turned["height"], turned["mime"]]).toEqual([20, 40, "image/jpeg"]);
    const stored = await getImage(t.base, 1, turned["id"]);
    expect(lireJpeg(readFileSync(stored?.path ?? ""))).toMatchObject({ largeur: 20, hauteur: 40 });
    const wide = (
      await call("POST", "/api/images", { image: dataUrl(png(5000, 10, [0, 0, 0, 255])) })
    ).json() as Dict;
    expect([wide["width"], wide["height"]]).toEqual([4096, 8]);
  });

  it("refused: not an image, not base64, too many pixels, a body over the route's bound, an account without images", async () => {
    const status = async (image: string) => (await call("POST", "/api/images", { image })).statusCode;
    expect(await status(dataUrl(Buffer.from("hello, not an image")))).toBe(400);
    expect(await status("data:image/png;base64,@@@@")).toBe(400);
    expect(await status("https://example.test/a.png")).toBe(400);
    const ihdr = Buffer.alloc(17);
    ihdr.write("IHDR", 0, "latin1");
    ihdr.writeUInt32BE(9000, 4);
    ihdr.writeUInt32BE(9000, 8);
    ihdr.set([8, 2, 0, 0, 0], 12);
    const chunk = (body: Buffer): Buffer => {
      const out = Buffer.alloc(body.length + 8);
      out.writeUInt32BE(body.length - 4, 0);
      body.copy(out, 4);
      out.writeUInt32BE(crc32(body), body.length + 4);
      return out;
    };
    const huge = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk(ihdr),
      chunk(Buffer.from("IEND", "latin1")),
    ]);
    expect(await status(dataUrl(huge))).toBe(413);
    await app.listen({ port: 0, host: "127.0.0.1" });
    const port = (app.server.address() as AddressInfo).port;
    const line = await enTetesSeules(port, "POST", "/api/images", "x-uid: 1\r\n", UPLOAD_BODY_MAX + 1);
    expect(line).toContain(" 413 ");
    writeConfig({ enabled: false, url: sd.url });
    expect(await status(dataUrl(png(8, 8, [0, 0, 0, 255])))).toBe(403);
    expect(UPLOAD_BODY_MAX).toBeLessThan(100 * 1024 * 1024);
  });
});

describe("creation", () => {
  it("size, count and options sent; the images are originals of the account, without a conversation", async () => {
    engine.states = [{ status: "queued", queue_position: 1 }, { status: "generating" }];
    const { events } = await generate({ prompt: " a lighthouse ", size: "1024x576", n: 2, seed: 7 });
    expect(submissions()).toHaveLength(1);
    expect(submissions()[0]).toMatchObject({
      prompt: "a lighthouse",
      width: 1024,
      height: 576,
      batch_count: 2,
      seed: 7,
    });
    expect(submissions()[0]).not.toHaveProperty("ref_images");
    expect(events.map((e) => e.event)).toEqual(["queued", "queued", "progress", "done"]);
    const done = events.at(-1);
    if (done?.event !== "done") throw new Error("no images");
    expect(done.images).toHaveLength(2);
    for (const i of done.images)
      expect(i).toMatchObject({
        prompt: "a lighthouse",
        source: "generated",
        parent_id: null,
        chat_id: null,
        versions: 0,
      });
    expect((await call("GET", "/api/images")).json()).toMatchObject({ total: 2 });
  });

  it("enhance: the main model reads the description alone and its text is kept with the image", async () => {
    const read: (readonly MessageLlm[])[] = [];
    installerAppelEnrichissement((messages) => {
      read.push(messages);
      return Promise.resolve("A lighthouse in a storm, engraving");
    });
    onTestFinished(() => installerAppelEnrichissement(null));
    const enhance = { model: null, connector_id: null };
    const { events } = await generate({ prompt: "un phare", size: "512x512", enhance });
    expect(read[0]?.[1]?.content).toBe("un phare");
    expect(submissions()[0]?.["prompt"]).toBe("A lighthouse in a storm, engraving");
    const done = events.at(-1);
    const image = done?.event === "done" ? done.images[0] : undefined;
    expect(image).toMatchObject({
      prompt: "un phare",
      revised_prompt: "A lighthouse in a storm, engraving",
    });
    expect((await readSource(t.base, 1, image?.id))?.requests).toEqual([
      "A lighthouse in a storm, engraving",
    ]);
  });

  it("refused before any job: no description, a size out of bounds, too many images, no engine", async () => {
    expect((await generate({ prompt: " ", size: "512x512" })).status).toBe(422);
    expect((await generate({ prompt: "x", size: "wide" })).status).toBe(422);
    expect((await generate({ prompt: "x", size: "9000x512" })).status).toBe(400);
    expect((await generate({ prompt: "x", size: "512x512", n: 3 })).status).toBe(400);
    writeConfig({ enabled: false, url: sd.url });
    expect((await generate({ prompt: "x", size: "512x512" })).status).toBe(503);
    expect(submissions()).toHaveLength(0);
  });
});

describe("AI edit", () => {
  it("instruction: reference image alone, NDJSON events, pending variants, then kept", async () => {
    const id = await original();
    engine.states = [{ status: "queued", queue_position: 2 }, { status: "generating" }];
    const { status, events } = await edit(id, { prompt: "make the car blue", n: 5 });
    expect(status).toBe(200);
    const sent = submissions().at(-1) ?? {};
    expect(Object.keys(sent).sort()).toEqual([
      "batch_count",
      "height",
      "output_format",
      "prompt",
      "ref_images",
      "seed",
      "width",
    ]);
    expect([sent["prompt"], sent["width"], sent["height"], sent["batch_count"]]).toEqual([
      "make the car blue",
      192,
      64,
      2,
    ]);
    const source = lirePng(
      Buffer.from(String((sent["ref_images"] as string[])[0]).split(",")[1] ?? "", "base64"),
    );
    expect([source.largeur, source.hauteur]).toEqual([192, 64]);
    expect(events.map((e) => e.event)).toEqual(["queued", "queued", "progress", "done"]);
    expect(events[1]).toEqual({ event: "queued", position: 2 });
    expect(events[2]).toEqual({ event: "progress", status: "generating", pct: null });
    const done = events.at(-1);
    if (done?.event !== "done") throw new Error("no variants");
    expect(done.images).toHaveLength(2);
    for (const v of done.images)
      expect(v).toMatchObject({
        parent_id: id,
        source: "edited",
        prompt: "make the car blue",
        model: "flux-klein",
        chat_id: "c1",
      });
    const gallery = () =>
      call("GET", "/api/images").then((r) => r.json() as { items: Dict[]; total: number });
    expect(await gallery()).toMatchObject({ items: [{ id, versions: 0 }], total: 1 });
    const variant = done.images[0]?.id ?? "";
    expect((await call("GET", `/api/images/${variant}`)).statusCode).toBe(200);
    expect((await call("POST", `/api/images/${variant}/keep`, undefined, 2)).statusCode).toBe(404);
    const kept = await call("POST", `/api/images/${variant}/keep`);
    expect(storedImageSchema.parse(kept.json())).toMatchObject({ id: variant, parent_id: id });
    expect(await gallery()).toMatchObject({ items: [{ id, versions: 1 }], total: 2 });
    expect((await call("POST", `/api/images/${id}/keep`)).statusCode).toBe(404);
    const other = done.images[1]?.id ?? "";
    expect((await call("DELETE", `/api/images/${other}`)).statusCode).toBe(200);
    expect(await getImage(t.base, 1, other)).toBeNull();
  });

  it("enhance: the main model rewrites the instruction from the image's requests; a crop and the next edit keep them", async () => {
    const id = await original();
    const read: (readonly MessageLlm[])[] = [];
    const answers = ["Put a yellow helmet on the red car", "Paint the helmet of the red car blue"];
    installerAppelEnrichissement((messages) => {
      read.push(messages);
      return Promise.resolve(answers.shift() ?? "");
    });
    onTestFinished(() => installerAppelEnrichissement(null));
    const enhance = { model: null, connector_id: "" };
    const first = await edit(id, { prompt: "ajoute un casque", enhance });
    expect(first.events.map((e) => e.event)).toEqual(["queued", "progress", "done"]);
    expect(first.events[1]).toEqual({ event: "progress", status: "enhancing", pct: null });
    expect(submissions().at(-1)?.["prompt"]).toBe("Put a yellow helmet on the red car");
    expect(read[0]?.[1]?.content).toContain("1. a red car\n\nChange to make:\najoute un casque");
    const done = first.events.at(-1);
    const helmet = done?.event === "done" ? done.images[0] : undefined;
    expect(helmet).toMatchObject({
      prompt: "ajoute un casque",
      revised_prompt: "Put a yellow helmet on the red car",
    });
    const crop = await call("POST", "/api/images", {
      image: dataUrl(png(80, 80, [1, 2, 3, 255])),
      parent_id: helmet?.id,
    });
    const requests = ["a red car", "Put a yellow helmet on the red car"];
    const cropId = storedImageSchema.parse(crop.json()).id;
    expect((await readSource(t.base, 1, cropId))?.requests).toEqual(requests);
    await edit(cropId, { prompt: "en bleu", enhance });
    expect(read[1]?.[1]?.content).toContain(`1. ${requests[0]}\n2. ${requests[1]}\n`);
  });

  it("enhance: the main model failing leaves the instruction as typed", async () => {
    const id = await original();
    installerAppelEnrichissement(() => Promise.reject(new Error("engine off")));
    onTestFinished(() => installerAppelEnrichissement(null));
    const { events } = await edit(id, { prompt: "add a hat", enhance: { model: null, connector_id: null } });
    expect(submissions().at(-1)?.["prompt"]).toBe("add a hat");
    const done = events.at(-1);
    expect(done?.event === "done" ? done.images[0]?.revised_prompt : "no variants").toBeUndefined();
  });

  it("zone: source as init and reference image, mask one channel at the source size, strength 0.95; a version edits its original", async () => {
    const id = await original();
    const [version] = await saveImages(t.base, 1, "c1", "v", {
      model: "flux-klein",
      params: {},
      results: [
        {
          data: png(200, 100, [0, 0, 0, 255]),
          mime: "image/png",
          width: 200,
          height: 100,
          seed: null,
          revisedPrompt: "",
          extra: {},
        },
      ],
      keep: 50,
      lineage: { parentId: id, source: "edited", pending: false },
    });
    const mask = png(100, 50, (x) => (x >= 50 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const { events } = await edit(version?.id ?? "", { prompt: "a fountain", mask: dataUrl(mask) });
    const sent = submissions().at(-1) ?? {};
    expect(sent["init_image"]).toBe((sent["ref_images"] as string[])[0]);
    expect(sent["strength"]).toBe(0.95);
    const m = lirePng(Buffer.from(String(sent["mask_image"]).split(",")[1] ?? "", "base64"));
    expect([m.largeur, m.hauteur, m.type]).toEqual([192, 64, 0]);
    expect([m.pixel(10, 30)[0], m.pixel(180, 30)[0]]).toEqual([0, 255]);
    const done = events.at(-1);
    expect(done?.event === "done" ? done.images.map((v) => v.parent_id) : null).toEqual([id]);
  });

  it("OpenAI-compatible service: source and mask sent to its edit endpoint, the zone transparent", async () => {
    const id = await original();
    writeConfig({ enabled: true, provider: "openai", url: sd.url, model: "gpt-image-1" });
    sd.route("POST /v1/images/edits", (_r, rep) => reply(rep, 200, { data: [{ b64_json: RESULT }] }));
    const mask = png(200, 100, (x) => (x >= 100 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const { events } = await edit(id, { prompt: "a fountain", mask: dataUrl(mask) });
    expect(events.at(-1)?.event).toBe("done");
    const sent = sd.sur("/v1/images/edits").at(-1);
    const form = await new Response(new Uint8Array(sent?.corps ?? []), {
      headers: { "content-type": String(sent?.entetes["content-type"]) },
    }).formData();
    expect([form.get("prompt"), form.get("size"), form.get("n")]).toEqual(["a fountain", "192x64", "1"]);
    const part = async (name: string) => {
      const file = form.get(name);
      if (file === null || typeof file === "string") throw new Error(`no file ${name}`);
      return lirePng(new Uint8Array(await file.arrayBuffer()));
    };
    const [image, zone] = [await part("image"), await part("mask")];
    expect([image.largeur, image.hauteur, zone.largeur, zone.hauteur]).toEqual([192, 64, 192, 64]);
    expect([zone.pixel(10, 30)[3], zone.pixel(180, 30)[3]]).toEqual([255, 0]);
  });

  it("refused before any job: a feature the engine lacks, an unreadable mask, another account's image, no engine", async () => {
    const id = await original();
    engine.features = { ref_images: true };
    const zone = await call("POST", `/api/images/${id}/edit`, {
      prompt: "x",
      mask: dataUrl(png(8, 8, [255, 255, 255, 255])),
    });
    expect([zone.statusCode, (zone.json() as { detail: Dict }).detail["code"]]).toEqual([409, "unsupported"]);
    forgetCapabilities();
    engine.features = null;
    expect((await edit(id, { prompt: "x" })).status).toBe(409);
    forgetCapabilities();
    engine.features = { ref_images: true, mask_image: true };
    expect((await edit(id, { prompt: "x", mask: dataUrl(jpeg(8, 8, [255, 255, 255, 255])) })).status).toBe(
      400,
    );
    expect((await edit(id, { prompt: "x" }, 2)).status).toBe(404);
    expect((await edit(id, { prompt: "  " })).status).toBe(422);
    writeConfig({ enabled: false, url: sd.url });
    expect((await edit(id, { prompt: "x" })).status).toBe(503);
    expect(submissions()).toHaveLength(0);
  });

  it("the client leaving cancels the job; nothing is stored", async () => {
    const id = await original();
    engine.hold = true;
    await app.listen({ port: 0, host: "127.0.0.1" });
    const port = (app.server.address() as AddressInfo).port;
    const req = request({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: `/api/images/${id}/edit`,
      headers: { "x-uid": "1", "content-type": "application/json" },
    });
    req.end(JSON.stringify({ prompt: "make it blue" }));
    const [res] = (await once(req, "response")) as [NodeJS.ReadableStream];
    await once(res, "data");
    for (let i = 0; i < 50 && submissions().length === 0; i++) await sleep(20);
    req.destroy();
    for (let i = 0; i < 100 && sd.sur(`/sdcpp/v1/jobs/job${engine.jobs}/cancel`).length === 0; i++)
      await sleep(50);
    expect(sd.sur(`/sdcpp/v1/jobs/job${engine.jobs}/cancel`)).toHaveLength(1);
    expect(await t.base.get("SELECT COUNT(*) AS n FROM generated_images")).toEqual({ n: 1 });
  });
});
