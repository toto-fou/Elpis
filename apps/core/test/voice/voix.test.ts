// SPDX-License-Identifier: MIT
/** apps/core/test/voice/voix.test.ts — voice engine: pure functions and the /api/voice/* routes replayed from the recording with fake services, slots, rate, guards. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { HttpError } from "@elpis/common";
import { configFileOf, invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  controleDebit,
  creerFamilleVoix,
  enginePlaces,
  REGLAGES_VOIX,
  reinitialiserVoix,
  cleCache,
} from "../../src/voice/routes";
import type { MoteurVoix } from "../../src/voice/routes";
import { multipartHttpx, ReponseHttp } from "../../src/llm/client-http";
import { audioCtxPour, dureeMs, litEnteteWav, valideWavDictee } from "../../src/voice/audio";
import type { EnTeteWav } from "../../src/voice/audio";
import {
  CLIENT_VOIX,
  courant,
  delaiStt,
  detailHttp,
  messageHttp,
  racineMoteur,
  silenceWav,
  synthesize,
  transcribe,
  urlMoteur,
} from "../../src/voice/client";
import { configVoix } from "../../src/voice/config";
import { readScores } from "../../src/voice/service-reply-schema";
import type { TtsConfig } from "../../src/voice/config";
import { VoiceError, VoiceTimeout } from "../../src/voice/erreurs";
import { clientVoix, installerClientVoix } from "../../src/voice/ports";
import { estBruit } from "../../src/voice/filtre";
import { estPrononcable, pourLaVoix } from "../../src/voice/texte";
import { appTest } from "../aides";
import { FauxLan, portFerme } from "../faux-lan";
import type { ReponseScriptee, RequeteVue } from "../faux-lan";
import { readRecording } from "../recorded-json";

type Dict = Record<string, unknown>;
type Issue = { valeur: unknown } | { erreur: string; message: string };
type Etape = {
  u?: number;
  m?: string;
  p?: string;
  json?: unknown;
  corps?: string;
  type?: string;
  fichier?: string;
  nom?: string;
  type_fichier?: string;
  services?: ReponseScriptee[];
  config?: Dict;
  reglages?: Record<string, Dict>;
  debit?: Record<string, number>;
  raz?: boolean;
};
type Reponse = {
  statut: number;
  type: string | null;
  cache: string | null;
  voix: string | null;
  car: string | null;
  corps: string;
  vues: RequeteVue[];
  restantes: number;
} | null;

/** The recording: sections of pure calls as `{input, output}` rows, the steps of the route replay and the reply recorded for each (null for a step that only sets up). A number JSON cannot write is `{"number": "NaN"}` (see recorded-json.ts). */
const V = readRecording(readFileSync(new URL("../vecteurs/voix.json", import.meta.url), "utf-8")) as {
  pures: Record<string, { input: unknown; output: unknown }[]>;
  silence: string;
  etapes: Etape[];
  reponses: Reponse[];
};

function issue(f: () => unknown): Issue {
  try {
    return { valeur: f() };
  } catch (e) {
    return { erreur: (e as Error).name, message: (e as Error).message };
  }
}

function enteteDict(e: EnTeteWav): Dict {
  return {
    taux: e.taux,
    canaux: e.canaux,
    bits: e.bits,
    octets_donnees: e.octets_donnees,
    duree_ms: dureeMs(e),
  };
}

/** What each section of pure calls returns for a recorded input. */
/** A call over a recorded input of the type `T`. */
function on<T>(f: (input: T) => unknown): (input: unknown) => unknown {
  return (input) => f(input as T);
}

const PURES: Record<string, (input: unknown) => unknown> = {
  textes: on(([t, m]: [string | null, number]) => issue(() => pourLaVoix(t, m))),
  prononcables: on((t: string | null) => estPrononcable(t)),
  bruits: on(([t, l, n]: [string, number | null, number | null]) => estBruit(t, l, n)),
  wavs: on((b64: string) => {
    const d = new Uint8Array(Buffer.from(b64, "base64"));
    return [
      issue(() => enteteDict(litEnteteWav(d))),
      issue(() => enteteDict(valideWavDictee(d, 30))),
      issue(() => enteteDict(valideWavDictee(d, 1))),
    ];
  }),
  contextes: on((d: number) => issue(() => audioCtxPour(d))),
  delais: on(([t, d]: [number, number]) => delaiStt(t, d)),
  urls: on(([b, s]: [string | null, string]) => issue(() => urlMoteur(b, s))),
  messages: on((c: number) => messageHttp(c)),
  racines: on((r: string | null) => issue(() => racineMoteur(r))),
  courants: on(([ids, cfg, a]: [string[], string, string | null]) => courant(ids, cfg, a)),
  details: on(([b64, type]: [string, string | null]) =>
    detailHttp(
      new ReponseHttp({
        statusCode: 500,
        request: { method: "POST", url: "http://x" },
        content: new Uint8Array(Buffer.from(b64, "base64")),
        headers: type ? { "content-type": type } : {},
      }),
    ),
  ),
  confiances: on((charge: Dict) => issue(() => readScores(charge))),
  cles: on(([t, cfg]: [string, Dict]) => cleCache(t, cfg as TtsConfig)),
  multipart: on((champs: [string, string][]) => {
    const data = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0xff]);
    const fichiers = [{ nom: "file", nomFichier: "dictee.wav", type: "audio/wav", data }];
    const c = multipartHttpx({ champs, fichiers }, "B0UNDARY");
    return `${Buffer.from(c.octets).toString("base64")}|${c.type}`;
  }),
};

describe("voice: pure functions", () => {
  it.each([
    ["textes", "markdown to speakable text, cut at the end of a sentence"],
    ["prononcables", "speakable text"],
    ["bruits", "whisper hallucinations: generic ones, doubtful short phrases, envelopes, loops"],
    ["wavs", "WAV header: blocks walked, formats refused, duration cap (same messages)"],
    ["contextes", "encoder context"],
    ["delais", "proportional delay"],
    ["urls", "engine URL"],
    ["messages", "HTTP messages"],
    ["racines", "engine root"],
    ["courants", "current voice"],
    ["details", "detail of an error reply"],
    ["confiances", "segment scores"],
    ["cles", "synthesis cache key"],
    ["multipart", "multipart body to the byte of httpx"],
  ])("%s: %s", (section, _title) => {
    const play = PURES[section];
    const rows = V.pures[section];
    if (play === undefined || rows === undefined) throw new Error(`no recorded section ${section}`);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows)
      expect(play(row.input), JSON.stringify(row.input).slice(0, 80)).toEqual(row.output);
  });

  it("the probe's silence is the bytes of the wave module", () => {
    expect(Buffer.from(silenceWav()).toString("base64")).toBe(V.silence);
  });

  it("two inputs of the recording that differ get distinct cache keys", () => {
    const keys = V.pures["cles"]?.map((r) => r.output as string) ?? [];
    expect(keys.every((k) => /^[0-9a-f]{32}$/u.test(k))).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("voice: routes replayed from the recording (fake LAN services)", () => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let lan: FauxLan;
  let ferme: string;
  let dossier: string;
  let restaurer: () => void;
  const debitAvant = { ...REGLAGES_VOIX.debitMax };

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    for (const nom of ["alice", "bob"])
      await t.base.run(
        "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,0)",
        [nom, "s", "h", 0],
      );
    dossier = mkdtempSync(path.join(tmpdir(), "elpis-voix-"));
    writeFileSync(path.join(dossier, "config.json"), "{}");
    restaurer = overrideConfig({ CONFIG_JSON_PATH: path.join(dossier, "config.json") });
    invalidateConfigCache();
    lan = await FauxLan.demarrer();
    ferme = await portFerme();
    reinitialiserVoix();
    app = await appTest({
      familles: [creerFamilleVoix({ base: t.base })],
      gardes: {
        session: (req) => {
          const v = req.headers["x-uid"];
          if (!v) throw new HttpError(401, "not logged in");
          req.utilisateur = { id: Number(v), username: null };
        },
      },
    });
  });

  afterAll(async () => {
    Object.assign(REGLAGES_VOIX.debitMax, debitAvant);
    reinitialiserVoix();
    await app.close();
    await lan.arreter();
    await t.fermer();
    restaurer();
    invalidateConfigCache();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("each step gives the same status, the same body and the same requests to the services", async () => {
    let n = 0;
    for (const [i, e] of V.etapes.entries()) {
      const attendu = V.reponses[i];
      if (e.config !== undefined) {
        const texte = JSON.stringify(e.config).replaceAll("<SERVICE>", lan.url).replaceAll("<FERME>", ferme);
        writeFileSync(path.join(dossier, "config.json"), texte);
        invalidateConfigCache();
        continue;
      }
      if (e.reglages !== undefined) {
        for (const [uid, r] of Object.entries(e.reglages))
          await t.base.run("UPDATE users SET settings_json=? WHERE id=?", [JSON.stringify(r), Number(uid)]);
        continue;
      }
      if (e.debit !== undefined) {
        Object.assign(REGLAGES_VOIX.debitMax, e.debit);
        continue;
      }
      if (e.raz) {
        reinitialiserVoix();
        continue;
      }
      lan.reponses = [...(e.services ?? [])];
      lan.vues.length = 0;
      const entetes: Record<string, string> = { "x-uid": String(e.u) };
      let payload: Buffer | undefined;
      if (e.fichier !== undefined) {
        const fichier = {
          nom: "file",
          nomFichier: e.nom ?? "dictee.wav",
          type: e.type_fichier ?? "audio/wav",
          data: new Uint8Array(Buffer.from(e.fichier, "base64")),
        };
        const c = multipartHttpx({ champs: [], fichiers: [fichier] });
        payload = Buffer.from(c.octets);
        entetes["content-type"] = c.type;
      } else if (e.json !== undefined) {
        payload = Buffer.from(JSON.stringify(e.json), "utf-8");
        entetes["content-type"] = "application/json";
      } else if (e.corps !== undefined) {
        payload = Buffer.from(e.corps, "utf-8");
        entetes["content-type"] = e.type ?? "";
      }
      const r = await app.inject({
        method: e.m as "GET",
        url: e.p ?? "/",
        headers: entetes,
        ...(payload ? { payload } : {}),
      });
      const type = r.headers["content-type"] as string | undefined;
      expect
        .soft(
          {
            statut: r.statusCode,
            type: type?.startsWith("application/json") ? "application/json" : (type ?? null),
            cache: (r.headers["cache-control"] as string | undefined) ?? null,
            voix: (r.headers["x-elpis-voice"] as string | undefined) ?? null,
            car: (r.headers["x-elpis-chars"] as string | undefined) ?? null,
            corps: r.rawPayload.toString("base64"),
            vues: [...lan.vues],
            restantes: lan.reponses.length,
          },
          `step ${i} : ${e.m} ${e.p} ${JSON.stringify(e.json ?? e.corps ?? "")}`,
        )
        .toEqual(attendu);
      n++;
    }
    expect(n).toBeGreaterThan(60);
  });
});

describe("voix : créneaux, débit et gardes", () => {
  beforeEach(() => reinitialiserVoix());

  it("changer le plafond ne perd pas les détenteurs", async () => {
    const take = (cap: number, ms: number) => enginePlaces("tts", cap).take({ ms });
    const held = [await take(2, 100), await take(2, 100)];
    await expect(take(1, 20)).rejects.toThrow();
    held[0]?.();
    await expect(take(1, 20)).rejects.toThrow();
    held[1]?.();
    await take(1, 100);
    await expect(take(1, 20)).rejects.toThrow();
    await take(2, 100);
  });

  it("baisse avec des créneaux libres : retirés tout de suite ; un retour réveille le premier en attente", async () => {
    enginePlaces("tts", 3);
    const leave = await enginePlaces("tts", 1).take({ ms: 100 });
    await expect(enginePlaces("tts", 1).take({ ms: 20 })).rejects.toThrow();
    const attente = enginePlaces("tts", 1).take({ ms: 1000 });
    leave();
    await attente;
  });

  it("fenêtre glissante d'une minute par route et par compte", () => {
    let horloge = 1000;
    reinitialiserVoix(() => horloge);
    const avant = REGLAGES_VOIX.debitMax.speak;
    REGLAGES_VOIX.debitMax.speak = 2;
    try {
      controleDebit("speak", 7);
      controleDebit("speak", 7);
      expect(() => controleDebit("speak", 7)).toThrow(HttpError);
      controleDebit("speak", 8);
      controleDebit("transcribe", 7);
      horloge += 61;
      controleDebit("speak", 7);
    } finally {
      REGLAGES_VOIX.debitMax.speak = avant;
    }
  });

  it("aucun créneau libre : 503 « occupé », le moteur n'est jamais appelé", async () => {
    const d = mkdtempSync(path.join(tmpdir(), "elpis-voix-occupe-"));
    writeFileSync(
      path.join(d, "config.json"),
      JSON.stringify({
        voice: { enabled: true, stt: { endpoint_url: "http://stt" }, tts: { endpoint_url: "http://tts" } },
      }),
    );
    const restaurer = overrideConfig({ CONFIG_JSON_PATH: path.join(d, "config.json") });
    invalidateConfigCache();
    const t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin, settings_json) VALUES(?,?,?,?,0,?)",
      ["alice", "s", "h", 0, '{"voice_input_enabled": true, "voice_reply_enabled": true}'],
    );
    const appels: string[] = [];
    const moteur: MoteurVoix = {
      transcribe: async () => {
        appels.push("stt");
        return { text: "x", avg_logprob: null, no_speech_prob: null };
      },
      synthesize: async () => {
        appels.push("tts");
        return [new Uint8Array([1]), "audio/wav"];
      },
    };
    const app = await appTest({
      familles: [creerFamilleVoix({ base: t.base, moteur })],
      gardes: { session: (req) => void (req.utilisateur = { id: 1, username: "alice" }) },
    });
    const attenteAvant = REGLAGES_VOIX.attenteCreneauMaxSec;
    REGLAGES_VOIX.attenteCreneauMaxSec = 0.05;
    try {
      await enginePlaces("tts", 2).take();
      await enginePlaces("tts", 2).take();
      const r = await app.inject({ method: "POST", url: "/api/voice/speak", payload: { text: "Bonjour." } });
      expect([r.statusCode, r.json()]).toEqual([
        503,
        { detail: "Synthesis engine busy: try again in a moment." },
      ]);
      expect(appels).toEqual([]);
    } finally {
      REGLAGES_VOIX.attenteCreneauMaxSec = attenteAvant;
      await app.close();
      await t.fermer();
      restaurer();
      invalidateConfigCache();
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("un anonyme est refusé avant toute validation (écart E15)", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    const app = await appTest({
      familles: [creerFamilleVoix({ base: t.base })],
      gardes: {
        session: () => {
          throw new HttpError(401, "not logged in");
        },
      },
    });
    try {
      for (const [m, u] of [
        ["GET", "/api/voice/status"],
        ["POST", "/api/voice/transcribe"],
        ["POST", "/api/voice/speak"],
      ] as const)
        expect((await app.inject({ method: m, url: u })).json()).toEqual({ detail: "not logged in" });
    } finally {
      await app.close();
      await t.fermer();
    }
  });
});

describe("voix : client (délais, vérification TLS, panne)", () => {
  let lan: FauxLan;
  beforeAll(async () => {
    lan = await FauxLan.demarrer();
  });
  afterAll(async () => {
    await lan.arreter();
  });

  it("un moteur trop lent rend VoiceTimeout (504) sans attendre au-delà du délai", async () => {
    lan.reponses = [{ statut: 200, octets: "UklGRg==", delaiMs: 3000 }];
    const cfg = { ...configVoix(configFileOf({})).tts, endpoint_url: lan.url, timeout_sec: 0.2 };
    const debut = Date.now();
    await expect(synthesize("Bonjour.", cfg)).rejects.toBeInstanceOf(VoiceTimeout);
    expect(Date.now() - debut).toBeLessThan(2500);
  });

  it("an engine that cuts the connection gives « Moteur vocal injoignable. » ; the speed is written as a number", async () => {
    lan.reponses = [{ statut: 200, coupe: true }];
    const cfg = { ...configVoix(configFileOf({})).stt, endpoint_url: lan.url };
    await expect(transcribe(silenceWav(), cfg, 1000)).rejects.toMatchObject({
      statut: 502,
      message: "Voice engine unreachable.",
    });
    lan.reponses = [{ statut: 200, octets: "UklGRg==" }];
    lan.vues.length = 0;
    await synthesize("x", { ...configVoix(configFileOf({})).tts, endpoint_url: lan.url, speed: 1 });
    expect(Buffer.from(lan.vues[0]?.corps ?? "", "base64").toString()).toBe(
      '{"text":"x","voice":"fr_FR-siwis-medium","speed":1}',
    );
  });

  it("adresse sans schéma (« IP:port ») : « Moteur vocal injoignable. » (502) comme httpx, pas une panne 500", async () => {
    for (const adresse of ["192.0.2.10:8090", "vm-sans-schema", "localhost:8090"]) {
      const cfg = { ...configVoix(configFileOf({})).stt, endpoint_url: adresse };
      await expect(transcribe(silenceWav(), cfg, 1000), adresse).rejects.toMatchObject({
        statut: 502,
        message: "Voice engine unreachable.",
      });
    }
  });

  it("client de la console branché par le port : mêmes sondes et listes que le client des routes", async () => {
    installerClientVoix(CLIENT_VOIX);
    try {
      expect(clientVoix()).toBe(CLIENT_VOIX);
      await expect(
        clientVoix().sondeStt({ ...configVoix(configFileOf({})).stt, endpoint_url: "" }),
      ).rejects.toBeInstanceOf(VoiceError);
      lan.reponses = [{ statut: 200, json: { text: " ok " } }];
      expect(
        await clientVoix().sondeStt({ ...configVoix(configFileOf({})).stt, endpoint_url: lan.url }),
      ).toMatchObject({
        text: "ok",
      });
    } finally {
      installerClientVoix(null);
    }
    expect(() => clientVoix()).toThrow("voice engine client not wired");
  });
});
