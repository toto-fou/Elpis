// SPDX-License-Identifier: MIT
/** apps/toolhost/test/vecteurs-terminal.test.ts — enregistrement de la sortie de l'hôte : argv du PTY, identifiants, noms par défaut et de création, taille, frappe, messages de contrôle de la boucle WebSocket. */
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  construireCommandePty,
  DEFAULT_SID,
  MAX_SESSIONS_PER_USER,
  PTY_EXEC_USER,
  PTY_IDLE_TIMEOUT_S,
  Terminal,
  Terminaux,
  TERM_BOOTSTRAP,
} from "../src/terminal/pty";
import { schemaCorpsCreerSessionTerminal, schemaCorpsTailleTerminal } from "@elpis/contracts";
import { lireTaille } from "../src/terminal/control-frame-schema";
import { nomDeCreation } from "../src/terminal/routes";
import { nomParDefaut, SESSION_DB_RETENTION_S, sidValide } from "../src/terminal/sessions";
import {
  boucleWs,
  tamponner,
  WS_INPUT_RATE_CAPACITY,
  WS_INPUT_RATE_REFILL,
  WS_MAX_CTRL_BYTES,
  WS_QUOTA_INTERVAL_S,
  WS_QUOTA_WARN_PCT,
} from "../src/terminal/ws";
import { configTest, entetes, hoteTest, journalMuet } from "./aides";
import type { HoteTest } from "./aides";
import { creerFauxDockerTerminal, FausseSocket, FauxPty, lanceurFactice } from "./terminal-aides";

interface Vecteurs {
  constantes: Record<string, unknown>;
  commandes: { conteneur: string; argv: string[] }[];
  sids: { sid: string; valide: boolean }[];
  noms: { noms: unknown[]; attendu: string }[];
  creation: { corps: unknown; nom?: string; refus?: true }[];
  taille: { corps: unknown; refus?: true; reponse?: unknown; pose?: number[] | null }[];
  frappe: {
    corps?: unknown;
    corps_brut?: string;
    statut: number;
    reponse: unknown;
    cree: boolean;
    octets: string;
  }[];
  controles: { messages: string[]; trames: unknown[]; taille: number[] }[];
  json_controle: string;
}

const TEXTE = readFileSync(new URL("./vecteurs/terminal.json", import.meta.url), "utf-8");
const V = JSON.parse(TEXTE) as Vecteurs;

describe("enregistrement du terminal", () => {
  it("constantes", () => {
    expect(V.constantes).toEqual({
      DEFAULT_SID,
      MAX_SESSIONS_PER_USER,
      TERM_BOOTSTRAP,
      PTY_EXEC_USER,
      PTY_IDLE_TIMEOUT_SEC: PTY_IDLE_TIMEOUT_S,
      SESSION_DB_RETENTION_SEC: SESSION_DB_RETENTION_S,
      WS_INPUT_RATE_CAPACITY,
      WS_INPUT_RATE_REFILL,
      WS_MAX_CTRL_BYTES,
      WS_QUOTA_INTERVAL_S,
      WS_QUOTA_WARN_PCT,
    });
  });

  it.each(V.commandes)("argv du PTY : $conteneur", ({ conteneur, argv }) => {
    expect(construireCommandePty(conteneur)).toEqual(argv);
  });

  it("identifiants de session", () => {
    expect(V.sids.map((c) => [c.sid, sidValide(c.sid)])).toEqual(V.sids.map((c) => [c.sid, c.valide]));
  });

  it("noms par défaut", () => {
    expect(V.noms.length).toBeGreaterThan(5);
    expect(V.noms.map((c) => nomParDefaut(c.noms as string[]))).toEqual(V.noms.map((c) => c.attendu));
  });

  it("nom retenu à la création (vide : premier libre après « Terminal 1 »), corps refusé par le schéma sinon", () => {
    for (const c of V.creation) {
      const r = schemaCorpsCreerSessionTerminal.safeParse(c.corps);
      expect(
        r.success ? { nom: nomDeCreation(r.data) || nomParDefaut(["Terminal 1"]) } : { refus: true },
        JSON.stringify(c.corps),
      ).toEqual(c.refus ? { refus: true } : { nom: c.nom });
    }
  });

  it("requested size: values set, sizes beyond `unsigned short` ignored, a size that is no safe integer refused by the schema", () => {
    for (const c of V.taille) {
      const r = schemaCorpsTailleTerminal.safeParse(c.corps);
      if (!r.success) {
        expect(c.refus, JSON.stringify(c.corps)).toBe(true);
        continue;
      }
      const [l, col] = lireTaille(r.data);
      const p = new FauxPty();
      new Terminal(p.commeIPty(), 7, "s", "/tmp", "elpis-sb-x").redimensionner(l, col);
      expect({ reponse: { ok: true }, pose: p.tailles[0] ?? null }, JSON.stringify(c.corps)).toEqual({
        reponse: c.reponse,
        pose: c.pose,
      });
    }
  });
});

describe("vecteurs du terminal : frappe par la route", () => {
  let dossier: string;
  let h: HoteTest;
  let t: BaseDeTest;
  let restaurer: () => void = () => undefined;
  const faux = lanceurFactice();

  beforeAll(async () => {
    dossier = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-terminal-vecteurs-")));
    const docker = creerFauxDockerTerminal(path.join(dossier, "docker"));
    vi.stubEnv("PATH", `${docker.bin}${path.delimiter}${process.env["PATH"] ?? ""}`);
    restaurer = surchargerConfig({ SANDBOX_DIR: path.join(dossier, "sb") });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    h = await hoteTest(configTest(), { base: t.base, lanceurPty: faux.lanceur });
  });

  afterAll(async () => {
    await h?.fermer();
    await t?.fermer();
    restaurer();
    vi.unstubAllEnvs();
    if (dossier) rmSync(dossier, { recursive: true, force: true });
  });

  it.each(V.frappe.map((c, i) => [i, c] as const))("cas %i", async (_i, c) => {
    const obtenir = vi.spyOn(h.composition.terminaux, "obtenir");
    const avant = faux.crees.reduce((n, p) => n + p.ecrits.length, 0);
    const corps = c.corps_brut ?? JSON.stringify(c.corps);
    const r = await h.app.inject({
      method: "POST",
      url: "/api/terminal/input",
      headers: { ...entetes(), "content-type": "application/json" },
      payload: corps,
    });
    const ecrits = faux.crees.flatMap((p) => p.ecrits).slice(avant);
    const obtenu = {
      statut: r.statusCode,
      reponse: r.json() as unknown,
      cree: obtenir.mock.calls.length > 0,
      octets: Buffer.concat(ecrits).toString("hex"),
    };
    obtenir.mockRestore();
    expect(obtenu).toEqual({ statut: c.statut, reponse: c.reponse, cree: c.cree, octets: c.octets });
  });
});

describe("vecteurs du terminal : messages de contrôle de la boucle WebSocket", () => {
  it.each(V.controles.map((c, i) => [i, c] as const))("cas %i", async (_i, c) => {
    const pty = new FauxPty();
    const term = new Terminal(pty.commeIPty(), 7, "s1", tmpdir(), "elpis-sb-x");
    const socket = new FausseSocket();
    const terminaux = new Terminaux({ journal: journalMuet });
    const tampon = tamponner(socket.commeWs());
    for (const m of c.messages) socket.recevoir(m, false);
    const boucle = boucleWs(
      socket.commeWs(),
      term,
      {
        terminaux,
        base: () => Promise.reject(new Error("sans base")),
        journal: journalMuet,
      },
      tampon,
    );
    await new Promise((ok) => setTimeout(ok, 20));
    socket.fermeParLeClient(1000);
    await boucle;
    const textes = socket.textes();
    expect(String(socket.trames.find((t) => !t.binaire)?.donnees)).toBe(V.json_controle);
    expect(textes[0]).toEqual({ type: "hello", fresh_shell: true });
    const derniere = pty.tailles.at(-1);
    expect({
      trames: textes.slice(1),
      taille: derniere === undefined ? [0, 0] : [derniere[0], derniere[1]],
    }).toEqual({ trames: c.trames, taille: c.taille });
  });
});
