// SPDX-License-Identifier: MIT
/** apps/core/test/relay/vecteurs.test.ts — relais vers l'hôte d'outils : vecteurs de shared_infra/sandbox/relay.py (Phase 0) rejoués. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseJsonNonFinite, percentDecode } from "@elpis/common";
import type { HostDescriptor } from "@elpis/mcp";
import { identityToDict } from "@elpis/security";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { parseStoredSettings } from "@elpis/auth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { remplacerBase } from "../../src/base";
import { checkPreviewToken, makePreviewToken, previewPathUid } from "../../src/relay/apercu";
import {
  codeFermeture,
  ENREGISTRES_PAR_MAIN,
  entetesReponse,
  entetesRequete,
  FWD_REQ_HEADERS,
  HOP_BY_HOP,
  isPreviewPath,
  isRelayedPath,
  PREVIEW_PREFIXES,
  raisonFermeture,
  RELAY_PREFIXES,
  SERVIS_PAR_MAIN,
  upstreamPath,
  urlAmont,
  wsUrl,
} from "../../src/relay/chemins";
import { hostFromSpec, isLoopback, lireHotes, sandboxHostFor } from "../../src/relay/hotes";
import { identiteRelais, resolveNetworkProfileId } from "../../src/relay/identite";
import { SESSION_RECHECK_MS } from "../../src/relay/index";
import { leastLoaded } from "../../src/relay/placement";
import { decouperCible } from "@elpis/http";
import { configBacDepuis, DOMAIN_RE, PROFILE_ID_RE, profilParId } from "@elpis/sandbox";
import { executorsSection } from "@elpis/sandbox/test";
import { oublierManifeste, stripMcpPath } from "@elpis/mcp";

type Paires = [string, string][];
type Resultat<T> = { valeur: T } | { erreur: string };

interface Vecteurs {
  prefixes: string[];
  prefixes_apercu: string[];
  servis_par_main: string[];
  session_recheck_s: number;
  enregistres_par_main: string[];
  hop_by_hop: string[];
  entetes_retenus: string[];
  chemins: {
    brut: string;
    requete: string;
    decode: string;
    relaye: boolean;
    apercu: boolean;
    upstream_path: string | null;
    url: Resultat<{ chemin: string; requete: string } | null>;
  }[];
  cibles: ({ cible: string } & Resultat<{ chemin: string; requete: string }>)[];
  unquote: { entree: string; sortie: string }[];
  apercu: {
    secret: string;
    maintenant: number;
    jetons: { uid: number; ttl: number; jeton: string; exp: number }[];
    controles: ({ jeton: string; maintenant: number } & Resultat<number | null>)[];
    chemins: ({ chemin: string } & Resultat<number | null>)[];
  };
  http: {
    requetes: { entetes: Paires; amont: Record<string, string> }[];
    sans_ip: Record<string, string>;
    reponses: { entetes: Paires; statut: number; sortie: Paires }[];
  };
  fermetures: { code: number | null; raison: string; client: number; raison_client: string }[];
  ws_url: { url: string; ws: string }[];
  loopback: { url: string; loopback: boolean }[];
  specs: { spec: Record<string, unknown>; hote: Record<string, unknown> | null }[];
  strip_mcp_path: ({ url: string } & Resultat<string>)[];
  profils: { reglages: Record<string, unknown>; profil: string }[];
  identites_relais: { reglages: Record<string, unknown>; identite: Record<string, unknown> }[];
  config_bac: ({ texte: string; avertissements: string[]; profils?: [string, string][] } & (
    { config: Record<string, unknown> } | { erreur: string }
  ))[];
  regles_profils: { texte: string; id: boolean; domaine: boolean }[];
  moins_charges: { comptes: Record<string, number>; choix: string; un_seul: string; aucun: string }[];
  fichiers: Record<string, string>;
  manifestes: {
    nom: string;
    texte: string;
    env: Record<string, string>;
    hotes: [string, Record<string, unknown>][] | null;
    placement: Record<string, unknown> | null;
    hote: { id: string; url: string; token: string; relay: boolean; ws: string } | null;
  }[];
}

const V = JSON.parse(readFileSync(new URL("../vecteurs/relais.json", import.meta.url), "utf-8")) as Vecteurs;
const REGEN: Record<string, unknown> = {};
/** In recording mode keeps the value of a section, otherwise compares it with the recorded one. */
function verifier(section: string, vu: unknown, recorded: unknown): void {
  if (process.env["REGEN"]) REGEN[section] = JSON.parse(JSON.stringify(vu));
  else expect(JSON.parse(JSON.stringify(vu)), section).toEqual(recorded);
}

function aplatir(paires: Paires): string[] {
  return paires.flat();
}

function resultat<T>(fn: () => T): Resultat<T> {
  try {
    return { valeur: fn() };
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : String(e) };
  }
}

function sansNaN(v: unknown): unknown {
  if (typeof v === "number" && Number.isNaN(v)) return "NaN";
  if (Array.isArray(v)) return v.map(sansNaN);
  if (v !== null && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sansNaN(x)]));
  return v;
}

function parNom(paires: Paires): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const [nom, valeur] of paires) m.set(nom, [...(m.get(nom) ?? []), valeur]);
  return m;
}

describe("constantes du relais", () => {
  it("préfixes, aperçus, chemins servis par main, en-têtes retirés et retenus enregistrés", () => {
    expect([...RELAY_PREFIXES]).toEqual(V.prefixes);
    expect([...PREVIEW_PREFIXES]).toEqual(V.prefixes_apercu);
    expect([...SERVIS_PAR_MAIN]).toEqual(V.servis_par_main);
    expect(SESSION_RECHECK_MS).toBe(V.session_recheck_s * 1000);
    expect([...ENREGISTRES_PAR_MAIN]).toEqual(V.enregistres_par_main);
    expect([...HOP_BY_HOP].sort()).toEqual(V.hop_by_hop);
    expect([...FWD_REQ_HEADERS]).toEqual(V.entetes_retenus);
  });
});

describe("chemins : décodage, refus et URL amont", () => {
  it.each(V.chemins.map((c) => [`${c.brut} ?${c.requete}`, c] as const))("%s", (_nom, c) => {
    expect(percentDecode(c.brut)).toBe(c.decode);
    expect(isRelayedPath(c.decode)).toBe(c.relaye);
    expect(isPreviewPath(c.decode)).toBe(c.apercu);
    expect(upstreamPath(c.brut)).toBe(c.upstream_path);
    expect("valeur" in c.url).toBe(true);
    const attendu = "valeur" in c.url ? c.url.valeur : undefined;
    const url = urlAmont("http://127.0.0.1:8765", c.brut, c.requete);
    if (attendu === null || attendu === undefined) {
      expect(url).toBeNull();
    } else {
      expect(url).not.toBeNull();
      expect(percentDecode(url?.pathname ?? "")).toBe(attendu.chemin);
      expect(percentDecode((url?.search ?? "").slice(1))).toBe(attendu.requete);
      expect(`${url?.origin}`).toBe("http://127.0.0.1:8765");
    }
  });

  it.each(V.unquote.map((u) => [JSON.stringify(u.entree), u] as const))("unquote %s", (_nom, u) => {
    expect(percentDecode(u.entree)).toBe(u.sortie);
  });

  it("cibles de requête (httptools.parse_url)", () => {
    verifier(
      "cibles",
      V.cibles.map((c) => ({ cible: c.cible, ...resultat(() => decouperCible(c.cible)) })),
      V.cibles,
    );
  });
});

describe("jeton d'aperçu", () => {
  const options = (maintenant: number) => ({ secret: V.apercu.secret, maintenant });

  it("jetons émis à l'identique (clé dérivée du secret, signature tronquée à 32)", () => {
    for (const j of V.apercu.jetons) {
      expect(makePreviewToken(j.uid, j.ttl, options(V.apercu.maintenant))).toEqual([j.jeton, j.exp]);
    }
  });

  it("contrôle d'un jeton", () => {
    const vu = V.apercu.controles.map((c) => ({
      jeton: c.jeton,
      maintenant: c.maintenant,
      ...resultat(() => checkPreviewToken(c.jeton, options(c.maintenant))),
    }));
    verifier("apercu.controles", vu, V.apercu.controles);
  });

  it("propriétaire d'un chemin d'aperçu", () => {
    const vu = V.apercu.chemins.map((c) => ({
      chemin: c.chemin,
      ...resultat(() => previewPathUid(c.chemin, options(V.apercu.maintenant))),
    }));
    verifier("apercu.chemins", vu, V.apercu.chemins);
  });
});

describe("en-têtes relayés", () => {
  it("requête : liste blanche, le dernier l'emporte, jeton de service, enveloppe, X-Forwarded-For", () => {
    for (const r of V.http.requetes) {
      const amont = {
        ...entetesRequete(aplatir(r.entetes)),
        authorization: "Bearer svc",
        "x-elpis-identity": "<signé>",
        "x-forwarded-for": "10.0.0.9",
      };
      expect(amont).toEqual(r.amont);
    }
    expect({ ...entetesRequete([]), authorization: "Bearer svc", "x-elpis-identity": "<signé>" }).toEqual(
      V.http.sans_ip,
    );
  });

  it("réponse : hop-by-hop retirés, doublons gardés, x-accel-buffering ajouté", () => {
    for (const r of V.http.reponses) {
      expect(entetesReponse(aplatir(r.entetes))).toEqual(parNom(r.sortie));
    }
  });
});

describe("fermeture WebSocket", () => {
  it("codes réservés ou hors bornes → 1011, comme _relay_ws", () => {
    for (const f of V.fermetures)
      if (f.code !== null) expect(codeFermeture(f.code), String(f.code)).toBe(f.client);
  });

  it("raison tronquée à 120 points de code, puis aux 123 octets d'une trame", () => {
    for (const f of V.fermetures) {
      const r = raisonFermeture(f.raison);
      if (Buffer.byteLength(f.raison_client, "utf8") <= 123) expect(r).toBe(f.raison_client);
      else {
        expect(f.raison_client.startsWith(r)).toBe(true);
        expect(Buffer.byteLength(r, "utf8")).toBeLessThanOrEqual(123);
        expect(Buffer.byteLength(f.raison_client.slice(0, r.length + 2), "utf8")).toBeGreaterThan(123);
      }
    }
  });
});

describe("hôtes d'outils", () => {
  it("URL WebSocket, boucle locale, entrée d'hôte, origine d'une URL MCP, profil réseau", () => {
    for (const w of V.ws_url) expect(wsUrl(w.url)).toBe(w.ws);
    verifier(
      "loopback",
      V.loopback.map((l) => ({ url: l.url, loopback: isLoopback(l.url) })),
      V.loopback,
    );
    verifier(
      "specs",
      V.specs.map((s) => {
        const spec: HostDescriptor = {
          ...(typeof s.spec["url"] === "string" ? { url: s.spec["url"] } : {}),
          ...(typeof s.spec["token"] === "string" ? { token: s.spec["token"] } : {}),
          ...(typeof s.spec["relay"] === "boolean" ? { relay: s.spec["relay"] } : {}),
        };
        return { spec: s.spec, hote: hostFromSpec("h", spec) };
      }),
      V.specs,
    );
    verifier(
      "strip_mcp_path",
      V.strip_mcp_path.map((s) => ({ url: s.url, ...resultat(() => stripMcpPath(s.url)) })),
      V.strip_mcp_path,
    );
    verifier(
      "profils",
      V.profils.map((p) => ({
        reglages: p.reglages,
        profil: resolveNetworkProfileId(parseStoredSettings(p.reglages).settings),
      })),
      V.profils,
    );
  });

  describe("manifeste", () => {
    let dossier = "";
    const variables = [
      "APP_MCP_MANIFEST",
      "LOCAL_MCP_URL",
      "LOCAL_MCP_TOKEN",
      "VECTEUR_URL",
      "VECTEUR_ABSENT",
    ];
    const avant = Object.fromEntries(variables.map((v) => [v, process.env[v]]));

    const restaurer = (): void => {
      for (const [v, x] of Object.entries(avant)) {
        if (x === undefined) delete process.env[v];
        else process.env[v] = x;
      }
    };

    beforeAll(() => {
      dossier = mkdtempSync(join(tmpdir(), "elpis-relais-mcp-"));
      for (const [nom, hex] of Object.entries(V.fichiers))
        writeFileSync(join(dossier, nom), Buffer.from(hex, "hex"));
    });

    afterAll(() => {
      restaurer();
      oublierManifeste();
      rmSync(dossier, { recursive: true, force: true });
    });

    it("manifestes : hôtes déclarés, placement et hôte par défaut", async () => {
      const vus: unknown[] = [];
      for (const m of V.manifestes) {
        const chemin = join(dossier, `${m.nom}.json`);
        writeFileSync(chemin, m.texte.replaceAll("<dossier>", dossier), "utf-8");
        for (const v of variables) delete process.env[v];
        Object.assign(process.env, m.env, { APP_MCP_MANIFEST: chemin });
        oublierManifeste();
        const declares = lireHotes();
        const remplacer = (v: unknown): unknown =>
          JSON.parse(JSON.stringify(v).replaceAll(dossier, "<dossier>"));
        const hote = await sandboxHostFor(null);
        vus.push({
          nom: m.nom,
          texte: m.texte,
          env: m.env,
          hotes: remplacer(sansNaN([...declares.hotes].map(([id, spec]) => [id, { ...spec }]))),
          placement: { ...declares.placement },
          hote: hote === null ? null : { ...hote, ws: wsUrl(hote.url) },
        });
      }
      verifier("manifestes", vus, V.manifestes);
    });
  });

  describe("moins chargé (placement by_user)", () => {
    it("compte par hôte, ordre de déclaration pour départager, défaut sans URL", async () => {
      const hotes = new Map<string, HostDescriptor>([
        ["a", { url: "http://a" }],
        ["b", { url: "http://b" }],
        ["c", { url: " " }],
        ["d", { url: "http://d" }],
      ]);
      for (const cas of V.moins_charges) {
        const t = ouvrirBaseDeTest("sqlite");
        try {
          await initialiserBase(t.base);
          let uid = 1;
          for (const [hote, n] of Object.entries(cas.comptes)) {
            for (let i = 0; i < n; i++) {
              await t.base.run(
                "INSERT INTO sandbox_placements(user_id, host_id, created_at, updated_at) VALUES (?, ?, 0, 0)",
                [uid++, hote],
              );
            }
          }
          remplacerBase(t.base);
          expect(await leastLoaded(hotes, "defaut")).toBe(cas.choix);
          expect(
            await leastLoaded(
              new Map([
                ["c", { url: "" }],
                ["b", { url: "http://b" }],
              ]),
              "defaut",
            ),
          ).toBe(cas.un_seul);
          expect(await leastLoaded(new Map([["c", { url: "  " }]]), "defaut")).toBe(cas.aucun);
        } finally {
          remplacerBase(undefined);
          await t.fermer();
        }
      }
    });
  });
});

describe("profils réseau revérifiés à la lecture (7867257, 4c76244)", () => {
  it("règles de la console : identifiant, domaine en IGNORECASE ASCII", () => {
    for (const r of V.regles_profils) {
      expect([PROFILE_ID_RE.test(r.texte), DOMAIN_RE.test(r.texte)], JSON.stringify(r.texte)).toEqual([
        r.id,
        r.domaine,
      ]);
    }
  });

  it("sections d'exécuteurs : avertissements, configuration lue et profils retrouvés", () => {
    const vu = V.config_bac.map((c) => {
      const avertis: string[] = [];
      const r = resultat(() =>
        configBacDepuis(executorsSection(parseJsonNonFinite(c.texte)), (m) => avertis.push(`[sandbox] ${m}`)),
      );
      if (!("valeur" in r)) return { texte: c.texte, erreur: r.erreur };
      return {
        texte: c.texte,
        avertissements: [...new Set(avertis)],
        config: r.valeur,
        ...(c.profils === undefined ? {} : { profils: c.profils.map(([id]) => [id, profilParId(r.valeur, id).id]) }),
      };
    });
    verifier("config_bac", vu, V.config_bac);
  });
});

describe("identité du relais (_identity_for) : profil effectif et imposition transmise", () => {
  it("enveloppe de main pour chaque réglage du compte", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      remplacerBase(t.base);
      const vus: unknown[] = [];
      for (const [i, cas] of V.identites_relais.entries()) {
        const uid = 100 + i;
        await t.base.run(
          "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin, settings_json) VALUES (?, ?, 's', 'h', 0, 1, ?)",
          [uid, `hugo${i}`, JSON.stringify(cas.reglages)],
        );
        const obtenu = identityToDict(await identiteRelais(uid));
        vus.push({ reglages: cas.reglages, identite: { ...obtenu, user_id: 7, username: "hugo" } });
      }
      verifier("identites_relais", vus, V.identites_relais);
    } finally {
      remplacerBase(undefined);
      await t.fermer();
    }
  });
});

afterAll(() => {
  if (process.env["REGEN"]) writeFileSync(process.env["REGEN"], JSON.stringify(REGEN));
});
