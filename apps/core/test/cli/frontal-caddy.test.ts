// SPDX-License-Identifier: MIT
/** apps/core/test/cli/frontal-caddy.test.ts — frontal Caddy : `@bootstrap` ↔ routes et scripts servis par main, gabarits adaptés par caddy comparés en entier, install_caddy.sh joué dans un espace de noms. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { httpsPorts, invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { forgetAuditConfiguration } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { defaultConfig } from "@elpis/toolhost";
import { composeCore } from "../../src/composition";
import { adresseEcoute } from "../../src/ecoute";
import { installerCrochetJournal } from "../../src/journal";
import { installerRelaisModeles } from "../../src/llm/cache-modeles";
import { installerDiffusion } from "../../src/llm/ports";
import { appTest, journalMuet } from "../aides";
import { dependancesAuth } from "./aides";

type Dict = Record<string, unknown>;

/** Gabarits du dépôt qui porte ce test (un `@elpis/config` lié depuis un autre arbre lirait les siens). */
const RACINE = join(import.meta.dirname, "..", "..", "..", "..");
const CADDY = join(RACINE, "deploy", "caddy");
const GABARIT = join(CADDY, "Caddyfile.template");
const PKI = "/etc/caddy/elpis-pki";
const MAIN = adresseEcoute(undefined, "main").port;
const ADMIN = adresseEcoute(undefined, "admin").port;
/** Listener of the web preview (`apps/core/src/web-preview`). */
const PREVIEW = 8003;
/** L'extracteur du RAG (Python, :8000) n'a aucun site : seul le core l'appelle, en local. */
const RAG = 8000;
/** Points d'entrée tapés par l'utilisateur (aucun script ne les télécharge). */
const ENTREES = ["/agent", "/agent.ps1"];
const HOTE = "192.168.0.10";

function bloc(texte: string, site: string): string {
  const echappe = site.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const m = new RegExp(`^${echappe} \\{$([\\s\\S]*?)^\\}$`, "mu").exec(texte);
  if (!m) throw new Error(`site ${site} introuvable`);
  return m[1] ?? "";
}

const BOOTSTRAP = (/^\t@bootstrap path (.+)$/mu.exec(bloc(readFileSync(GABARIT, "utf-8"), ":80"))?.[1] ?? "")
  .split(" ")
  .filter(Boolean);

/** Correspondance du matcher `path` de Caddy : exact, ou préfixe pour un motif en `/*`. */
function couvert(chemin: string, motifs: readonly string[] = BOOTSTRAP): boolean {
  return motifs.some((m) => (m.endsWith("/*") ? chemin.startsWith(m.slice(0, -1)) : chemin === m));
}

const disponible = (commande: string, ...args: string[]): boolean =>
  spawnSync(commande, args, { encoding: "utf-8" }).status === 0;
const AVEC_CADDY = disponible("caddy", "version");
const AVEC_ESPACE =
  AVEC_CADDY &&
  disponible("openssl", "version") &&
  process.platform === "linux" &&
  statSync("/etc/caddy", { throwIfNoEntry: false })?.isDirectory() === true &&
  disponible("unshare", "-rm", "sh", "-c", "mount --bind /etc/caddy /etc/caddy");

describe("@bootstrap du site :80 ↔ routes et scripts servis par main", () => {
  let dossier: string;
  let restaurer: () => void;
  let app: FastifyInstance;
  let fermer: (() => Promise<void>) | undefined;
  const auditAvant = process.env["ELPIS_AUDIT_DIR"];

  beforeAll(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-caddy-"));
    writeFileSync(join(dossier, "config.json"), JSON.stringify({ security: { https: { enabled: true } } }));
    process.env["ELPIS_AUDIT_DIR"] = join(dossier, "audit");
    restaurer = overrideConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
    invalidateConfigCache();
    const t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    const c = await composeCore("main", t.base, journalMuet, dependancesAuth(t.base));
    app = await appTest({ ...c, mode: "main" });
    fermer = async () => {
      await app.close();
      c.events.systemEvents.fermer({ type: "fin" });
      await t.fermer();
    };
  });

  afterAll(async () => {
    await fermer?.();
    restaurer();
    if (auditAvant === undefined) delete process.env["ELPIS_AUDIT_DIR"];
    else process.env["ELPIS_AUDIT_DIR"] = auditAvant;
    forgetAuditConfiguration();
    installerCrochetJournal(null);
    installerDiffusion(null);
    installerRelaisModeles(null);
    rmSync(dossier, { recursive: true, force: true });
  });

  /** Requête relayée par Caddy depuis :80 (Host gardé, schéma http annoncé). */
  const enClair = (url: string) =>
    app.inject({
      method: "GET",
      url,
      remoteAddress: "127.0.0.1",
      headers: { host: HOTE, "x-forwarded-proto": "http", "x-forwarded-for": "192.168.0.50" },
    });

  it("chaque motif couvre des routes GET publiques de main, servies sans session", async () => {
    expect(BOOTSTRAP.length).toBeGreaterThan(0);
    const couvertes = app.elpis.routes.filter((r) => couvert(r.chemin));
    for (const motif of BOOTSTRAP)
      expect(
        couvertes.some((r) => couvert(r.chemin, [motif])),
        motif,
      ).toBe(true);
    expect(couvertes.filter((r) => r.acces !== "public" || !r.methodes.includes("GET"))).toEqual([]);
    const refusees: string[] = [];
    for (const r of couvertes) {
      const rep = await enClair(r.chemin.replace(/:([A-Za-z_]+)/gu, "linux"));
      expect(rep.statusCode, r.chemin).not.toBe(500);
      if ([401, 403].includes(rep.statusCode)) refusees.push(`${r.chemin} ${rep.statusCode}`);
    }
    expect(refusees).toEqual([]);
  });

  it("scripts rendus en amorçage clair : tout téléchargement depuis l'origine http passe par @bootstrap, sans identifiant ni jeton", async () => {
    const vus = new Set<string>();
    for (const entree of ENTREES) {
      const rep = await enClair(entree);
      expect(rep.statusCode, entree).toBe(200);
      const base = entree.endsWith(".ps1") ? "$Base" : "$BASE";
      // Une commande par ligne logique (suites `\` du shell et `` ` `` de PowerShell jointes).
      const commandes = rep.body.replace(/[\\`]\r?\n\s*/gu, " ").split("\n");
      expect(rep.body, entree).toContain(`http://${HOTE}`);
      for (const commande of commandes) {
        for (const m of commande.matchAll(/(\$\{?[A-Za-z_]+\}?|https?:\/\/[^/\s"']+)(\/[^\s"'`)]*)/gu)) {
          const [origine, chemin] = [m[1] ?? "", (m[2] ?? "").replace(/\$\{?\w+\}?/gu, "x")];
          if (origine !== base && origine !== "${BASE}" && origine !== `http://${HOTE}`) continue;
          if (!chemin.startsWith("/api/") && chemin !== "/ca.crt") continue;
          vus.add(chemin);
          expect(chemin === "/ca.crt" || couvert(chemin), `${entree} : ${chemin} hors @bootstrap`).toBe(true);
        }
      }
      const sensibles = commandes.filter(
        (c) => !/^\s*#/u.test(c) && /x-elpis-token|\/api\/login-lite"/u.test(c),
      );
      expect(sensibles, entree).toEqual([]);
    }
    for (const motif of BOOTSTRAP.filter((m) => !ENTREES.includes(m)))
      expect(
        [...vus].some((c) => couvert(c, [motif])),
        `${motif} n'est téléchargé par aucun script`,
      ).toBe(true);
  });
});

describe("gabarits du frontal", () => {
  it("l'API d'administration de Caddy est coupée (admin off) dans les gabarits du frontal et de l'hôte d'outils", () => {
    for (const g of [
      join(CADDY, "Caddyfile.template"),
      join(CADDY, "Caddyfile.acme.template"),
      join(RACINE, "deploy", "toolhost", "Caddyfile.toolhost"),
    ])
      expect(readFileSync(g, "utf-8"), g).toMatch(/^\{\n\tadmin off\n/mu);
  });

  it("443 et 8443 relaient vers les ports de main et d'admin du core", () => {
    const amont = (gabarit: string, site: string) =>
      Number(
        /reverse_proxy 127\.0\.0\.1:(\d+)/u.exec(
          bloc(readFileSync(join(CADDY, gabarit), "utf-8"), site),
        )?.[1],
      );
    expect([amont("Caddyfile.template", ":443"), amont("Caddyfile.template", ":8443")]).toEqual([
      MAIN,
      ADMIN,
    ]);
    expect([
      amont("Caddyfile.acme.template", "__DOMAIN__"),
      amont("Caddyfile.acme.template", "__DOMAIN__:8443"),
    ]).toEqual([MAIN, ADMIN]);
  });
});

type Action = Dict;

/** Gestionnaires d'une route adaptée, aplatis (condition d'une sous-route dans `si`) ; tout gestionnaire ou champ inconnu fait échouer (HSTS, en-têtes…). */
function actions(handle: Dict[]): Action[] {
  const out: Action[] = [];
  for (const h of handle) {
    const cles = Object.keys(h).sort().join(",");
    if (h["handler"] === "subroute") {
      expect(cles).toBe("handler,routes");
      for (const r of h["routes"] as Dict[]) {
        expect(Object.keys(r).filter((k) => k !== "match")).toEqual(["handle"]);
        const si = r["match"] as Dict[] | undefined;
        const sous = actions(r["handle"] as Dict[]);
        out.push(
          ...(si === undefined ? sous : sous.map((a) => ({ si: Object.assign({}, ...si) as Dict, ...a }))),
        );
      }
    } else if (h["handler"] === "encode") {
      expect(cles).toBe("encodings,handler,match,prefer");
      expect(Object.keys(h["encodings"] as Dict).sort()).toEqual([...(h["prefer"] as string[])].sort());
      const m = h["match"] as Dict;
      expect(Object.keys(m).sort()).toEqual(["headers", "status_code"]);
      out.push({
        encodage: h["prefer"],
        types: (m["headers"] as Dict)["Content-Type"],
        statuts: m["status_code"],
      });
    } else if (h["handler"] === "reverse_proxy") {
      expect(["flush_interval,handler,upstreams", "handler,upstreams"]).toContain(cles);
      out.push({
        amont: (h["upstreams"] as Dict[]).map((u) => u["dial"]),
        flush: h["flush_interval"] ?? null,
      });
    } else if (h["handler"] === "vars") {
      expect(cles).toBe("handler,root");
      out.push({ racine: h["root"] });
    } else if (h["handler"] === "file_server") {
      expect(cles).toBe("handler,hide");
      out.push({ fichiers: true });
    } else if (h["handler"] === "static_response") {
      expect(cles).toBe("handler,headers,status_code");
      out.push({ statut: h["status_code"], entetes: h["headers"] });
    } else throw new Error(`gestionnaire inattendu : ${JSON.stringify(h)}`);
  }
  return out;
}

/** `caddy adapt` ramené à ce qui compte : par port, routes (hôtes, chemins, actions), politique TLS, et l'app tls. */
function modele(fichier: string): Dict {
  const r = spawnSync("caddy", ["adapt", "--config", fichier, "--adapter", "caddyfile"], {
    encoding: "utf-8",
  });
  expect(r.status, r.stderr).toBe(0);
  const json = JSON.parse(r.stdout) as { admin?: Dict; apps: { http: { servers: Dict }; tls?: Dict } };
  expect(Object.keys(json).filter((k) => !["admin", "apps"].includes(k))).toEqual([]);
  const sites: Dict = {};
  for (const s of Object.values(json.apps.http.servers) as Dict[]) {
    expect(
      Object.keys(s).filter((k) => !["listen", "routes", "tls_connection_policies"].includes(k)),
    ).toEqual([]);
    const routes = (s["routes"] as Dict[]).map((r) => {
      expect(Object.keys(r).filter((k) => !["match", "handle", "group", "terminal"].includes(k))).toEqual([]);
      const m = (r["match"] as Dict[] | undefined) ?? [];
      expect(m.length).toBeLessThanOrEqual(1);
      const { group, terminal } = r;
      return {
        ...(group === undefined ? {} : { group }),
        ...Object.assign({}, ...m),
        ...(terminal === undefined ? {} : { terminal }),
        actions: actions(r["handle"] as Dict[]),
      } as Dict;
    });
    sites[(s["listen"] as string[]).join(",")] = {
      routes,
      ...(s["tls_connection_policies"] ? { tls: s["tls_connection_policies"] } : {}),
    };
  }
  return { sites, tls: json.apps.tls ?? null };
}

const proxy = (port: number, flush: number | null = -1) => ({ amont: [`127.0.0.1:${port}`], flush });
/** Compression de Caddy : requêtes GET de même origine hors EventSource ; types sans NDJSON ni SSE (flux jamais compressés). */
const SI_COMPRESSIBLE = {
  header: { "Sec-Fetch-Site": ["same-origin"] },
  method: ["GET"],
  not: [{ header: { Accept: ["*text/event-stream*"] } }],
};
const COMPRESSION = {
  encodage: ["zstd", "gzip"],
  types: [
    "application/json*",
    "text/css*",
    "text/html*",
    "text/plain*",
    "text/markdown*",
    "text/csv*",
    "text/javascript*",
    "application/javascript*",
    "image/svg+xml*",
  ],
  statuts: [200],
};

describe.skipIf(!AVEC_CADDY)("gabarits adaptés par caddy, comparés en entier", () => {
  let dossier: string;
  beforeAll(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-caddy-gabarits-"));
  });
  afterAll(() => {
    rmSync(dossier, { recursive: true, force: true });
  });

  it("Caddyfile.template : 443/8443 en TLS (certificat stable de install_caddy.sh), compression bornée ; :80 sert ca.crt, relaie @bootstrap en clair, redirige le reste en 302 ; ni HSTS ni autre en-tête", () => {
    const https = httpsPorts();
    const tls = [{ certificate_selection: { any_tag: ["cert0"] } }];
    const site = (port: number) => ({
      routes: [{ ...SI_COMPRESSIBLE, actions: [COMPRESSION] }, { actions: [proxy(port)] }],
      tls,
    });
    expect(modele(GABARIT)).toEqual({
      sites: {
        [`:${https.main}`]: site(MAIN),
        [`:${https.admin}`]: site(ADMIN),
        [`:${https.preview}`]: { routes: [{ actions: [proxy(PREVIEW)] }], tls },
        ":80": {
          routes: [
            { group: "group4", path: ["/ca.crt"], actions: [{ racine: PKI }, { fichiers: true }] },
            { group: "group4", path: BOOTSTRAP, actions: [proxy(MAIN, null)] },
            {
              group: "group4",
              actions: [
                { statut: 302, entetes: { Location: ["https://{http.request.host}{http.request.uri}"] } },
              ],
            },
          ],
        },
      },
      tls: {
        certificates: {
          load_files: [{ certificate: `${PKI}/fullchain.pem`, key: `${PKI}/server.key`, tags: ["cert0"] }],
        },
      },
    });
  });

  it("les gabarits du frontal et de l'hôte d'outils, adaptés par caddy, coupent l'API d'administration", () => {
    const f = join(dossier, "acme-admin");
    writeFileSync(
      f,
      readFileSync(join(CADDY, "Caddyfile.acme.template"), "utf-8")
        .replace("\t__EMAIL_LINE__\n", "")
        .split("__DOMAIN__")
        .join("elpis.example.org"),
    );
    for (const fichier of [GABARIT, f, join(RACINE, "deploy", "toolhost", "Caddyfile.toolhost")]) {
      const r = spawnSync("caddy", ["adapt", "--config", fichier, "--adapter", "caddyfile"], {
        encoding: "utf-8",
      });
      expect(r.status, r.stderr).toBe(0);
      expect((JSON.parse(r.stdout) as Dict)["admin"], fichier).toEqual({ disabled: true });
    }
  });

  it("Caddyfile.acme.template rempli comme `elpis configure` : mêmes amonts sur le domaine, certificat ACME (courriel ou non)", () => {
    const gabarit = readFileSync(join(CADDY, "Caddyfile.acme.template"), "utf-8");
    const bloc = "\t__EMAIL_LINE__\n";
    expect(gabarit).toContain(bloc);
    const https = httpsPorts();
    const site = (port: number) => ({
      routes: [
        {
          host: ["elpis.example.org"],
          terminal: true,
          actions: [{ si: SI_COMPRESSIBLE, ...COMPRESSION }, proxy(port)],
        },
      ],
    });
    const sites = {
      [`:${https.main}`]: site(MAIN),
      [`:${https.admin}`]: site(ADMIN),
      [`:${https.preview}`]: {
        routes: [{ host: ["elpis.example.org"], terminal: true, actions: [proxy(PREVIEW)] }],
      },
    };
    expect(gabarit).not.toContain(`127.0.0.1:${RAG}`);
    expect(readFileSync(GABARIT, "utf-8")).not.toContain(`127.0.0.1:${RAG}`);
    for (const courriel of ["admin@example.org", ""]) {
      const f = join(dossier, `acme-${courriel ? "courriel" : "sans"}`);
      const corps = gabarit.replace(bloc, courriel ? `\temail ${courriel}\n` : "");
      writeFileSync(f, corps.split("__DOMAIN__").join("elpis.example.org"));
      const emetteurs = courriel
        ? [
            { email: courriel, module: "acme" },
            { email: courriel, module: "zerossl" },
          ]
        : undefined;
      const tls = emetteurs
        ? { automation: { policies: [{ subjects: ["elpis.example.org"], issuers: emetteurs }] } }
        : null;
      expect(modele(f), courriel || "sans courriel").toEqual({ sites, tls });
    }
  });

  it("Caddyfile.toolhost : TLS interne, relais sans tampon ni délai vers le port par défaut de l'hôte d'outils", () => {
    const texte = readFileSync(join(RACINE, "deploy", "toolhost", "Caddyfile.toolhost"), "utf-8");
    expect(texte).toMatch(/transport http \{\s+read_timeout 0\s+write_timeout 0\s+\}/u);
    expect(modele(join(RACINE, "deploy", "toolhost", "Caddyfile.toolhost"))).toEqual({
      sites: {
        ":443": {
          routes: [
            { host: ["toolhost.example.lan"], terminal: true, actions: [proxy(defaultConfig().port)] },
          ],
        },
      },
      tls: {
        automation: { policies: [{ subjects: ["toolhost.example.lan"], issuers: [{ module: "internal" }] }] },
      },
    });
  });
});

/** Lance install_caddy.sh dans un espace de noms (root simulé, /etc/caddy monté sur `etc`), systemctl et hostname simulés. */
function installer(etc: string, outils: string, journal: string, ...args: string[]) {
  return spawnSync(
    "unshare",
    [
      "-rm",
      "sh",
      "-c",
      'mount --bind "$0" /etc/caddy && exec bash "$@"',
      etc,
      join(CADDY, "install_caddy.sh"),
      ...args,
    ],
    {
      encoding: "utf-8",
      env: {
        PATH: `${outils}:${process.env["PATH"] ?? ""}`,
        HOME: etc,
        XDG_DATA_HOME: join(etc, ".data"),
        XDG_CONFIG_HOME: join(etc, ".config"),
        JOURNAL_SYSTEMCTL: journal,
      },
    },
  );
}

function openssl(...args: string[]): string {
  const r = spawnSync("openssl", args, { encoding: "utf-8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
}

/** Durée de validité d'un certificat, en jours. */
function jours(cert: string): number {
  const dates = openssl("x509", "-in", cert, "-noout", "-startdate", "-enddate");
  const [debut, fin] = [/notBefore=(.+)/u, /notAfter=(.+)/u].map((r) => Date.parse(r.exec(dates)?.[1] ?? ""));
  return Math.round(((fin ?? 0) - (debut ?? 0)) / 86_400_000);
}

describe.skipIf(!AVEC_ESPACE)("install_caddy.sh joué dans un espace de noms", () => {
  let dossier: string;
  let etc: string;
  let outils: string;
  let journal: string;
  const lire = (nom: string) => readFileSync(join(etc, "elpis-pki", nom), "utf-8");

  beforeAll(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-install-caddy-"));
    etc = join(dossier, "etc-caddy");
    outils = join(dossier, "outils");
    journal = join(dossier, "systemctl.log");
    mkdirSync(etc);
    mkdirSync(outils);
    writeFileSync(join(outils, "systemctl"), '#!/bin/sh\necho "$*" >> "$JOURNAL_SYSTEMCTL"\n', {
      mode: 0o755,
    });
    writeFileSync(
      join(outils, "hostname"),
      '#!/bin/sh\n[ "$1" = "-I" ] && echo "192.168.0.10 10.0.0.5 fe80::1 " || echo "poste-elpis"\n',
      { mode: 0o755 },
    );
  });
  afterAll(() => {
    rmSync(dossier, { recursive: true, force: true });
  });

  it("CA EC P-256 de 10 ans, feuille signée (SAN détectés, serverAuth), chaîne, droits, Caddyfile = gabarit validé par caddy, Caddy redémarré (admin off : jamais de reload) ; relance : rien de réémis ; SAN ajouté : feuille seule réémise", () => {
    let r = installer(etc, outils, journal);
    expect([r.status, r.stderr.includes("Error")], r.stdout + r.stderr).toEqual([0, false]);
    expect(readdirSync(join(etc, "elpis-pki")).sort()).toEqual([
      "ca.crt",
      "ca.key",
      "ca.srl",
      "fullchain.pem",
      "server.crt",
      "server.key",
    ]);
    const ca = join(etc, "elpis-pki", "ca.crt");
    const feuille = join(etc, "elpis-pki", "server.crt");
    const texteCa = openssl("x509", "-in", ca, "-noout", "-text");
    expect(texteCa).toMatch(/Subject: CN ?= ?Elpis Local CA, O ?= ?Elpis/u);
    expect(texteCa).toMatch(/NIST CURVE: P-256/u);
    expect(texteCa).toMatch(/Basic Constraints: critical\s+CA:TRUE/u);
    expect(texteCa).toMatch(/Key Usage: critical\s+Certificate Sign, CRL Sign/u);
    expect(jours(ca)).toBe(3650);
    const texteFeuille = openssl("x509", "-in", feuille, "-noout", "-text");
    expect(texteFeuille).toMatch(/Issuer: CN ?= ?Elpis Local CA, O ?= ?Elpis/u);
    expect(texteFeuille).toMatch(/Subject: CN ?= ?Elpis\n/u);
    expect(texteFeuille).toMatch(/NIST CURVE: P-256/u);
    expect(texteFeuille).toMatch(
      /Subject Alternative Name: \s+IP Address:127\.0\.0\.1, DNS:localhost, IP Address:192\.168\.0\.10, IP Address:10\.0\.0\.5, DNS:poste-elpis\n/u,
    );
    expect(texteFeuille).toMatch(/Basic Constraints: \s+CA:FALSE/u);
    expect(texteFeuille).toMatch(/Extended Key Usage: \s+TLS Web Server Authentication/u);
    expect(jours(feuille)).toBe(3650);
    expect(openssl("verify", "-CAfile", ca, feuille).trim()).toBe(`${feuille}: OK`);
    expect(lire("fullchain.pem")).toBe(lire("server.crt") + lire("ca.crt"));
    const mode = (nom: string) => (statSync(join(etc, "elpis-pki", nom)).mode & 0o777).toString(8);
    expect(["server.key", "ca.key", "ca.crt", "server.crt", "fullchain.pem"].map(mode)).toEqual([
      "640",
      "600",
      "644",
      "644",
      "644",
    ]);
    expect((statSync(join(etc, "elpis-pki")).mode & 0o777).toString(8)).toBe("755");
    expect(readFileSync(join(etc, "Caddyfile"), "utf-8")).toBe(readFileSync(GABARIT, "utf-8"));
    expect(readFileSync(journal, "utf-8")).toBe("enable caddy\nrestart caddy\n");
    expect(r.stdout).toContain(`https://${HOTE}/`);

    const avant = { ca: lire("ca.crt"), cle: lire("ca.key"), feuille: lire("server.crt") };
    r = installer(etc, outils, journal);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("Existing server certificate kept");
    expect({ ca: lire("ca.crt"), cle: lire("ca.key"), feuille: lire("server.crt") }).toEqual(avant);
    expect(readdirSync(etc).filter((n) => n.startsWith("Caddyfile.bak."))).toHaveLength(1);

    r = installer(etc, outils, journal, "10.1.2.3", "elpis.lan");
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect([lire("ca.crt"), lire("ca.key")]).toEqual([avant.ca, avant.cle]);
    expect(lire("server.crt")).not.toBe(avant.feuille);
    expect(openssl("x509", "-in", feuille, "-noout", "-ext", "subjectAltName")).toContain(
      "IP Address:10.1.2.3, DNS:elpis.lan",
    );
    expect(openssl("verify", "-CAfile", ca, feuille).trim()).toBe(`${feuille}: OK`);
  });
});
