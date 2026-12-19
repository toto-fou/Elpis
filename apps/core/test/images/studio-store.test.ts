// SPDX-License-Identifier: MIT
/** apps/core/test/images/studio-store.test.ts — originals, saved versions and pending AI variants in the store: columns, gallery and count, versions, keep, purge after the hour, retention by original, cascading deletion; edit features read from the engine. */
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createUser } from "@elpis/auth";
import { configFileOf, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";

import { upsertChat } from "../../src/chat/stockage";
import { features, getImageConfig, sizeForSource } from "../../src/images/config";
import { parseSdcppCapabilities } from "../../src/images/engine-reply-schema";
import {
  countForUser,
  deleteForChats,
  deleteImage,
  getImage,
  itemsByIds,
  keepVariant,
  listImages,
  listVersions,
  purgePending,
  root,
  saveImages,
  sweepOrphans,
} from "../../src/images/magasin";
import type { ImageLineage } from "../../src/images/magasin";
import { PENDING_TTL_S } from "../../src/images/retention";
import { png } from "./fabrique";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const PNG = png(64, 48, [200, 40, 40, 255]);

describe.each(ENGINES)("versions and pending variants in the store (%s)", (engine) => {
  let t: BaseDeTest;
  let base: Base;
  let folder: string;
  let restore: () => void;

  beforeEach(async () => {
    t = ouvrirBaseDeTest(engine);
    base = t.base;
    await initialiserBase(base);
    folder = mkdtempSync(join(tmpdir(), "elpis-studio-store-"));
    restore = surchargerConfig({
      DB_PATH: join(folder, "user_db", "app.db"),
      CONFIG_JSON_PATH: join(folder, "config.json"),
    });
    await createUser(base, "alice", "pw-alice-12");
    await createUser(base, "bob", "pw-bob-1234");
  });
  afterEach(async () => {
    restore();
    await t.fermer();
    rmSync(folder, { recursive: true, force: true });
  });

  const save = async (
    o: { uid?: number; chatId?: string | null; keep?: number; lineage?: ImageLineage; prompt?: string } = {},
  ): Promise<string> => {
    const [ref] = await saveImages(base, o.uid ?? 1, o.chatId ?? null, o.prompt ?? "a lighthouse", {
      model: "flux",
      params: {},
      results: [
        { data: PNG, mime: "image/png", width: 64, height: 48, seed: 3, revisedPrompt: "", extra: {} },
      ],
      keep: o.keep ?? 50,
      ...(o.lineage === undefined ? {} : { lineage: o.lineage }),
    });
    if (ref === undefined) throw new Error("no reference");
    return ref.id;
  };
  const version = (parentId: string, pending = false): ImageLineage => ({
    parentId,
    source: "edited",
    pending,
  });
  const age = (id: string, seconds: number) =>
    base.run("UPDATE generated_images SET created_at=created_at-? WHERE id=?", [seconds, id]);
  const fileOf = (id: string): string => join(root(), "1", `${id}.png`);

  it("a table from an earlier version gains the columns and their index; its rows read as generated originals", async () => {
    await base.run("DROP INDEX idx_generated_images_parent");
    for (const column of ["parent_id", "source", "pending"])
      await base.run(`ALTER TABLE generated_images DROP COLUMN ${column}`);
    await base.run(
      "INSERT INTO generated_images (id, user_id, chat_id, prompt, params_json, model, mime, width, height, " +
        "bytes, rel_path, thumb_rel_path, created_at) VALUES (?,?,NULL,'p','{}','m','image/png',64,48,10,'1/x.png','',?)",
      ["a".repeat(32), 1, 1_700_000_000],
    );
    expect((await initialiserBase(base)).colonnesAjoutees).toEqual([
      "generated_images.parent_id",
      "generated_images.source",
      "generated_images.pending",
    ]);
    await base.run("DROP INDEX idx_generated_images_parent");
    const [items, , total] = await listImages(base, 1);
    expect(items).toEqual([
      expect.objectContaining({ id: "a".repeat(32), source: "generated", parent_id: null, versions: 0 }),
    ]);
    expect(total).toBe(1);
  });

  it("gallery: originals only with their saved versions; the count leaves pending variants out", async () => {
    const original = await save();
    const kept = await save({ lineage: version(original) });
    await save({ lineage: version(original, true) });
    const imported = await save({ lineage: { parentId: null, source: "imported", pending: false } });
    await age(original, 5);
    const [items, , total] = await listImages(base, 1);
    expect(items.map((i) => [i.id, i.source, i.parent_id, i.versions])).toEqual([
      [imported, "imported", null, 0],
      [original, "generated", null, 1],
    ]);
    expect(total).toBe(3);
    expect(await countForUser(base, 1)).toBe(3);
    expect((await listVersions(base, 1, kept))?.versions.map((v) => v.id)).toEqual([kept]);
  });

  it("versions: the original resolved from a version, oldest first, pending left out, another account's id unknown", async () => {
    const original = await save();
    const first = await save({ lineage: version(original) });
    const second = await save({ lineage: version(original) });
    const pending = await save({ lineage: version(original, true) });
    await age(first, 10);
    const r = await listVersions(base, 1, second);
    expect(r?.original).toMatchObject({ id: original, versions: 2, parent_id: null });
    expect(r?.versions.map((v) => [v.id, v.parent_id, v.source, v.versions])).toEqual([
      [first, original, "edited", 0],
      [second, original, "edited", 0],
    ]);
    expect((await listVersions(base, 1, pending))?.original.id).toBe(original);
    expect(await listVersions(base, 2, original)).toBeNull();
  });

  it("keep: a pending variant becomes a saved version dated now; a saved version is returned as is; an original is not a variant", async () => {
    const original = await save();
    const variant = await save({ lineage: version(original, true) });
    await age(variant, 600);
    const before = Date.now() / 1000;
    const kept = await keepVariant(base, 1, variant, 50);
    expect(kept).toMatchObject({ id: variant, parent_id: original, source: "edited", versions: 0 });
    expect(kept?.created_at).toBeGreaterThanOrEqual(before);
    expect((await getImage(base, 1, variant))?.pending).toBe(false);
    expect(await countForUser(base, 1)).toBe(2);
    expect((await keepVariant(base, 1, variant, 50))?.id).toBe(variant);
    expect(await keepVariant(base, 1, original, 50)).toBeNull();
    expect(await keepVariant(base, 2, variant, 50)).toBeNull();
  });

  it("an original gone meanwhile: its variant is not kept and no version is stored, files included", async () => {
    const original = await save();
    const variant = await save({ lineage: version(original, true) });
    await base.run("DELETE FROM generated_images WHERE id=?", [original]);
    expect(await keepVariant(base, 1, variant, 50)).toBeNull();
    expect((await getImage(base, 1, variant))?.pending).toBe(true);
    const files = readdirSync(join(root(), "1")).length;
    await expect(save({ lineage: version(original) })).rejects.toMatchObject({ code: "gone", status: 404 });
    expect(readdirSync(join(root(), "1"))).toHaveLength(files);
  });

  it("items by ids: in the order asked, versions counted, another account's ids left out", async () => {
    const original = await save();
    const kept = await save({ lineage: version(original) });
    const other = await save({ uid: 2 });
    const items = await itemsByIds(base, 1, [kept, other, original, "0".repeat(32)]);
    expect(items.map((i) => [i.id, i.versions])).toEqual([
      [kept, 0],
      [original, 1],
    ]);
    expect(await itemsByIds(base, 1, [])).toEqual([]);
  });

  it("pending variants go after their hour, rows and files, at an edit and in the maintenance pass", async () => {
    const original = await save();
    const old = await save({ lineage: version(original, true) });
    const fresh = await save({ lineage: version(original, true) });
    await age(old, PENDING_TTL_S + 5);
    expect(await purgePending(base, 1)).toBe(1);
    expect(await getImage(base, 1, old)).toBeNull();
    expect(existsSync(fileOf(old))).toBe(false);
    expect(await getImage(base, 1, fresh)).not.toBeNull();
    await sweepOrphans(base, { now: Date.now() / 1000 + PENDING_TTL_S + 5 });
    expect(await getImage(base, 1, fresh)).toBeNull();
    expect(await getImage(base, 1, original)).not.toBeNull();
  });

  it("retention: the oldest original goes with all its versions; the group just saved stays whatever its age", async () => {
    const a = await save();
    const a1 = await save({ lineage: version(a) });
    const a2 = await save({ lineage: version(a, true) });
    const b = await save();
    for (const [id, s] of [
      [a, 400],
      [a1, 300],
      [a2, 300],
      [b, 200],
    ] as const)
      await age(id, s);
    const c = await save({ keep: 3 });
    for (const gone of [a, a1, a2]) {
      expect(await getImage(base, 1, gone)).toBeNull();
      expect(existsSync(fileOf(gone))).toBe(false);
    }
    expect((await listImages(base, 1))[0].map((i) => i.id)).toEqual([c, b]);
    const b1 = await save({ keep: 2, lineage: version(b) });
    expect((await listImages(base, 1))[0].map((i) => i.id)).toEqual([b]);
    expect(await getImage(base, 1, b1)).not.toBeNull();
    expect(await countForUser(base, 1)).toBe(2);
  });

  it("deletion: an original takes its versions and pending variants, files and thumbnails; a version goes alone", async () => {
    const original = await save();
    const v1 = await save({ lineage: version(original) });
    const v2 = await save({ lineage: version(original) });
    const pending = await save({ lineage: version(original, true) });
    expect(await deleteImage(base, 1, v1)).toBe(true);
    expect(await getImage(base, 1, original)).not.toBeNull();
    expect(await deleteImage(base, 2, original)).toBe(false);
    expect(await deleteImage(base, 1, original)).toBe(true);
    for (const id of [original, v2, pending]) {
      expect(await getImage(base, 1, id)).toBeNull();
      expect(existsSync(fileOf(id))).toBe(false);
      expect(existsSync(join(root(), "1", `${id}.thumb.webp`))).toBe(false);
    }
    expect(await countForUser(base, 1)).toBe(0);
  });

  it("deleted conversations take the versions of their originals", async () => {
    await upsertChat(base, 1, "c1", "t", [{ role: "user", content: "x" }], Date.now() / 1000);
    const original = await save({ chatId: "c1" });
    const v = await save({ lineage: version(original) });
    expect(await deleteForChats(base, 1, ["c1"])).toBe(2);
    expect(await getImage(base, 1, v)).toBeNull();
  });

  it("maintenance: an original without a chat is kept whatever its age, with its versions; versions without an original go", async () => {
    const imported = await save({ lineage: { parentId: null, source: "imported", pending: false } });
    const generated = await save();
    const v = await save({ lineage: version(generated) });
    const other = await save();
    const orphan = await save({ lineage: version(other) });
    await base.run("DELETE FROM generated_images WHERE id=?", [other]);
    for (const id of [imported, generated]) await age(id, 30 * 86400);
    await sweepOrphans(base);
    for (const id of [imported, generated, v]) expect(await getImage(base, 1, id)).not.toBeNull();
    expect(await getImage(base, 1, orphan)).toBeNull();
  });

  it("maintenance retention: an account over its cap loses its oldest originals with their versions", async () => {
    const a = await save();
    const a1 = await save({ lineage: version(a) });
    const b = await save();
    await age(a, 100);
    await sweepOrphans(base, { keep: 2 });
    expect(await getImage(base, 1, a)).toBeNull();
    expect(await getImage(base, 1, a1)).toBeNull();
    expect(await getImage(base, 1, b)).not.toBeNull();
  });
});

describe("edit features of the engine", () => {
  const engine = (section: Record<string, unknown>) => getImageConfig(configFileOf({ image: section }));
  const caps = (img_gen: unknown) =>
    parseSdcppCapabilities({ model: { name: "flux" }, features_by_mode: { img_gen } });

  it("sd-server: instruction edit when it announces reference images or is set to them, zone edit when it announces masks", () => {
    const sd = engine({ provider: "sdcpp", url: "http://e" });
    const pick = (f: ReturnType<typeof features>) => [f.edit, f.mask];
    expect(pick(features(sd, caps({ ref_images: true, mask_image: true })))).toEqual([true, true]);
    expect(pick(features(sd, caps({ ref_images: true, mask_image: "yes" })))).toEqual([true, false]);
    expect(pick(features(sd, caps({ mask_image: true })))).toEqual([false, true]);
    expect(pick(features(sd, null))).toEqual([false, false]);
    expect(pick(features(engine({ provider: "sdcpp", url: "http://e", edit_mode: "ref" }), null))).toEqual([
      true,
      false,
    ]);
  });

  it("OpenAI-compatible service: edits and masks through its edit endpoint, but dall-e-3", () => {
    const f = features(engine({ provider: "openai", url: "http://e", model: "gpt-image-1" }), null);
    expect([f.edit, f.mask]).toEqual([true, true]);
    const d = features(engine({ provider: "openai", url: "http://e", model: "dall-e-3" }), null);
    expect([d.edit, d.mask]).toEqual([false, false]);
  });

  it("the size of an edit: the source's, within the largest side and the engine's limits, rounded down to the step", () => {
    const free = engine({ provider: "sdcpp", url: "http://e", max_side: 1536 });
    expect(sizeForSource(free, { max_width: 0, max_height: 0 }, 1000, 700)).toEqual([960, 640]);
    expect(sizeForSource(free, { max_width: 0, max_height: 0 }, 4096, 2048)).toEqual([1536, 768]);
    expect(sizeForSource(free, { max_width: 1024, max_height: 0 }, 2000, 1000)).toEqual([1024, 512]);
    expect(sizeForSource(free, { max_width: 0, max_height: 0 }, 30, 20)).toEqual([64, 64]);
    const fixed = engine({ provider: "openai", url: "http://e", size_policy: "fixed" });
    expect(sizeForSource(fixed, { max_width: 0, max_height: 0 }, 1600, 1000)).toEqual([1536, 1024]);
  });
});
