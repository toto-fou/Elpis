// SPDX-License-Identifier: MIT
/** apps/core/test/relay/vecteurs.test.ts — relais vers l'hôte d'outils : vecteurs de shared_infra/sandbox/relay.py (Phase 0) rejoués. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ErreurPython, percentDecode, safeSlice, urlsplit } from "@elpis/common";
import { parseJsonPy } from "@elpis/config";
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

function aplatir(paires: Paires): string[] {
  return paires.flat();
}

function resultat<T>(fn: () => T): Resultat<T> {
  try {
    return { valeur: fn() };
  } catch (e) {
    return {
      erreur: e instanceof ErreurPython ? e.type : e instanceof RangeError ? "ValueError" : String(e),
    };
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
  it("préfixes, aperçus, chemins servis par main, en-têtes retirés et retenus identiques au Python", () => {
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

  it.each(V.cibles.map((c) => [c.cible, c] as const))("cible %s (httptools.parse_url)", (_nom, c) => {
    expect(resultat(() => decouperCible(c.cible))).toEqual(
      "valeur" in c ? { valeur: c.valeur } : { erreur: c.erreur },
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

  // Retired rows: an owner or expiry field the signature does not cover as written (`+7`, ` 7`, `07`, non-ASCII digits) was read by Python's int(); no issued token has that form.
  const canonicalFields = (jeton: string): boolean =>
    jeton
      .split("-")
      .slice(0, 2)
      .every((f) => /^(?:0|[1-9][0-9]*)$/u.test(f));
  it.each(
    V.apercu.controles
      .filter((c) => !("valeur" in c && c.valeur !== null) || canonicalFields(c.jeton))
      .map((c) => [`${c.jeton} @${c.maintenant}`, c] as const),
  )("contrôle %s", (_n, c) => {
    const r = resultat(() => checkPreviewToken(c.jeton, options(c.maintenant)));
    // Recorded TypeError rows: Python's compare_digest raised on a non-ASCII signature; such a signature is a plain refusal.
    expect(r).toEqual("valeur" in c ? { valeur: c.valeur } : { valeur: null });
  });

  it("propriétaire d'un chemin d'aperçu", () => {
    for (const c of V.apercu.chemins) {
      const r = resultat(() => previewPathUid(c.chemin, options(V.apercu.maintenant)));
      expect(r, c.chemin).toEqual("valeur" in c ? { valeur: c.valeur } : { erreur: c.erreur });
    }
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
    // Écart voulu : une URL illisible n'est plus prise pour locale (le Python répondait vrai).
    const illisible = (url: string): boolean => {
      try {
        urlsplit(url);
        return false;
      } catch (e) {
        if (e instanceof RangeError || e instanceof ErreurPython) return true;
        throw e;
      }
    };
    for (const l of V.loopback) expect(isLoopback(l.url), l.url).toBe(illisible(l.url) ? false : l.loopback);
    // Retired rows (4): a url or token that is not text, and a relay that is not a boolean, were read through Python's str() and truthiness; the manifest reader refuses such a host.
    const readable = (s: { spec: Record<string, unknown> }): boolean =>
      ["url", "token"].every(
        (k) => s.spec[k] === undefined || s.spec[k] === null || typeof s.spec[k] === "string",
      ) &&
      (s.spec["relay"] === undefined || typeof s.spec["relay"] === "boolean");
    for (const s of V.specs.filter(readable)) {
      const url = typeof s.spec["url"] === "string" ? s.spec["url"] : "";
      const attendu =
        illisible(url) && typeof s.spec["relay"] !== "boolean" && s.hote !== null
          ? { ...s.hote, relay: true }
          : s.hote;
      const spec: HostDescriptor = {
        ...(typeof s.spec["url"] === "string" ? { url: s.spec["url"] } : {}),
        ...(typeof s.spec["token"] === "string" ? { token: s.spec["token"] } : {}),
        ...(typeof s.spec["relay"] === "boolean" ? { relay: s.spec["relay"] } : {}),
      };
      expect(hostFromSpec("h", spec), JSON.stringify(s.spec)).toEqual(attendu);
    }
    for (const s of V.strip_mcp_path) {
      expect(resultat(() => stripMcpPath(s.url))).toEqual(
        "valeur" in s ? { valeur: s.valeur } : { erreur: s.erreur },
      );
    }
    // Rows the stored settings schema reads differently from the Python reading: a profile id that is not text.
    const UNREADABLE: Record<number, string> = {
      5: "isolated",
      6: "isolated",
      7: "isolated",
      12: "isolated",
    };
    for (const [i, p] of V.profils.entries())
      expect(resolveNetworkProfileId(parseStoredSettings(p.reglages).settings), `profil ${i}`).toBe(
        UNREADABLE[i] ?? p.profil,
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

    it.each(V.manifestes.map((m) => [m.nom, m] as const))("%s", async (nom, m) => {
      const chemin = join(dossier, `${nom}.json`);
      writeFileSync(chemin, m.texte.replaceAll("<dossier>", dossier), "utf-8");
      for (const v of variables) delete process.env[v];
      Object.assign(process.env, m.env, { APP_MCP_MANIFEST: chemin });
      oublierManifeste();
      const declares = lireHotes();
      const remplacer = (v: unknown): unknown =>
        JSON.parse(JSON.stringify(v).replaceAll(dossier, "<dossier>"));
      // Deviation: the first line of a `${file:…}` is read with `trim()`, which drops a leading U+FEFF; the recording kept it.
      const withoutBom = (v: unknown): unknown => JSON.parse(JSON.stringify(v).replaceAll("\ufeff", ""));
      // Deviation: the manifest keeps the keys of a host it knows (url, token, relay, families, serve); the recording kept every key.
      const knownKeys = new Set(["url", "token", "relay", "families", "serve"]);
      const knownOnly = (hotes: unknown): unknown =>
        (hotes as [string, Record<string, unknown>][]).map(([id, spec]) => [
          id,
          Object.fromEntries(Object.entries(spec).filter(([k]) => knownKeys.has(k))),
        ]);
      expect(remplacer(sansNaN([...declares.hotes].map(([id, spec]) => [id, { ...spec }])))).toEqual(
        knownOnly(withoutBom(m.hotes ?? [])),
      );
      // Deviation: a whole-number `placement.host` is read as its digits.
      const placement = m.placement ?? {};
      expect({ ...declares.placement }).toEqual(
        typeof placement["host"] === "number" ? { ...placement, host: String(placement["host"]) } : placement,
      );
      const hote = await sandboxHostFor(null);
      // Deviation: a host declared as something else than an object stops the resolution of the default host.
      const voulu = nom === "hotes_non_objets" ? null : m.hote;
      expect(hote === null ? null : { ...hote, ws: wsUrl(hote.url) }).toEqual(voulu);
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

/** Rules of step 4.4 that explain a difference with the Python recording of the executors section (decisions-4.4.md). */
const SECTION_RULES = {
  shape: "a section or a sub-section that is not an object takes its defaults; nothing throws",
  unset: "null or blank text means unset: the default",
  "D-2a": "a config.json boolean is a JSON boolean, 0/1 or a boolean word; any other value takes the default",
  "D-4":
    "an integer is a safe integer or integer text: a fraction, a boolean, 1_000, NaN or Infinity takes the default",
  "D-5":
    "a text key holds text: a number or a boolean takes the default (an id that is neither text nor an integer: the entry is not a profile)",
  "integer port":
    "a port is a safe integer or integer text: any other element is left out; ports written as anything but a list close the profile",
  lists:
    "a list key holds a list of text: anything else is empty, an element that is not text is left out (traced by the config reader, not by the sandbox)",
  "unreadable isolation":
    "runtime or extra_run_args that does not read keeps no option and is listed in unreadableKeys: no container is created",
  entries: "an entry without an id or a name, and an unknown mode, are warned",
  "named by id":
    "an entry whose id reads stays a profile when its name is a value other than text, named by its id; an integer id reads as its digits",
  "built-in isolated":
    "the network of the built-in profile isolated is fixed (no network): the network settings of its entry are not read, with a warning",
} as const;

interface SectionDifference {
  readonly rules: readonly (keyof typeof SECTION_RULES)[];
  readonly warningsRemoved?: readonly string[];
  readonly warningsAdded?: readonly string[];
  readonly settings?: Readonly<Record<string, unknown>>;
  /** Ids of the profiles read now, in order. */
  readonly ids?: readonly string[];
  /** Fields that differ in the profile of that id (`id#n`: its n-th duplicate); a profile not recorded is compared with an empty one. */
  readonly profiles?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly lookups?: readonly (readonly [string, string])[];
}

/** Recorded executors cases read differently since the section goes through the config schema, by case index; every case also carries `unreadableKeys` (empty unless listed). */
// prettier-ignore
const SECTION_DIFFERENCES: Readonly<Record<number, SectionDifference>> = {
  // "x"
  5: { rules: ["shape"] },
  // 5
  6: { rules: ["shape"] },
  // [1]
  7: { rules: ["shape"] },
  // {"limits": [1]}
  9: { rules: ["shape"] },
  // {"limits": {"memory_mb": "4096", "cpu_quota_pct": 50.9, "pids_max": true, "timeout_s": " 7_0 "}, "id
  10: { rules: ["D-4","D-2a","unreadable isolation"], warningsRemoved: ["[sandbox] executors.extra_run_args : --a 5 (option non permise) ignoré","[sandbox] executors.extra_run_args : ['x'] None (option non permise) ignoré"], settings: {"pids_max":512,"timeout_s":600,"force_user_docker":false,"unreadableKeys":["executors.extra_run_args"]} },
  // {"limits": {"memory_mb": "abc"}}
  11: { rules: ["D-4"] },
  // {"limits": {"timeout_s": null}}
  12: { rules: ["unset"] },
  // {"idle_kill_hours": null}
  13: { rules: ["unset"] },
  // {"limits": {"pids_max": Infinity}}
  14: { rules: ["D-4"] },
  // {"limits": {"pids_max": NaN}}
  15: { rules: ["D-4"] },
  // {"exec_user": 0, "runtime": 5}
  16: { rules: ["unreadable isolation"], settings: {"runtime":"","unreadableKeys":["executors.runtime"]} },
  // {"extra_run_args": "--x"}
  17: { rules: ["unreadable isolation"], warningsRemoved: ["[sandbox] executors.extra_run_args : - (option non permise) ignoré","[sandbox] executors.extra_run_args : - x (option non permise) ignoré"], settings: {"unreadableKeys":["executors.extra_run_args"]} },
  // {"extra_run_args": 3}
  18: { rules: ["unreadable isolation"], settings: {"unreadableKeys":["executors.extra_run_args"]} },
  // {"network_profiles": [{"id": "lan", "name": "LAN", "mode": "allowlist_ip", "ips": ["10.0.0.0/24", " 
  20: { rules: ["integer port","lists"], warningsRemoved: ["[sandbox] profil réseau 'lan' : ips '7' ignoré (IPv4 attendue)","[sandbox] profil réseau 'lan' : ips '1.5' ignoré (IPv4 attendue)","[sandbox] profil réseau 'lan' : ips 'None' ignoré (IPv4 attendue)","[sandbox] profil réseau 'lan' : ips 'False' ignoré (IPv4 attendue)","[sandbox] profil réseau 'lan' : ips \"['a']\" ignoré (IPv4 attendue)","[sandbox] profil réseau 'lan' : ips \"{'k': 1}\" ignoré (IPv4 attendue)","[sandbox] profil réseau 'lan' : domaine '5' ignoré (invalide)","[sandbox] profil réseau 'lan' : domaine 'none' ignoré (invalide)"], profiles: {"lan":{"ports":[443,80,22]}} },
  // {"network_profiles": [{"id": "a", "name": "A", "ports": [Infinity]}]}
  21: { rules: ["integer port"], warningsAdded: ["[sandbox] network profile 'a': no valid port, no destination kept"], ids: ["isolated","a"], profiles: {"a":{"name":"A"}} },
  // {"network_profiles": [{"id": "a", "name": "A", "ports": "443", "ips": "10.1", "dns": {"x": 1}}]}
  22: { rules: ["integer port","lists"], warningsRemoved: ["[sandbox] profil réseau 'a' : ips '1' ignoré (IPv4 attendue)","[sandbox] profil réseau 'a' : ips '0' ignoré (IPv4 attendue)","[sandbox] profil réseau 'a' : ips '.' ignoré (IPv4 attendue)","[sandbox] profil réseau 'a' : dns 'x' ignoré (IPv4 attendue)"], warningsAdded: ["[sandbox] network profile 'a': no valid port, no destination kept"], profiles: {"a":{"ports":[]}} },
  // {"network_profiles": [{"id": "a", "name": "A", "ports": 5}]}
  23: { rules: ["integer port"], warningsAdded: ["[sandbox] network profile 'a': no valid port, no destination kept"], ids: ["isolated","a"], profiles: {"a":{"name":"A"}} },
  // {"network_profiles": [{"id": "a", "name": "A", "ips": true}]}
  24: { rules: ["lists"], ids: ["isolated","a"], profiles: {"a":{"name":"A"}} },
  // {"network_profiles": [{"id": "a", "name": "A", "domains": "a.com"}]}
  25: { rules: ["lists"], warningsRemoved: ["[sandbox] profil réseau 'a' : domaine 'a' ignoré (invalide)","[sandbox] profil réseau 'a' : domaine 'c' ignoré (invalide)","[sandbox] profil réseau 'a' : domaine 'o' ignoré (invalide)","[sandbox] profil réseau 'a' : domaine 'm' ignoré (invalide)"] },
  // {"network_profiles": [{"id": "a", "name": "A", "domains": 7}]}
  26: { rules: ["lists"], ids: ["isolated","a"], profiles: {"a":{"name":"A"}} },
  // {"network_profiles": [{"id": "Lan", "name": "L"}, {"id": " lan ", "name": " Le LAN ", "mode": "BRIDG
  27: { rules: ["D-5","entries","named by id"], warningsRemoved: ["[sandbox] profil réseau ignoré : identifiant de profil invalide : 'True'"], warningsAdded: ["[sandbox] network profile 'lan': unknown mode 'BRIDGE', no network","[sandbox] network profile ignored: no id or no name"], ids: ["isolated","lan","bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","5","lan","a","web"], profiles: {"5":{"name":"5"}} },
  // {"network_profiles": [{"id": "isolated", "name": "Isol\u00e9 maison", "mode": "bridge"}, {"id": "z", "name": "Z"}]}
  28: { rules: ["built-in isolated"], warningsAdded: ["[sandbox] config.json › executors.network_profiles: the network of the built-in profile isolated is fixed (no network), these keys of its entry are not read: mode"], profiles: {"isolated":{"mode":"none"}} },
  // {"network_profiles": 4}
  31: { rules: ["lists"] },
  // {"network_mode": "bridge", "network_allowlist": ["1.2.3.4", 5, null]}
  32: { rules: ["lists"], warningsRemoved: ["[sandbox] profil réseau 'legacy' : ips '5' ignoré (IPv4 attendue)","[sandbox] profil réseau 'legacy' : ips 'None' ignoré (IPv4 attendue)"] },
  // {"network_allowlist": "10.0.0.1"}
  33: { rules: ["lists"], warningsRemoved: ["[sandbox] profil réseau 'legacy' : ips '1' ignoré (IPv4 attendue)","[sandbox] profil réseau 'legacy' : ips '0' ignoré (IPv4 attendue)","[sandbox] profil réseau 'legacy' : ips '.' ignoré (IPv4 attendue)"], ids: ["isolated"], lookups: [["legacy","isolated"]] },
  // {"network_mode": 7}
  35: { rules: ["D-5"], ids: ["isolated"], lookups: [["legacy","isolated"]] },
  // {"network_allowlist": 5}
  36: { rules: ["lists"] },
  // {"network_allowlist": {"a": 1}, "network_mode": ""}
  37: { rules: ["lists"], warningsRemoved: ["[sandbox] profil réseau 'legacy' : ips 'a' ignoré (IPv4 attendue)"], ids: ["isolated"], lookups: [["legacy","isolated"]] },
};

/** A profile with nothing set, the base of a profile the recording does not hold. */
function emptyProfile(id: string): Record<string, unknown> {
  return {
    id,
    name: "",
    mode: "none",
    ips: [],
    description: "",
    domains: [],
    ports: [],
    dns: [],
    block_metadata: false,
    block_lan: false,
    block_host: false,
    git_access: "all",
    git_servers: [],
  };
}

/** What a recorded executors case gives now: its recording (a recorded error: the defaults of case 0), changed where `SECTION_DIFFERENCES` says. */
function sectionNow(
  c: Vecteurs["config_bac"][number],
  i: number,
): {
  warnings: string[];
  warningsInAnyOrder: boolean;
  config: Record<string, unknown>;
  lookups?: [string, string][];
} {
  const d = SECTION_DIFFERENCES[i];
  const defaults = V.config_bac[0];
  if (defaults === undefined || !("config" in defaults)) throw new Error("case 0 holds the defaults");
  if ("erreur" in c && d === undefined) throw new Error(`case ${i}: a recorded error must be listed`);
  const recorded = profileTextCutInUnits("config" in c ? c.config : defaults.config);
  const listed = recorded["network_profiles"];
  const profiles = Array.isArray(listed)
    ? listed.filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null)
    : [];
  const seen = new Map<string, number>();
  const ids = d?.ids ?? profiles.map((p) => String(p["id"]));
  const network_profiles = ids.map((id) => {
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    const base = profiles.filter((p) => p["id"] === id)[n] ?? emptyProfile(id);
    return { ...base, ...d?.profiles?.[n === 0 ? id : `${id}#${n}`] };
  });
  const removed = (d?.warningsRemoved ?? []).map(inSandboxWords);
  const lookups = c.profils?.map(([id, p]): [string, string] => [
    id,
    d?.lookups?.find(([x]) => x === id)?.[1] ?? p,
  ]);
  return {
    warnings: [
      ...c.avertissements.map(inSandboxWords).filter((w) => !removed.includes(w)),
      ...(d?.warningsAdded ?? []).map(asJsonQuoted),
    ],
    warningsInAnyOrder: removed.length > 0 || (d?.warningsAdded ?? []).length > 0,
    config: { ...recorded, unreadableKeys: [], ...d?.settings, network_profiles },
    ...(lookups === undefined ? {} : { lookups }),
  };
}

/** The recording's profile warnings in the words the sandbox writes them (English). */
const RECORDED_WORDS: readonly (readonly [RegExp, string])[] = [
  [
    /^\[sandbox\] profil réseau ignoré : identifiant de profil invalide : (.*)$/su,
    "[sandbox] network profile ignored: invalid profile id $1",
  ],
  [
    /^\[sandbox\] profil réseau (.*?) : (ips|dns) (.*) ignoré \(IPv4 attendue\)$/su,
    "[sandbox] network profile $1: $2 $3 ignored (IPv4 expected)",
  ],
  [
    /^\[sandbox\] profil réseau (.*?) : domaine (.*) ignoré \(invalide\)$/su,
    "[sandbox] network profile $1: domain $2 ignored (invalid)",
  ],
  [
    /^\[sandbox\] profil réseau (.*?) : aucun port valide, aucune destination gardée$/su,
    "[sandbox] network profile $1: no valid port, no destination kept",
  ],
  [
    /^\[sandbox\] profil réseau (.*?) : git_access (.*) illisible, serveurs listés seuls$/su,
    "[sandbox] network profile $1: git_access $2 unreadable, listed servers only",
  ],
  [
    /^\[sandbox\] profil réseau (.*?) : serveur Git (.*) ignoré \(hôte\[:port\]\[\/organisation\] attendu\)$/su,
    "[sandbox] network profile $1: Git server $2 ignored (host[:port][/organization] expected)",
  ],
];
/** The sandbox quotes a value as JSON ("x"); the recording quoted it as a Python repr ('x'). */
const asJsonQuoted = (text: string): string =>
  text.replace(/'((?:[^'\\]|\\.)*)'/gsu, (_all, inner: string) => `"${inner.replaceAll('"', '\\"')}"`);
const inSandboxWords = (w: string): string =>
  asJsonQuoted(RECORDED_WORDS.reduce((text, [french, english]) => text.replace(french, english), w));

/** Deviation: a profile name is cut at 60 UTF-16 units and a description at 200, the recording cut in code points; only astral text differs. */
function profileTextCutInUnits(config: Record<string, unknown>): Record<string, unknown> {
  const profiles = config["network_profiles"] as { name: string; description: string }[];
  return {
    ...config,
    network_profiles: profiles.map((p) => ({
      ...p,
      name: safeSlice(p.name, 0, 60),
      description: safeSlice(p.description, 0, 200),
    })),
  };
}

describe("profils réseau revérifiés à la lecture (7867257, 4c76244)", () => {
  it("règles de la console : identifiant, domaine en IGNORECASE ASCII", () => {
    for (const r of V.regles_profils) {
      expect([PROFILE_ID_RE.test(r.texte), DOMAIN_RE.test(r.texte)], JSON.stringify(r.texte)).toEqual([
        r.id,
        r.domaine,
      ]);
    }
  });

  it.each(V.config_bac.map((c, i) => [c.texte.slice(0, 70), c, i] as const))("executors %s", (_nom, c, i) => {
    const avertis: string[] = [];
    const r = resultat(() =>
      configBacDepuis(executorsSection(parseJsonPy(c.texte)), (m) => avertis.push(`[sandbox] ${m}`)),
    );
    const now = sectionNow(c, i);
    const warnings = [...new Set(avertis)];
    if (now.warningsInAnyOrder) expect([...warnings].sort()).toEqual([...now.warnings].sort());
    else expect(warnings).toEqual(now.warnings);
    if (!("valeur" in r)) throw new Error(`erreur inattendue : ${r.erreur}`);
    expect(r.valeur).toEqual(now.config);
    expect(now.lookups?.map(([id]) => [id, profilParId(r.valeur, id).id])).toEqual(now.lookups);
  });

  it("each difference with the recording names a recorded case and documented rules", () => {
    for (const [i, d] of Object.entries(SECTION_DIFFERENCES)) {
      expect(V.config_bac[Number(i)], `case ${i}`).toBeDefined();
      for (const rule of d.rules) expect(SECTION_RULES[rule], `case ${i}`).toMatch(/\w/u);
    }
  });
});

describe("identité du relais (_identity_for) : profil effectif et imposition transmise", () => {
  it("enveloppe de main pour chaque réglage du compte", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      remplacerBase(t.base);
      for (const [i, cas] of V.identites_relais.entries()) {
        const uid = 100 + i;
        await t.base.run(
          "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin, settings_json) VALUES (?, ?, 's', 'h', 0, 1, ?)",
          [uid, `hugo${i}`, JSON.stringify(cas.reglages)],
        );
        const obtenu = identityToDict(await identiteRelais(uid));
        // Rows whose profile id is not text (a `null` imposition included): the stored settings schema gives the isolated profile, and an imposition that is not text imposes it.
        const DIFFERENCES: Record<number, Record<string, string>> = {
          5: { network_profile_id: "isolated" },
          6: { network_profile_id: "isolated", forced_network_profile_id: "isolated" },
          7: { network_profile_id: "isolated" },
          9: { forced_network_profile_id: "isolated" },
          11: { forced_network_profile_id: "isolated" },
          12: { network_profile_id: "isolated", forced_network_profile_id: "isolated" },
        };
        expect({ ...obtenu, user_id: 7, username: "hugo" }, JSON.stringify(cas.reglages)).toEqual({
          ...cas.identite,
          ...DIFFERENCES[i],
        });
      }
    } finally {
      remplacerBase(undefined);
      await t.fermer();
    }
  });
});
