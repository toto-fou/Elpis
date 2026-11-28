// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/mcp-entries-save.test.ts — the personal MCP entries of an account through the settings route: what is shown, what a save writes, and what becomes of a stored entry that does not read. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import type { Dict } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { brancherGardeUrl } from "@elpis/mcp";
import { configurerChiffrement, configurerCoffre, Fernet } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ecrireReglages, lireReglages } from "../../src/accounts/reglages";
import { Journal } from "../../src/journal";
import { brancherCoffreMcpDuCore } from "../../src/secrets/mcp";

const muet = new Journal({ niveau: "trace", sortie: () => undefined });

describe("personal MCP entries through the settings route", () => {
  let t: BaseDeTest;
  let dossier: string;
  let restaurer: () => void = () => undefined;
  let uid = 0;

  beforeEach(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-mcp-entries-"));
    writeFileSync(join(dossier, "config.json"), "{}");
    restaurer = surchargerConfig({
      CONFIG_JSON_PATH: join(dossier, "config.json"),
      SANDBOX_DIR: join(dossier, "sb"),
    });
    invalidateConfigCache();
    configurerCoffre({
      cleEnv: Buffer.alloc(32, 7).toString("base64"),
      systeme: join(dossier, "absente.key"),
      repli: join(dossier, ".vault.key"),
    });
    configurerChiffrement({ cleEnv: Fernet.generateKey(), fichierCle: join(dossier, ".encryption_key") });
    brancherCoffreMcpDuCore();
    brancherGardeUrl(async () => null);
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    uid = await t.base.insertId(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES ('alice', '', '', 0, 1)",
      [],
    );
  });
  afterEach(async () => {
    brancherGardeUrl(null);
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
    const vue = (await lireReglages(t.base, uid, muet, "main"))["mcp_servers"] as Dict[];
    expect(vue.map((s) => s["id"])).toEqual(["g", "h"]);
    expect(vue[0]).toMatchObject({ name: "Good", has_auth: false });
  });

  it("a save that resends a stored entry writes it back as the client sent it", async () => {
    await poser([good]);
    await ecrireReglages(t.base, uid, { mcp_servers: [{ ...good, name: "Renamed" }] }, "main", muet);
    expect((await stored()).map((s) => s["name"])).toEqual(["Renamed"]);
  });

  it("an entry that does not read is not shown, and a save keeps it as stored", async () => {
    await poser([good, odd]);
    const vue = (await lireReglages(t.base, uid, muet, "main"))["mcp_servers"] as Dict[];
    expect(vue.map((s) => s["id"])).toEqual(["g"]);
    await ecrireReglages(t.base, uid, { mcp_servers: [good] }, "main", muet);
    expect(await stored()).toEqual([good, odd]);
  });

  it("a save that changes another entry writes the unreadable one back untouched, and a received entry with its id is left out", async () => {
    await poser([good, odd]);
    await ecrireReglages(
      t.base,
      uid,
      {
        mcp_servers: [
          { ...good, name: "Renamed" },
          { id: "o", name: "Imposter", type: "http", url: "https://x.example/mcp" },
        ],
      },
      "main",
      muet,
    );
    expect(await stored()).toEqual([{ ...good, name: "Renamed" }, odd]);
  });

  it("a non-administrator's save does not read the unreadable entry as a deleted server", async () => {
    await t.base.run("UPDATE users SET is_admin=0 WHERE id=?", [uid]);
    await poser([good, odd]);
    await ecrireReglages(t.base, uid, { mcp_servers: [good] }, "main", muet);
    expect(await stored()).toEqual([good, odd]);
  });
});
