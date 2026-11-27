// SPDX-License-Identifier: MIT
/** packages/browser/test/session.test.ts — sessions Playwright : vecteurs Python (propriétaire, verbes, captures, suivi, pose par l'outil) et fichiers compagnons. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";

import {
  extractPwScreenshotUrl,
  extractPwVisionCapture,
  getPwSessionOwner,
  proprietaire,
  PW_VERB_ALIASES,
  pwOwner,
  pwOwnerPath,
  pwVerbOf,
  recordPwSessionOwner,
  registerPwSessionOwner,
  trackPwSessionOwnership,
  unregisterPwSessionOwner,
} from "../src/session";

type Etape = {
  utilisateur: string;
  outil: string;
  args: unknown;
  resultat: unknown;
  memoire: [string, string][];
  fichiers: Record<string, string>;
  proprietaires: Record<string, string | null>;
};
const v = JSON.parse(readFileSync(new URL("./vecteurs/navigateur.json", import.meta.url), "utf-8")) as {
  proprietaires: { nom: string | null; pw_owner: string; proprietaire: string }[];
  verbes: { outil: string; args: unknown; valeur: string }[];
  captures: { outil: unknown; args: unknown; resultat: unknown; valeur: Dict | null }[];
  chemins: { sid: unknown; valeur: string | null }[];
  suivis: Etape[][];
  enregistrements: {
    sid: string;
    utilisateur: string;
    fichiers: Record<string, string>;
    proprietaires: Record<string, string | null>;
  }[];
  alias: Record<string, string[]>;
  constantes: { max: number; ttl: number };
};

/** Wanted deviations (the service sends a positive safe integer, written `3`): a boolean step or one outside the safe range is no capture; `3.0` reads as `3`. */
const CAPTURE_DEVIATIONS = new Map<unknown, unknown>([
  ['{"screenshot_step": true}', null],
  ['{"screenshot_step": 12345678901234567890}', null],
  [
    '{"screenshot_step": 3.0}',
    {
      url: "/api/playwright/screenshot/step_sessAAAA1111_3.jpg?t=1700000000123",
      step: 3,
      session_id: "sessAAAA1111",
    },
  ],
]);

/** The old synonym `sid` of a start result: the service sends `session_id` only, so such a result registers nothing. */
const LEGACY_SID_RESULT = /^\{("session_id": "", )?"sid": "([^"]+)"/u;

const avant = process.env["PW_OWNERS_DIR"];
afterEach(() => {
  if (avant === undefined) delete process.env["PW_OWNERS_DIR"];
  else process.env["PW_OWNERS_DIR"] = avant;
});

function dossierPrive(): string {
  const d = mkdtempSync(join(tmpdir(), "elpis-pw-"));
  onTestFinished(() => rmSync(d, { recursive: true, force: true }));
  process.env["PW_OWNERS_DIR"] = d;
  return d;
}

describe("vecteurs Python de _pw_session", () => {
  it("propriétaire transmis au service : nom sûr ou empreinte, après safe_sandbox_name", () => {
    for (const c of v.proprietaires) {
      expect(pwOwner(c.nom), String(c.nom)).toBe(c.pw_owner);
      expect(proprietaire(c.nom), String(c.nom)).toBe(c.proprietaire);
    }
  });

  it("verbes des outils pw_* (synonymes) et URL des captures", () => {
    expect(PW_VERB_ALIASES).toEqual(v.alias);
    for (const c of v.verbes) expect(pwVerbOf(c.outil, c.args), JSON.stringify(c)).toBe(c.valeur);
    for (const c of v.captures) {
      const r = extractPwScreenshotUrl(c.outil, c.args, c.resultat, 1_700_000_000.123);
      const named =
        typeof c.args === "object" &&
        c.args !== null &&
        "session_id" in c.args &&
        typeof c.args.session_id === "string" &&
        c.args.session_id !== "";
      // Wanted deviation: a call that names its session by `sid` only (`session_id` absent or empty) names none.
      const expected = CAPTURE_DEVIATIONS.has(c.resultat) ? CAPTURE_DEVIATIONS.get(c.resultat) : c.valeur;
      expect(r, JSON.stringify(c)).toEqual(named ? expected : null);
    }
  });

  it("capture de la vision : seulement celle de pw_page inspect, de sa propre session, nom strict", () => {
    const args = { session_id: "sessAAAA1111", action: "inspect" };
    const res = (nom: unknown): string => JSON.stringify({ ok: true, step: 4, vision_screenshot: nom });
    expect(extractPwVisionCapture("pw_page", args, res("vision_sessAAAA1111_4.jpg"))).toBe(
      "vision_sessAAAA1111_4.jpg",
    );
    // Wanted deviation: `sid` is not an argument of the tools (the argument check rejects it): a call that names its session by `sid` only names none.
    expect(
      extractPwVisionCapture(
        "pw_page",
        { sid: "sessAAAA1111", op: "inspect" },
        res("vision_sessAAAA1111_4.jpg"),
      ),
    ).toBeNull();
    for (const [outil, a, r] of [
      ["pw_page", args, res("vision_sessBBBB2222_4.jpg")],
      ["pw_page", args, res("vision_sessAAAA1111_4.png")],
      ["pw_page", args, res("vision_sessAAAA1111_4.jpg/../x")],
      ["pw_page", args, res("../vision_sessAAAA1111_4.jpg")],
      ["pw_page", args, res(4)],
      ["pw_page", args, JSON.stringify({ ok: true, step: 4 })],
      ["pw_page", { ...args, action: "screenshot" }, res("vision_sessAAAA1111_4.jpg")],
      ["pw_act", args, res("vision_sessAAAA1111_4.jpg")],
      ["pw_page", { session_id: "../x", action: "inspect" }, res("vision_../x_4.jpg")],
      ["pw_page", args, "pas du json vision_screenshot"],
    ] as const)
      expect(extractPwVisionCapture(outil, a, r), JSON.stringify([outil, a, r])).toBeNull();
  });

  it("capture explicite (pw_page screenshot, pw_observe som) : montrée sans capture d'étape, de sa propre session, nom strict", () => {
    const args = { session_id: "sessAAAA1111", action: "screenshot" };
    const res = (nom: unknown, extra: object = {}): string =>
      JSON.stringify({
        ok: true,
        screenshot: nom,
        screenshot_url: `/api/playwright/screenshot/${String(nom)}`,
        ...extra,
      });
    const attendu = (pas: number, nom = `shot_sessAAAA1111_${pas}.png`) => ({
      url: `/api/playwright/screenshot/${nom}?t=1700000000123`,
      step: pas,
      session_id: "sessAAAA1111",
    });
    const lire = (outil: string, a: object, r: string) =>
      extractPwScreenshotUrl(outil, a, r, 1_700_000_000.123);
    expect(lire("pw_page", args, res("shot_sessAAAA1111_7.png"))).toEqual(attendu(7));
    // Wanted deviation: `sid` is not an argument of the tools: a call that names its session by `sid` only names none.
    expect(
      lire("pw_observe", { sid: "sessAAAA1111", mode: "som" }, res("shot_sessAAAA1111_12.png")),
    ).toBeNull();
    expect(
      lire("pw_observe", { session_id: "sessAAAA1111", mode: "som" }, res("shot_sessAAAA1111_12.png")),
    ).toEqual(attendu(12));
    // Préférée à une capture d'étape du même résultat.
    expect(lire("pw_page", args, res("shot_sessAAAA1111_7.png", { screenshot_step: 7 }))).toEqual(attendu(7));
    for (const nom of [
      "shot_sessBBBB2222_7.png",
      "shot_sessAAAA1111_7.jpg",
      "shot_sessAAAA1111_0.png",
      "shot_sessAAAA1111_1731500000000.png",
      "shot_sessAAAA1111_7.png/../x",
      "../shot_sessAAAA1111_7.png",
      "shot_sessAAAA1111_x.png",
      "smart_sessAAAA1111.png",
      "view_sessAAAA1111.png",
      7,
      null,
    ])
      expect(lire("pw_page", args, res(nom)), JSON.stringify(nom)).toBeNull();
    expect(lire("desktop_act", args, res("shot_sessAAAA1111_7.png"))).toBeNull();
    expect(lire("pw_page", { session_id: "../x", action: "screenshot" }, res("shot_../x_7.png"))).toBeNull();
  });

  it("chemins des fichiers compagnons : aucune traversée", () => {
    process.env["PW_OWNERS_DIR"] = "/srv/proprietaires";
    // A session id is text: the vectors with another type (null, a number) are no longer a call of this function.
    for (const c of v.chemins)
      if (typeof c.sid === "string") expect(pwOwnerPath(c.sid), c.sid).toBe(c.valeur);
  });

  it("suivi start/stop/cleanup : même mémoire, mêmes fichiers, mêmes propriétaires", async () => {
    for (const seq of v.suivis) {
      const dossier = dossierPrive();
      const legacy = new Set<string>();
      for (const e of seq) {
        const found = typeof e.resultat === "string" ? LEGACY_SID_RESULT.exec(e.resultat) : null;
        if (found?.[2] !== undefined) legacy.add(found[2]);
        await trackPwSessionOwnership(e.outil, e.args, e.resultat, e.utilisateur);
        const files = Object.fromEntries(
          readdirSync(dossier)
            .sort()
            .map((n) => [n, readFileSync(join(dossier, n), "utf-8")]),
        );
        // The sessions registered only through the old synonym are not registered any more: their files and owners drop out.
        const expectedFiles = Object.fromEntries(
          Object.entries(e.fichiers).filter(([n]) => !legacy.has(n.replace(/\.owner$/u, ""))),
        );
        expect(files, JSON.stringify(e.args)).toEqual(expectedFiles);
        const owners: Record<string, string | null> = {};
        for (const sid of Object.keys(e.proprietaires)) owners[sid] = await getPwSessionOwner(sid);
        const expectedOwners = Object.fromEntries(
          Object.entries(e.proprietaires).map(([sid, owner]) => [sid, legacy.has(sid) ? null : owner]),
        );
        expect(owners, JSON.stringify(e.args)).toEqual(expectedOwners);
      }
      for (const e of seq)
        for (const sid of [...e.memoire.map(([s]) => s), ...Object.keys(e.proprietaires)])
          await unregisterPwSessionOwner(sid);
    }
  });
});

describe("pose par l'outil pw_session (record_pw_session_owner)", () => {
  it("vecteurs Python : vides ignorés, compagnon écrit si le sid est sûr, mémoire sinon, dernier propriétaire gagnant", async () => {
    const dossier = dossierPrive();
    for (const e of v.enregistrements) {
      await recordPwSessionOwner(e.sid, e.utilisateur);
      const fichiers = Object.fromEntries(
        readdirSync(dossier)
          .sort()
          .map((n) => [n, readFileSync(join(dossier, n), "utf-8")]),
      );
      expect(fichiers, `${e.sid} ${e.utilisateur}`).toEqual(e.fichiers);
      for (const [sid, attendu] of Object.entries(e.proprietaires))
        expect(await getPwSessionOwner(sid), `${e.sid} → ${sid}`).toBe(attendu);
    }
    for (const e of v.enregistrements) if (e.sid) await unregisterPwSessionOwner(e.sid);
  });
});

describe("fichiers compagnons", () => {
  it("un compagnon de plus de 24 h est purgé à la prochaine écriture", async () => {
    const dossier = dossierPrive();
    writeFileSync(join(dossier, "vieuxAAAA1111.owner"), "x");
    const jadis = Date.now() / 1000 - v.constantes.ttl - 60;
    utimesSync(join(dossier, "vieuxAAAA1111.owner"), jadis, jadis);
    await registerPwSessionOwner("neufBBBB2222", "alice");
    expect(existsSync(join(dossier, "vieuxAAAA1111.owner"))).toBe(false);
    expect(readFileSync(join(dossier, "neufBBBB2222.owner"), "utf-8")).toBe("alice");
    await unregisterPwSessionOwner("neufBBBB2222");
  });

  it("dossier ouvert aux autres comptes : compagnons ignorés (contrôle en mémoire seul)", async () => {
    const dossier = mkdtempSync(join(tmpdir(), "elpis-pw-ouvert-"));
    onTestFinished(() => rmSync(dossier, { recursive: true, force: true }));
    chmodSync(dossier, 0o755);
    process.env["PW_OWNERS_DIR"] = dossier;
    writeFileSync(join(dossier, "autreCCCC3333.owner"), "mallory");
    expect(await getPwSessionOwner("autreCCCC3333")).toBeNull();
    await registerPwSessionOwner("sessDDDD4444", "bob");
    expect(existsSync(join(dossier, "sessDDDD4444.owner"))).toBe(false);
    expect(await getPwSessionOwner("sessDDDD4444")).toBe("bob");
    await unregisterPwSessionOwner("sessDDDD4444");
  });

  it(`registre en mémoire borné à ${v.constantes.max} sessions (les plus anciennes sortent)`, async () => {
    const dossier = join(dossierPrive(), "absent");
    mkdirSync(dossier);
    chmodSync(dossier, 0o777);
    process.env["PW_OWNERS_DIR"] = dossier;
    for (let i = 0; i <= v.constantes.max; i++)
      await registerPwSessionOwner(`sess${String(i).padStart(8, "0")}`, "u");
    expect(await getPwSessionOwner("sess00000000")).toBeNull();
    expect(await getPwSessionOwner(`sess${String(v.constantes.max).padStart(8, "0")}`)).toBe("u");
  });
});
