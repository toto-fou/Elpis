// SPDX-License-Identifier: MIT
/** apps/core/test/routines/webhook-vault.test.ts — routine webhook secret encrypted in place by the vault (SQLite, PostgreSQL if ELPIS_TEST_PG): never in clear in the database nor listed in Secrets, HMAC signature and token checked after decryption, unreadable → delivery ignored; `vault status`/`rekey` count and re-encrypt it, and tolerate the column not yet added. */
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { aadWebhookRoutine, initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { cleCoffre, configurerCoffre, dechiffrerSecret } from "@elpis/security";
import type { CleCoffre } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createWebhooksFamily } from "../../src/routines/routes-webhooks";
import {
  createRoutine,
  getRoutine,
  getRoutineWebhookSecret,
  setRoutineWebhook,
} from "../../src/routines/store";
import type { Scheduler } from "../../src/routines/scheduler";
import { rechiffrerCoffre, secretsParCle } from "../../src/secrets/cle";
import { listerSecrets } from "../../src/secrets/stockage";
import { appTest } from "../aides";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

describe.each(ENGINES)("secret de webhook des routines dans le coffre (%s)", (engine) => {
  let t: BaseDeTest;
  let dir = "";
  let uid = 0;
  let rid = 0;
  const launched: number[] = [];

  const vault = (): CleCoffre => {
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: join(dir, "absente.key"),
      repli: join(dir, ".vault.key"),
    });
    return cleCoffre() as CleCoffre;
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "elpis-webhook-coffre-"));
    vault();
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    uid = await t.base.insertId(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('alice', '', '', 0)",
    );
    rid = await createRoutine(t.base, uid, {
      name: "r",
      cron_expr: "",
      model: null,
      system_prompt: "",
      task_prompt: "t",
      mcp_servers: [],
      enabled: true,
    });
    launched.length = 0;
  });

  afterEach(async () => {
    await t.fermer();
    rmSync(dir, { recursive: true, force: true });
  });

  const deliver = async (
    app: FastifyInstance,
    headers: Record<string, string>,
    body: string,
  ): Promise<unknown> =>
    (
      await app.inject({
        method: "POST",
        url: `/api/webhooks/routines/${rid}`,
        headers: { "content-type": "application/json", ...headers },
        payload: body,
      })
    ).json();

  it("chiffré sur place (AAD de la routine), jamais rendu ni listé ; HMAC et jeton vérifiés ; illisible : livraison ignorée", async () => {
    expect(await setRoutineWebhook(t.base, rid, uid, { enabled: true, secret: "s3cret-hook" })).toBe(true);
    const raw = await t.base.get<{ webhook_secret: string | null; webhook_secret_enc: string }>(
      "SELECT webhook_secret, webhook_secret_enc FROM editor_routines WHERE id = ?",
      [rid],
    );
    expect(raw?.webhook_secret).toBeNull();
    expect(raw?.webhook_secret_enc).toMatch(/^v1\.[0-9a-f]{8}\./u);
    expect(dechiffrerSecret(String(raw?.webhook_secret_enc), aadWebhookRoutine(rid))).toBe("s3cret-hook");
    expect(() => dechiffrerSecret(String(raw?.webhook_secret_enc), aadWebhookRoutine(rid + 1))).toThrow();
    const view = await getRoutine(t.base, rid, uid);
    expect(view?.webhook_has_secret).toBe(true);
    expect(Object.keys(view ?? {})).not.toContain("webhook_secret_enc");
    expect(Object.keys(view ?? {})).not.toContain("webhook_secret");
    expect(JSON.stringify(view)).not.toContain(String(raw?.webhook_secret_enc));
    expect(await listerSecrets(t.base, uid)).toEqual([]);
    expect(await getRoutineWebhookSecret(t.base, rid)).toBe("s3cret-hook");

    const scheduler = {
      launchRun: async (r: Record<string, unknown>): Promise<number> => {
        launched.push(Number(r["id"]));
        return 99;
      },
    } as unknown as Scheduler;
    const app = await appTest({ familles: [createWebhooksFamily({ base: t.base, scheduler })] });
    try {
      const body = JSON.stringify({ ref: "refs/heads/main" });
      const sig = createHmac("sha256", "s3cret-hook").update(body).digest("hex");
      expect(
        await deliver(app, { "x-hub-signature-256": `sha256=${sig}`, "x-github-event": "push" }, body),
      ).toEqual({
        ok: true,
        run_id: 99,
      });
      expect(await deliver(app, { "x-webhook-token": "s3cret-hook" }, "{}")).toEqual({
        ok: true,
        run_id: 99,
      });
      expect(await deliver(app, { "x-webhook-token": "mauvais" }, "{}")).toEqual({ ok: true });
      expect(launched).toEqual([rid, rid]);
      vault();
      expect(await getRoutineWebhookSecret(t.base, rid)).toBeNull();
      expect(await deliver(app, { "x-webhook-token": "s3cret-hook" }, "{}")).toEqual({ ok: true });
      expect(launched).toEqual([rid, rid]);
    } finally {
      await app.close();
    }
  });

  it("`vault status` le compte avec sa clé ; `rekey` le rechiffre avec la clé courante", async () => {
    const previous = cleCoffre() as CleCoffre;
    await setRoutineWebhook(t.base, rid, uid, { secret: "hook-avant" });
    let c = await secretsParCle(t.base);
    expect(c).toMatchObject({ total: 0, webhooks: 1 });
    expect([...c.parKid]).toEqual([[previous.kid, 1]]);
    const current = vault();
    expect(await getRoutineWebhookSecret(t.base, rid)).toBeNull();
    const r = await rechiffrerCoffre(t.base, previous, current);
    expect(r).toEqual({ rechiffres: 1, echecs: 0, restants: 0 });
    expect(await getRoutineWebhookSecret(t.base, rid)).toBe("hook-avant");
    c = await secretsParCle(t.base);
    expect([...c.parKid]).toEqual([[current.kid, 1]]);
    await t.base.run("UPDATE editor_routines SET webhook_secret_enc = ? WHERE id = ?", [
      `v1.${previous.kid}.${"A".repeat(16)}.${"B".repeat(30)}`,
      rid,
    ]);
    expect(await rechiffrerCoffre(t.base, previous, current)).toEqual({
      rechiffres: 0,
      echecs: 1,
      restants: 1,
      echoues: [`webhook:${rid}`],
    });
  });

  it("colonne pas encore posée (code mis à jour, services pas redémarrés) : `vault status` et `rekey` sans erreur, aucun secret de webhook compté", async () => {
    const previous = cleCoffre() as CleCoffre;
    await t.base.run("ALTER TABLE editor_routines DROP COLUMN webhook_secret_enc");
    expect(await secretsParCle(t.base)).toMatchObject({ total: 0, webhooks: 0 });
    expect(await rechiffrerCoffre(t.base, previous, vault())).toEqual({
      rechiffres: 0,
      echecs: 0,
      restants: 0,
    });
  });
});
