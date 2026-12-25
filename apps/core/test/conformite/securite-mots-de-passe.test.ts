// SPDX-License-Identifier: MIT
/** apps/core/test/conformite/securite-mots-de-passe.test.ts — le mot de passe d'un compte local suit ASVS 5.0 V6.2 et le guide de l'ANSSI sur les mots de passe : vérifié tel que saisi, longs mots de passe acceptés, aucune expiration imposée (SQLite, PostgreSQL si ELPIS_TEST_PG). */
import { createUser } from "@elpis/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MOTEURS } from "../identity/banc";
import { HOTE_PUBLIC, ouvrirBancOidc } from "../identity/banc-oidc";
import type { BancOidc } from "../identity/banc-oidc";
import { OPENSSL_DISPONIBLE } from "../identity/pki-openssl";

describe.skipIf(!OPENSSL_DISPONIBLE).each(MOTEURS)("mots de passe locaux : référentiels (%s)", (moteur) => {
  let b: BancOidc;
  let rang = 0;

  const connexion = async (nom: string, mot: string): Promise<number> =>
    (
      await b.main.inject({
        method: "POST",
        url: "/api/login-lite",
        remoteAddress: `10.99.${(rang += 1) >> 8}.${rang & 255}`,
        headers: { host: HOTE_PUBLIC, "sec-fetch-site": "same-origin" },
        payload: { username: nom, password: mot },
      })
    ).statusCode;

  beforeEach(async () => {
    b = await ouvrirBancOidc(moteur);
  });
  afterEach(async () => {
    await b.fermer();
  });

  it("ASVS 5.0 V6.2.8 : le mot de passe est vérifié exactement tel que saisi (espaces, casse, Unicode), sans troncature ni normalisation", async () => {
    const exact = `  Žlutý kůň, Pěl e${String.fromCharCode(0x301)} ódy 🙂 `;
    await createUser(b.t.base, "exact", exact);
    expect(await connexion("exact", exact)).toBe(200);
    for (const proche of [
      exact.trim(),
      exact.toLowerCase(),
      exact.normalize("NFC"),
      exact.slice(0, -1),
      `${exact}x`,
    ])
      expect(await connexion("exact", proche), JSON.stringify(proche)).toBe(401);
  });

  it("ASVS 5.0 V6.2.9 et ANSSI PG-078 R22 : un mot de passe de 128 caractères est accepté au changement de mot de passe et à la connexion, sans être tronqué", async () => {
    const long = "Tr0ub4dor&3-".repeat(11).slice(0, 128);
    expect(long.length).toBe(128);
    await createUser(b.t.base, "long", "mot-de-passe-initial-1");
    const c = await b.main.inject({
      method: "POST",
      url: "/api/login-lite",
      remoteAddress: "10.99.250.1",
      headers: { host: HOTE_PUBLIC, "sec-fetch-site": "same-origin" },
      payload: { username: "long", password: "mot-de-passe-initial-1" },
    });
    const cookie = String(c.headers["set-cookie"]).split(";")[0] ?? "";
    const r = await b.main.inject({
      method: "POST",
      url: "/api/users/change-password",
      headers: { host: HOTE_PUBLIC, "sec-fetch-site": "same-origin", cookie },
      payload: { old_password: "mot-de-passe-initial-1", new_password: long },
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(await connexion("long", long)).toBe(200);
    expect(await connexion("long", long.slice(0, 64))).toBe(401);
  });

  it("a password change limits the guesses of the current password, per account", async () => {
    await createUser(b.t.base, "guess", "mot-de-passe-initial-1");
    const headers = { host: HOTE_PUBLIC, "sec-fetch-site": "same-origin" };
    const login = await b.main.inject({
      method: "POST",
      url: "/api/login-lite",
      remoteAddress: "10.99.250.2",
      headers,
      payload: { username: "guess", password: "mot-de-passe-initial-1" },
    });
    const cookie = String(login.headers["set-cookie"]).split(";")[0] ?? "";
    const change = async (old: string): Promise<number> =>
      (
        await b.main.inject({
          method: "POST",
          url: "/api/users/change-password",
          headers: { ...headers, cookie },
          payload: { old_password: old, new_password: "nouveau-mot-de-passe-2" },
        })
      ).statusCode;
    const seen: number[] = [];
    for (let i = 0; i < 30 && seen.at(-1) !== 429; i++) seen.push(await change(`faux-${i}`));
    expect(seen[0]).toBe(400);
    expect(seen.at(-1)).toBe(429);
    expect(await change("mot-de-passe-initial-1")).toBe(429);
  });

  it("ASVS 5.0 V6.2.10 et ANSSI PG-078 R24 : un mot de passe local reste valable des années après sa création, sans que le temps l'expire", async () => {
    await createUser(b.t.base, "ancien", "mdp-ancien-1");
    expect(await connexion("ancien", "mdp-ancien-1")).toBe(200);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5 * 365 * 86_400_000 });
    try {
      expect(Date.now()).toBeGreaterThan(Date.parse("2030-01-01"));
      expect(await connexion("ancien", "mdp-ancien-1")).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});
