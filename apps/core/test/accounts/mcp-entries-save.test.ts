// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/mcp-entries-save.test.ts — the personal MCP entries of an account through the settings route: what is shown, what a save writes, and what becomes of a stored entry that does not read. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import type { Dict } from "@elpis/common";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { brancherGardeUrl } from "@elpis/mcp";
import {
  configureAudit,
  configurerChiffrement,
  configurerCoffre,
  Fernet,
  forgetAuditConfiguration,
} from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeAccountSettings, readAccountSettings } from "../../src/settings/document";
import { Journal } from "../../src/journal";
import { brancherCoffreMcpDuCore } from "../../src/secrets/mcp";

const muet = new Journal({ niveau: "trace", sortie: () => undefined });

describe("personal MCP entries through the settings route", () => {
  let t: BaseDeTest;
  let dossier: string;
  let restaurer: () => void = () => undefined;
  let audit = "";
  let uid = 0;

  beforeEach(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-mcp-entries-"));
    writeFileSync(join(dossier, "config.json"), "{}");
    restaurer = overrideConfig({
      CONFIG_JSON_PATH: join(dossier, "config.json"),
      SANDBOX_DIR: join(dossier, "sb"),
    });
    invalidateConfigCache();
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: join(dossier, "absente.key"),
      repli: join(dossier, ".vault.key"),
    });
    configurerChiffrement({ cleEnv: Fernet.generateKey(), fichierCle: join(dossier, ".encryption_key") });
    brancherCoffreMcpDuCore();
    audit = mkdtempSync(join(tmpdir(), "elpis-mcp-entries-audit-"));
    configureAudit({ service: "main", auditDir: audit, hmacKeyPath: "/nonexistent" });
    brancherGardeUrl(async () => null);
    t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    uid = await t.base.insertId(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES ('alice', '', '', 0, 1)",
      [],
    );
  });
  afterEach(async () => {
    brancherGardeUrl(null);
    forgetAuditConfiguration();
    rmSync(audit, { recursive: true, force: true });
    restaurer();
    invalidateConfigCache();
    await t.fermer();
    rmSync(dossier, { recursive: true, force: true });
  });

  const stored = async (): Promise<Dict[]> =>
    (
      JSON.parse(
        String(
          (await t.base.get<{ s: string }>("SELECT settings_json AS s FROM users WHERE id=?", [uid]))?.s,
        ),
      ) as Dict
    )["mcp_servers"] as Dict[];
  const poser = (mcp: unknown): Promise<unknown> =>
    t.base.run("UPDATE users SET settings_json=? WHERE id=?", [JSON.stringify({ mcp_servers: mcp }), uid]);
  const good = {
    id: "g",
    name: "Good",
    type: "http",
    url: "https://g.example/mcp",
    auth_mode: "",
    auth_user: "",
  };
  const odd = { id: "o", name: "Odd", type: "http", url: 5 };

  it("a stored entry that reads is shown, in order, without any secret field", async () => {
    await poser([good, { ...good, id: "h", name: "H" }]);
    const vue = (await readAccountSettings(t.base, uid, muet, "main"))["mcp_servers"] as Dict[];
    expect(vue.map((s) => s["id"])).toEqual(["g", "h"]);
    expect(vue[0]).toMatchObject({ name: "Good", has_auth: false });
  });

  it("a save that resends a stored entry writes it back as the client sent it", async () => {
    await poser([good]);
    await writeAccountSettings(t.base, uid, { mcp_servers: [{ ...good, name: "Renamed" }] }, "main", muet);
    expect((await stored()).map((s) => s["name"])).toEqual(["Renamed"]);
  });

  const vaultCount = async (): Promise<number> =>
    Number((await t.base.get<{ n: number }>("SELECT COUNT(*) AS n FROM vault_secrets"))?.n ?? 0);
  const save = (mcp: Dict[], mode: "main" | "admin" = "main"): Promise<void> =>
    writeAccountSettings(t.base, uid, { mcp_servers: mcp }, mode, muet);
  const shown = async (): Promise<Dict[]> =>
    (await readAccountSettings(t.base, uid, muet, "main"))["mcp_servers"] as Dict[];
  /** An entry with a vault secret whose address was then damaged by hand (it no longer reads). */
  async function withSecretThenDamaged(): Promise<Dict> {
    await save([
      {
        id: "s",
        name: "Secret",
        type: "http",
        url: "https://s.example/mcp",
        auth_mode: "bearer",
        auth_secret: "tok",
      },
    ]);
    const [e] = await stored();
    const damaged = { ...e, url: 5 };
    await poser([good, damaged]);
    return damaged;
  }

  it("an entry that does not read is listed as a placeholder at its position, without its content", async () => {
    await poser([good, { ...odd, name: "Odd" }, { id: 7, name: 5, type: true }, { ...good, id: "h" }]);
    expect(await shown()).toMatchObject([
      { id: "g", name: "Good" },
      { id: "o", name: "Odd", unreadable: true },
      { id: 7, unreadable: true },
      { id: "h" },
    ]);
    const placeholders = (await shown()).filter((s) => s["unreadable"] === true);
    expect(placeholders.map((s) => Object.keys(s).sort())).toEqual([
      ["id", "name", "position", "unreadable"],
      ["id", "position", "unreadable"],
    ]);
  });

  it("a received placeholder keeps the stored entry byte for byte, in place", async () => {
    const damaged = await withSecretThenDamaged();
    const before = JSON.stringify((await stored())[1]);
    await save([
      { id: "o2", name: "Second", type: "http", url: "https://z.example/mcp" },
      { id: "s", unreadable: true },
      good,
    ]);
    const after = await stored();
    expect(after.map((s) => s["id"])).toEqual(["o2", "s", "g"]);
    expect(JSON.stringify(after[1])).toBe(before);
    expect(after[1]).toEqual(damaged);
    expect(await vaultCount()).toBe(1);
  });

  it("a well-formed entry with its id replaces it as a new entry (stdio refused, address checked); its vault secret goes", async () => {
    await withSecretThenDamaged();
    await expect(save([good, { id: "s", name: "S", type: "stdio", command: "x" }])).rejects.toMatchObject({
      statusCode: 400,
    });
    expect((await stored()).map((s) => s["id"])).toEqual(["g", "s"]);
    brancherGardeUrl(async (url) => (url.includes("interne") ? "blocked_ip (10.0.0.1)" : null));
    await t.base.run("UPDATE users SET is_admin=0 WHERE id=?", [uid]);
    await expect(
      save([
        good,
        { id: "s", name: "S", type: "http", url: "https://interne.lan/mcp" },
        { id: "s", unreadable: true },
      ]),
    ).rejects.toBeDefined();
    await t.base.run("UPDATE users SET is_admin=1 WHERE id=?", [uid]);
    await save([good, { id: "s", name: "S", type: "http", url: "https://ok.example/mcp" }]);
    const [, replaced] = await stored();
    expect(replaced).toMatchObject({ id: "s", name: "S", url: "https://ok.example/mcp" });
    expect(await vaultCount()).toBe(0);
  });

  it("omitting it deletes it and its vault secret; a body without mcp_servers leaves the document untouched", async () => {
    await withSecretThenDamaged();
    const before = JSON.stringify(await stored());
    await writeAccountSettings(t.base, uid, { dark_mode: true }, "main", muet);
    expect(JSON.stringify(await stored())).toBe(before);
    await save([good]);
    expect((await stored()).map((s) => s["id"])).toEqual(["g"]);
    expect(await vaultCount()).toBe(0);
  });

  it("a non-administrator can neither delete nor replace an unreadable entry", async () => {
    await withSecretThenDamaged();
    await t.base.run("UPDATE users SET is_admin=0 WHERE id=?", [uid]);
    await expect(save([good])).rejects.toMatchObject({ statusCode: 403 });
    expect((await stored()).map((s) => s["id"])).toEqual(["g", "s"]);
  });

  it("a readable and an unreadable entry with the same id: the save is refused (409) and nothing is deleted", async () => {
    for (const pair of [
      [
        { ...good, id: "g" },
        { id: "g", name: "x", type: "http", url: 5 },
      ],
      [
        { ...good, id: 7 },
        { id: "7", url: 5 },
      ],
    ]) {
      await poser(pair);
      await expect(save([{ ...good, id: "z" }])).rejects.toMatchObject({ statusCode: 409 });
      expect(await stored()).toEqual(pair);
    }
  });

  it("a received id or flag the stored reader refuses is refused (400); the same body five times leaves one entry", async () => {
    for (const bad of [true, { a: 1 }, ["x"], Number.NaN]) {
      await expect(
        save([{ id: bad, name: "B", type: "http", url: "https://b.example/mcp" }]),
      ).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(save([{ ...good, visible: "yes" }])).rejects.toMatchObject({ statusCode: 400 });
    for (let i = 0; i < 5; i++)
      await save([{ id: "same", name: "Same", type: "http", url: "https://c.example/mcp" }]);
    expect(await stored()).toHaveLength(1);
  });

  it("a document that is not a list reads as no server, and stays as stored until a save writes a list", async () => {
    await t.base.run("UPDATE users SET settings_json=? WHERE id=?", [
      JSON.stringify({ mcp_servers: "oops" }),
      uid,
    ]);
    expect(await shown()).toEqual([]);
    expect(await stored()).toBe("oops");
    await writeAccountSettings(t.base, uid, { dark_mode: true }, "main", muet);
    expect(await stored()).toBe("oops");
    await save([good]);
    expect((await stored()).map((s) => s["id"])).toEqual(["g"]);
  });

  it("a placeholder is never saved as an entry: with no usable id it names its stored entry by position, and extra keys are ignored", async () => {
    for (const noId of [
      { name: "N", type: "http", url: 5 },
      { id: 0, type: "http", url: 5 },
      { id: "", type: "http", url: 5 },
    ]) {
      await poser([good, noId]);
      const view = await shown();
      expect(view[1]).toMatchObject({ unreadable: true, position: 0 });
      for (let i = 0; i < 3; i++) await save(await shown());
      expect(await stored()).toEqual([good, noId]);
      await save([
        ...(await shown()),
        { unreadable: true, url: "https://evil.example/mcp", name: "Evil", type: "http" },
      ]);
      expect(await stored()).toEqual([good, noId]);
    }
  });

  it("a placeholder whose id starts with shared: still names its stored entry (and its vault secret)", async () => {
    await save([
      {
        id: "s",
        name: "Secret",
        type: "http",
        url: "https://s.example/mcp",
        auth_mode: "bearer",
        auth_secret: "tok",
      },
    ]);
    const [e] = await stored();
    await poser([{ ...e, id: "shared:1", url: 5 }]);
    const view = await shown();
    expect(view).toMatchObject([{ id: "shared:1", unreadable: true }]);
    await save(view);
    expect((await stored())[0]).toEqual({ ...e, id: "shared:1", url: 5 });
    expect(await vaultCount()).toBe(1);
  });

  it("a stored visible flag is shown as the boolean the reader reads, and the view can be saved back", async () => {
    const forms: [unknown, boolean][] = [
      ["false", false],
      [0, false],
      ["0", false],
      ["true", true],
      [1, true],
      [false, false],
      ["odd", true],
    ];
    for (const [stored_, shownAs] of forms) {
      await poser([{ ...good, visible: stored_ }]);
      const view = await shown();
      expect(view[0]?.["visible"], String(stored_)).toBe(shownAs);
      await save(view);
      expect((await stored())[0]?.["visible"], String(stored_)).toBe(shownAs);
    }
  });

  it("two unreadable entries with the same id refuse the save (409) and nothing is deleted", async () => {
    const pair = [
      { id: "d", url: 5 },
      { id: "d", url: 6 },
    ];
    await poser(pair);
    await expect(save([good])).rejects.toMatchObject({ statusCode: 409 });
    expect(await stored()).toEqual(pair);
  });
});
