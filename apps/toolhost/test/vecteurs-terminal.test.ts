// SPDX-License-Identifier: MIT
/** apps/toolhost/test/vecteurs-terminal.test.ts — vecteurs du vrai Python (migration-kit/vecteurs/terminal.py) : argv du PTY, identifiants, noms par défaut et de création, taille, frappe, messages de contrôle de la boucle WebSocket. */
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { estDict } from "@elpis/common";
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
  creation: { corps: unknown; nom: string }[];
  taille: { corps: unknown; reponse?: unknown; statut?: number; detail?: string; pose: number[] | null }[];
  frappe: { corps: unknown; reponse?: unknown; statut?: number; cree: boolean; octets: string }[];
  controles: { messages: string[]; trames: unknown[]; taille: number[]; ferme: number; hello: boolean }[];
  json_controle: string;
}

const TEXTE = readFileSync(new URL("./vecteurs/terminal.json", import.meta.url), "utf-8");
const V = JSON.parse(TEXTE) as Vecteurs;

describe("vecteurs du terminal (Python)", () => {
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
    // Rows left out by the rule "non-ASCII digits and non-text names read as numbers only through Python's int()".
    const kept = V.noms.flatMap((c) => {
      const names = c.noms.filter((n): n is string => typeof n === "string");
      const retired =
        names.length !== c.noms.length ||
        names.some((n) => /^Terminal \p{Nd}/u.test(n) && !/^Terminal [0-9]/u.test(n));
      return retired ? [] : [[names, c.attendu] as const];
    });
    expect(kept.length).toBeGreaterThan(5);
    expect(kept.map(([names]) => nomParDefaut(names))).toEqual(kept.map(([, attendu]) => attendu));
  });

  it("nom retenu à la création (vide : premier libre après « Terminal 1 »)", () => {
    // Rows left out by the rule "a body that is not an object, or a name that is not text, was read through Python's truthiness and str()": the schema refuses them (422).
    const retired = (c: { corps: unknown }): boolean =>
      !estDict(c.corps) || (Object.hasOwn(c.corps, "name") && typeof c.corps["name"] !== "string");
    const kept = V.creation.filter((c) => !retired(c));
    expect(kept).toHaveLength(10);
    expect(
      V.creation.filter(retired).filter((c) => schemaCorpsCreerSessionTerminal.safeParse(c.corps).success),
    ).toEqual([]);
    expect(
      kept.map(
        (c) => nomDeCreation(schemaCorpsCreerSessionTerminal.parse(c.corps)) || nomParDefaut(["Terminal 1"]),
      ),
    ).toEqual(kept.map((c) => c.nom));
  });

  it("requested size: values set, sizes beyond `unsigned short` ignored", () => {
    // Rows left out by the rule "numeric text, fractions, booleans, null and integers beyond 2^53 were read through Python's int()": the schema refuses them (422).
    const retired = (c: { corps: unknown }): boolean =>
      estDict(c.corps) && Object.values(c.corps).some((v) => !Number.isSafeInteger(v));
    const kept = V.taille.filter((c) => !retired(c));
    expect(kept).toHaveLength(4);
    expect(
      V.taille.filter(retired).filter((c) => schemaCorpsTailleTerminal.safeParse(c.corps).success),
    ).toEqual([]);
    for (const c of kept) {
      const [l, col] = lireTaille(schemaCorpsTailleTerminal.parse(c.corps));
      const p = new FauxPty();
      new Terminal(p.commeIPty(), 7, "s", "/tmp", "elpis-sb-x").redimensionner(l, col);
      const { corps: _c, ...attendu } = c;
      expect({ reponse: { ok: true }, pose: p.tailles[0] ?? null }, JSON.stringify(c.corps)).toEqual(attendu);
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

  // Rows left out: data that is not text, or a body that is not an object, was read through Python's truthiness (the schema refuses it, 422); invalid JSON and a lone surrogate are the 400 of an unreadable body.
  const typing = V.frappe.filter(
    (c) =>
      estDict(c.corps) &&
      (!Object.hasOwn(c.corps, "data") ||
        (typeof c.corps["data"] === "string" && c.corps["data"].isWellFormed())),
  );

  it("rows kept", () => {
    expect(typing).toHaveLength(5);
  });

  it.each(typing.map((c, i) => [i, c] as const))("cas %i", async (_i, c) => {
    const obtenir = vi.spyOn(h.composition.terminaux, "obtenir");
    const avant = faux.crees.reduce((n, p) => n + p.ecrits.length, 0);
    const corps = JSON.stringify(c.corps);
    const r = await h.app.inject({
      method: "POST",
      url: "/api/terminal/input",
      headers: { ...entetes(), "content-type": "application/json" },
      payload: corps,
    });
    const ecrits = faux.crees.flatMap((p) => p.ecrits).slice(avant);
    const obtenu = {
      ...(r.statusCode === 200 ? { reponse: r.json() as unknown } : { statut: r.statusCode }),
      cree: obtenir.mock.calls.length > 0,
      octets: Buffer.concat(ecrits).toString("hex"),
    };
    obtenir.mockRestore();
    const { corps: _c, type: _t, ...attendu } = c as typeof c & { type?: string };
    expect(obtenu).toEqual(attendu);
  });
});

/** Rows retired by the rule "sizes and verbs read only through Python's int() and truthiness" (a size written as text, as a fraction or as a boolean; a verb `0` or `[]` that let `type` be read): the frame is ignored, with a trace. */
const CONTROLES_RETIRES = new Set([
  '{"op": 0, "type": "ping"}',
  '{"op": [], "type": "ping"}',
  '{"op": "resize", "rows": "12", "cols": "34"}',
  '{"op": "resize", "rows": 1.9, "cols": 2.1}',
  '{"op": "resize", "rows": true, "cols": true}',
]);

/** Rows retired by the rule "`type` read for a missing or empty `op`": no released page wrote it (every page sends `op`, v0.0.1 to v0.3.0); the frame is ignored, with a trace. */
const CONTROLES_TYPE_RETIRES = new Set([
  '{"type": "ping"}',
  '{"op": "", "type": "ping"}',
  '{"type": "resize", "rows": 5, "cols": 7}',
]);

describe("vecteurs du terminal : messages de contrôle de la boucle WebSocket", () => {
  it("rows retired by rule: five and three, each still in the recording", () => {
    expect(V.controles.filter((c) => CONTROLES_RETIRES.has(c.messages.join("\n")))).toHaveLength(5);
    expect(V.controles.filter((c) => CONTROLES_TYPE_RETIRES.has(c.messages.join("\n")))).toHaveLength(3);
  });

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
    const message = c.messages.join("\n");
    const retire = CONTROLES_RETIRES.has(message) || CONTROLES_TYPE_RETIRES.has(message);
    expect({
      trames: textes.slice(1),
      taille: derniere === undefined ? [0, 0] : [derniere[0], derniere[1]],
    }).toEqual(retire ? { trames: [], taille: [0, 0] } : { trames: c.trames, taille: c.taille });
  });
});
