// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/skins-perso.test.ts — client des habillages personnels : analyse du bloc, pastilles sûres, vérification, import (409, 400, 403), message de correction, composition de l'aperçu. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  parseSkinBlock,
  composePreview,
  configurePersonalSkins,
  PERSONAL_SKINS_EVENT,
  importSkin,
  importMessage,
  listPersonalSkins,
  draftWithCorrection,
  unreadableBlockMessage,
  correctionMessage,
  skinName,
  skinSwatches,
  deletePersonalSkin,
  verifySkin,
} from "../../src/features/settings/personal-skins";
import type { CorpsPerso } from "@elpis/contracts";
import { clientSurFetch, json } from "../aides";

const CORPS = {
  id: "mon-style",
  label: "Mon style",
  tokens: { light: { "--rail-bg": "#111111", "--app-bg": "#eeeeee", "--accent": "rgb(10, 20, 30)" } },
} as unknown as CorpsPerso;
const RAPPORT = { ok: true, erreurs: [], avertissements: [], contrastes: [], css: "body.elpis-skin-perso{}" };
const SKIN = {
  id: "mon-style",
  label: "Mon style",
  desc: "",
  darkBase: false,
  sw: [],
  builtin: false,
  perso: true,
  css_url: "/x",
};

let appels: { url: string; init?: RequestInit }[] = [];
function brancher(reponse: (url: string, init?: RequestInit) => Response | null): void {
  appels = [];
  configurePersonalSkins(
    clientSurFetch(async (url, init) => {
      appels.push({ url, ...(init ? { init } : {}) });
      return reponse(url, init);
    }),
  );
}

beforeEach(() => brancher(() => null));
afterEach(() => vi.restoreAllMocks());

describe("parseSkinBlock", () => {
  it("JSON invalide, non objet, objet", () => {
    expect(parseSkinBlock("{")).toMatchObject({ ok: false });
    expect(parseSkinBlock("[1]")).toEqual({ ok: false, error: "Objet JSON attendu." });
    expect(parseSkinBlock('{"id":"a"}')).toMatchObject({ ok: true });
  });
  it("nom et pastilles : repli sur l'id, couleurs numériques seulement", () => {
    expect(skinName({ id: "abc" } as unknown as CorpsPerso)).toBe("abc");
    expect(skinName({} as unknown as CorpsPerso)).toBe("Habillage");
    expect(skinSwatches(CORPS)).toEqual(["#111111", "#eeeeee", "rgb(10, 20, 30)"]);
    expect(skinSwatches({ ...CORPS, swatch: ["red; background:url(x)", "#fff", "#000"] })).toEqual([]);
    expect(skinSwatches({ ...CORPS, swatch: ["#111", "#222", "#333"] })).toEqual(["#111", "#222", "#333"]);
  });
});

describe("verifySkin", () => {
  it("rend le rapport du serveur", async () => {
    brancher(() => json(RAPPORT));
    expect(await verifySkin(CORPS)).toEqual({ ok: true, report: RAPPORT });
    expect(appels[0]?.url).toBe("/api/skins/perso/verifier");
    expect(JSON.parse(String(appels[0]?.init?.body))).toMatchObject({ id: "mon-style" });
  });
  it("réseau ou 403 : message", async () => {
    expect(await verifySkin(CORPS)).toMatchObject({ ok: false });
    brancher(() => json({ detail: "x" }, 403));
    expect(await verifySkin(CORPS)).toMatchObject({
      ok: false,
      message: expect.stringContaining("désactivés"),
    });
  });
});

describe("importSkin", () => {
  it("succès : événement, application demandée seulement à la demande", async () => {
    brancher(() => json({ ok: true, remplace: false, skin: SKIN, rapport: RAPPORT }));
    const vus: unknown[] = [];
    const ecoute = (e: Event): number => vus.push((e as CustomEvent).detail);
    window.addEventListener(PERSONAL_SKINS_EVENT, ecoute);
    expect(await importSkin(CORPS)).toEqual({
      type: "ok",
      id: "mon-style",
      replaced: false,
      requested: false,
      applied: false,
    });
    await importSkin(CORPS, { apply: true, overwrite: true });
    window.removeEventListener(PERSONAL_SKINS_EVENT, ecoute);
    expect(vus).toEqual([{}, { apply: "perso:mon-style" }]);
    expect(JSON.parse(String(appels[1]?.init?.body)).overwrite).toBe(true);
    expect(JSON.parse(String(appels[0]?.init?.body)).overwrite).toBeUndefined();
  });
  it("409 existe déjà -> existe ; autre 409, 400 et 403 -> refus", async () => {
    brancher(() => json({ detail: "L'habillage « x » existe déjà." }, 409));
    expect(await importSkin(CORPS)).toEqual({ type: "existe" });
    brancher(() => json({ detail: "Plafond de 10 habillages atteint." }, 409));
    expect(await importSkin(CORPS)).toEqual({
      type: "refus",
      message: "Plafond de 10 habillages atteint.",
    });
    brancher(() => json({ detail: { ...RAPPORT, ok: false, erreurs: ["a", "b"] } }, 400));
    expect(await importSkin(CORPS)).toEqual({ type: "refus", message: "a b" });
    brancher(() => json({ detail: "x" }, 403));
    expect(await importSkin(CORPS)).toMatchObject({ type: "refus" });
    expect(importMessage({ type: "existe" })).toContain("existe déjà");
    const ok = { type: "ok", id: "a", replaced: true, requested: true } as const;
    expect(importMessage({ ...ok, applied: true })).toBe("Habillage remplacé et appliqué.");
    expect(importMessage({ ...ok, applied: false })).toBe("Habillage remplacé, mais non appliqué.");
    expect(importMessage({ ...ok, requested: false, applied: false })).toBe("Habillage remplacé.");
  });
});

describe("importSkin : corps envoyé et application", () => {
  it("liste blanche : un overwrite ou une clé étrangère du bloc n'est jamais transmis", async () => {
    brancher(() => json({ ok: true, remplace: false, skin: SKIN, rapport: RAPPORT }));
    const hostile = { ...CORPS, overwrite: true, css: "x", brand: {} } as unknown as CorpsPerso;
    await importSkin(hostile);
    const envoye = JSON.parse(String(appels[0]?.init?.body)) as Record<string, unknown>;
    expect(Object.keys(envoye).sort()).toEqual(["id", "label", "tokens"]);
    await importSkin(hostile, { overwrite: true });
    expect(JSON.parse(String(appels[1]?.init?.body)).overwrite).toBe(true);
    await verifySkin(hostile);
    expect(JSON.parse(String(appels[2]?.init?.body))).not.toHaveProperty("overwrite");
  });
  it("« appliqué » seulement si l'application a réussi", async () => {
    brancher(() => json({ ok: true, remplace: false, skin: SKIN, rapport: RAPPORT }));
    const reussi = (e: Event): void => {
      (e as CustomEvent).detail.outcome = Promise.resolve(true);
    };
    window.addEventListener(PERSONAL_SKINS_EVENT, reussi);
    expect(await importSkin(CORPS, { apply: true })).toMatchObject({ applied: true, requested: true });
    window.removeEventListener(PERSONAL_SKINS_EVENT, reussi);
    expect(await importSkin(CORPS, { apply: true })).toMatchObject({ applied: false, requested: true });
  });
});

describe("liste et suppression", () => {
  it("403 : null (fonction coupée) ; sinon nombre et plafond", async () => {
    brancher(() => json({ detail: "x" }, 403));
    expect(await listPersonalSkins()).toBeNull();
    brancher(() => json({ skins: [SKIN], max: 10 }));
    expect(await listPersonalSkins()).toEqual({ count: 1, max: 10 });
  });
  it("suppression : DELETE puis événement", async () => {
    brancher(() => json({ ok: true }));
    expect(await deletePersonalSkin("mon-style")).toBe(true);
    expect(appels[0]).toMatchObject({ url: "/api/skins/perso/mon-style", init: { method: "DELETE" } });
    brancher(() => json({ detail: "x" }, 404));
    expect(await deletePersonalSkin("absent")).toBe(false);
  });
});

describe("correctionMessage et composePreview", () => {
  it("liste erreurs et contrastes en échec seulement", () => {
    const m = correctionMessage(CORPS, {
      ...RAPPORT,
      ok: false,
      erreurs: ["Contraste insuffisant"],
      contrastes: [
        { paire: "--text-900 / --surface", mode: "dark", ratio: 2.1, seuil: 4.5, ok: false },
        { paire: "--accent / --surface", mode: "light", ratio: 5, seuil: 3, ok: true },
      ],
    });
    expect(m).toContain("« Mon style »");
    expect(m).toContain("COMPLET");
    expect(m).toContain("- Contraste insuffisant");
    expect(m).toContain("--text-900 / --surface (sombre) : 2.1:1, 4.5:1 exigé");
    expect(m).not.toContain("--accent / --surface");
  });
  it("libellé tronqué à 40, clés inconnues comptées sans être recopiées", () => {
    const m = correctionMessage({ ...CORPS, label: "N".repeat(80) } as CorpsPerso, {
      ...RAPPORT,
      ok: false,
      erreurs: [
        "Clé « zzsecret » inconnue.",
        "Jetons clairs : jeton « --evil » hors de la liste admise.",
        "Autre",
      ],
    });
    expect(m).toContain("«" + " " + "N".repeat(39) + "…");
    expect(m).not.toContain("zzsecret");
    expect(m).not.toContain("--evil");
    expect(m).toContain("2 clé(s) ou jeton(s) hors de la liste admise");
    expect(m).toContain("- Autre");
  });
  it("draftWithCorrection ajoute sans écraser", () => {
    expect(draftWithCorrection("", "T")).toBe("T");
    expect(draftWithCorrection("Mon brouillon  \n", "T")).toBe("Mon brouillon\n\nT");
  });
  it("bloc illisible : message tronqué", () => {
    expect(unreadableBlockMessage("JSON invalide : " + "x".repeat(300)).length).toBeLessThan(260);
  });
  it("injecte la feuille dans l'emplacement, ajoute elpis-app-dark en sombre", () => {
    const maquette = '<style id="elpis-jetons"></style><body class="elpis-skin-perso">';
    expect(composePreview(maquette, "a{}", false)).toBe(
      '<style id="elpis-jetons">a{}</style><body class="elpis-skin-perso">',
    );
    expect(composePreview(maquette, "a{}", true)).toContain('class="elpis-skin-perso elpis-app-dark"');
    expect(composePreview(maquette, "</style><script>", false)).not.toContain("</style><script>");
  });
});
