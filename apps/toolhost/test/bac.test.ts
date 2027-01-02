// SPDX-License-Identifier: MIT
/** apps/toolhost/test/bac.test.ts — routes du cycle de vie du bac sur l'hôte TS (faux docker, faux agent) : /api/sandbox/me (imposition de l'enveloppe), redémarrage, destruction, instantanés en NDJSON. */
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import path from "node:path";

import {
  RESTART_SANDBOX,
  definirFabriqueAgent,
  erreurAgent,
  sandboxSettings,
  resetImageLoadState,
  resetUserSandboxCache,
  setProfileSource,
} from "@elpis/sandbox";
import type {
  AgentBac,
  ArchiveAgent,
  ArchiveCounts,
  ArchiveFrame,
  DonneesEnvoi,
  ExtractReport,
} from "@elpis/sandbox";
import { creerFauxDocker, proxyWithoutContainer } from "@elpis/sandbox/test";
import type { FauxDocker } from "@elpis/sandbox/test";
import type { Dict } from "@elpis/common";
import { overrideConfig } from "@elpis/config";
import { creerIdentite, IDENTITY_HEADER, forgetAuditConfiguration, sign } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { nomDossierInstantanes } from "../src/sandbox/instantanes";
import { oublierCachesMe } from "../src/sandbox/routes-me";
import { fermerBaseHote, ouvrirBaseHote } from "../src/base-hote";
import { dossierTemporaire, hoteTest, journalMuet, SVC } from "./aides";
import type { HoteTest } from "./aides";

const PROFILS = [
  { id: "isolated", name: "Isolé", mode: "none", ips: [] },
  { id: "web", name: "Web", mode: "bridge" },
  { id: "lan", name: "LAN", mode: "allowlist_ip", ips: ["10.0.0.0/24"] },
];

let tmp = "";
let nettoyer: () => void = () => undefined;
let restaurer: () => void = () => undefined;
let h: HoteTest;
let docker: FauxDocker;
let agentAppels: string[] = [];
let extraction: (path: string, d: DonneesEnvoi) => Promise<ExtractReport> = async () => ({
  files: 0,
  bytes: 0,
  conflicts: 0,
  conflict_paths: [],
});

/** Enveloppe de main : imposition transmise (`""` : aucune), `forced: null` = non transmise. */
function entetesId(champs: { forced?: string | null; profil?: string; uid?: number; nom?: string } = {}) {
  const identite = creerIdentite({
    user_id: champs.uid ?? 7,
    username: champs.nom ?? "hugo",
    network_profile_id: champs.profil ?? "isolated",
    ...(champs.forced === null ? {} : { forced_network_profile_id: champs.forced ?? "" }),
  });
  return { authorization: `Bearer ${SVC}`, [IDENTITY_HEADER]: sign(identite, SVC) };
}

function archiveFactice(): ArchiveAgent {
  const morceaux: (Buffer | ArchiveFrame)[] = [
    { progress: true, files: 1, bytes: 5, current: "a.txt" },
    Buffer.from("tgz-"),
    { progress: true, files: 2, bytes: 10, current: "b/é.txt" },
    Buffer.from("octets"),
  ];
  const a: ArchiveAgent & { fin: ArchiveCounts | null } = {
    debut: { files: 2, bytes: 10 },
    fin: null,
    async fermer() {
      agentAppels.push("fermer");
    },
    async *[Symbol.asyncIterator]() {
      for (const m of morceaux) yield m;
      a.fin = { files: 2, bytes: 10 };
    },
  };
  return a;
}

beforeEach(async () => {
  [tmp, nettoyer] = dossierTemporaire("elpis-th-bac-");
  docker = creerFauxDocker(path.join(tmp, "docker"));
  vi.stubEnv("PATH", `${docker.bin}${path.delimiter}${process.env["PATH"] ?? ""}`);
  vi.stubEnv("FAUX_DOCKER", docker.etat);
  vi.stubEnv("SANDBOX_READINESS_CACHE", "0");
  vi.stubEnv("ELPIS_AUDIT_DIR", path.join(tmp, "audit"));
  forgetAuditConfiguration();
  writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ executors: { network_profiles: PROFILS } }));
  restaurer = overrideConfig({
    SANDBOX_DIR: path.join(tmp, "sb"),
    CONFIG_JSON_PATH: path.join(tmp, "config.json"),
  });
  sandboxSettings.creationWaitMs = 0;
  agentAppels = [];
  extraction = async () => ({ files: 2, bytes: 10, conflicts: 1, conflict_paths: ["x".repeat(600)] });
  h = await hoteTest();
  definirFabriqueAgent((): AgentBac => ({
    hello: async () => ({}),
    archive: async (paths, o) => {
      agentAppels.push(`archive ${JSON.stringify([...paths])} ${o.format} ${o.maxFiles}`);
      return archiveFactice();
    },
    extract: async (p, d, o) => {
      let decrit: unknown = d;
      if (typeof d === "object" && "flux" in d) {
        const morceaux: Uint8Array[] = [];
        for await (const m of d.flux) morceaux.push(m);
        decrit = { taille: d.taille, octets: Buffer.concat(morceaux).toString() };
      }
      agentAppels.push(`extract ${p} ${JSON.stringify(decrit)} ${o.maxMembers}`);
      o.onSent?.(5);
      return extraction(p, d);
    },
  }));
});

afterEach(async () => {
  await h.fermer();
  definirFabriqueAgent(null);
  sandboxSettings.creationWaitMs = 800;
  resetUserSandboxCache();
  resetImageLoadState();
  oublierCachesMe();
  forgetAuditConfiguration();
  restaurer();
  vi.unstubAllEnvs();
  nettoyer();
});

async function requete(
  methode: "GET" | "POST" | "DELETE",
  url: string,
  corps?: unknown,
  ident = entetesId(),
) {
  return h.app.inject({
    method: methode,
    url,
    headers: { ...ident, ...(corps !== undefined ? { "content-type": "application/json" } : {}) },
    ...(corps !== undefined ? { payload: typeof corps === "string" ? corps : JSON.stringify(corps) } : {}),
  });
}

describe("/api/sandbox/me", () => {
  it("GET : profils, image chargée à la volée puis conteneur créé", async () => {
    const r1 = await requete("GET", "/api/sandbox/me");
    expect(r1.statusCode).toBe(200);
    expect(r1.headers["content-type"]).toBe("application/json; charset=utf-8");
    const c1 = r1.json();
    expect(c1).toMatchObject({
      user_mode: "docker",
      effective_mode: "docker",
      force_admin: false,
      image: "elpis/sandbox:1.8.1",
      limits: { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 },
      idle_kill_hours: 24,
      image_status: { status: "not_checked", image: null, archive_path: null, progress_msg: "" },
      network_profile_id: "isolated",
      network_profile_locked: false,
      daemon_ok: true,
      daemon_info: "27.3.1",
    });
    expect(c1.network_profiles.map((p: { id: string }) => p.id)).toEqual(["isolated", "web", "lan"]);
    expect(c1.container).toEqual({
      exists: true,
      running: true,
      container_id: "0123456789ab",
      container_name: "elpis-sb-hugo",
      image: "elpis/sandbox:1.8.1",
      started_at: "2026-10-10T00:00:00Z",
    });
    const run = readFileSync(path.join(docker.etat, "elpis-sb-hugo.run"), "utf-8").split("\n");
    expect(run).toContain("elpis.user_id=7");
    expect(run).toContain(`${path.join(tmp, "sb", "hugo", "work")}:/work:rw`);
    expect(existsSync(path.join(tmp, "sb", "hugo", ".work-migrated"))).toBe(true);
  });

  it("GET : imposition portée par l'enveloppe (verrouillée), imposition d'un profil supprimé toujours verrouillée, démon injoignable", async () => {
    docker.poser("demon-ko");
    const r = (
      await requete("GET", "/api/sandbox/me", undefined, entetesId({ forced: "lan", profil: "lan" }))
    ).json();
    expect([r.network_profile_id, r.network_profile_locked, r.daemon_ok, r.container]).toEqual([
      "lan",
      true,
      false,
      { error: "daemon unreachable" },
    ]);
    expect(r.daemon_info).toBe("Cannot connect to the Docker daemon");
    const r2 = (
      await requete("GET", "/api/sandbox/me", undefined, entetesId({ forced: "disparu", profil: "disparu" }))
    ).json();
    expect([r2.network_profile_id, r2.network_profile_locked]).toEqual(["isolated", true]);
  });

  it("POST: the envelope's imposition rules (403), an unknown profile (400), a mode of another type (422), an unreadable body (400)", async () => {
    const imp = entetesId({ forced: "isolated" });
    const r403 = await requete("POST", "/api/sandbox/me", { mode: "docker", network_profile_id: "web" }, imp);
    expect([r403.statusCode, r403.json()]).toEqual([
      403,
      {
        detail: 'Your network profile is set by the administrator ("isolated") and cannot be changed here.',
      },
    ]);
    // The imposed profile was deleted: the account stays without network until the administrator gives it another one.
    const gone = entetesId({ forced: "disparu" });
    expect((await requete("POST", "/api/sandbox/me", { network_profile_id: "web" }, gone)).statusCode).toBe(
      403,
    );
    // Started from the terminal or the settings, without a profile in the request: closed, not refused.
    const start = await requete(
      "POST",
      "/api/sandbox/me",
      { mode: "docker" },
      entetesId({ profil: "disparu" }),
    );
    expect([start.statusCode, start.json()]).toMatchObject([
      200,
      { ok: true, network_profile_id: "disparu", bootstrap: { container: { running: true } } },
    ]);
    const r400 = await requete("POST", "/api/sandbox/me", { network_profile_id: "zzz" });
    expect([r400.statusCode, r400.json()]).toEqual([
      400,
      { detail: 'Network profile "zzz" not found. Available: ["isolated","web","lan"]' },
    ]);
    const rMode = await requete("POST", "/api/sandbox/me", { mode: { a: [1, true] } });
    expect([rMode.statusCode, rMode.json()]).toEqual([
      422,
      {
        detail: [
          { type: "invalid_type", loc: ["body", "mode"], msg: "invalid type (text expected)", input: null },
        ],
      },
    ]);
    const rText = await requete("POST", "/api/sandbox/me", { mode: "folder2" });
    expect(rText.json()).toEqual({ detail: "mode must be 'docker' (received \"folder2\")" });
    const unreadable = await requete("POST", "/api/sandbox/me", "{pas du json");
    expect([unreadable.statusCode, unreadable.json()]).toEqual([400, { detail: "Invalid JSON body." }]);
    expect((await requete("POST", "/api/sandbox/me", [1])).statusCode).toBe(422);
  });

  it("POST : imposition non transmise → changement refusé (503), même profil accepté ; profil montré : celui de l'enveloppe", async () => {
    const sans = entetesId({ forced: null });
    const r503 = await requete("POST", "/api/sandbox/me", { network_profile_id: "web" }, sans);
    expect([r503.statusCode, r503.json()]).toEqual([
      503,
      { detail: "Forced network profile not transmitted by the application: try again in a moment." },
    ]);
    expect(
      (await requete("POST", "/api/sandbox/me", { network_profile_id: "isolated" }, sans)).statusCode,
    ).toBe(200);
    expect((await requete("POST", "/api/sandbox/me", { network_profile_id: "web" })).statusCode).toBe(200);
    const choisi = (await requete("GET", "/api/sandbox/me", undefined, entetesId({ profil: "web" }))).json();
    expect([choisi.network_profile_id, choisi.network_profile_locked]).toEqual(["web", false]);
    const impose = (
      await requete("GET", "/api/sandbox/me", undefined, entetesId({ forced: "lan", profil: "lan" }))
    ).json();
    expect([impose.network_profile_id, impose.network_profile_locked]).toEqual(["lan", true]);
  });

  it("POST : profil changé → conteneur gardé et sans réseau propre, audit écrit", async () => {
    await requete("GET", "/api/sandbox/me");
    const r = await requete("POST", "/api/sandbox/me", { mode: "folder", network_profile_id: "web" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      ok: true,
      mode: "docker",
      network_profile_id: "web",
      bootstrap: {
        image_status: {
          status: "loaded",
          image: "elpis/sandbox:1.8.1",
          archive_path: null,
          progress_msg: "Image already present",
        },
        container: { running: true, container_name: "elpis-sb-hugo", profile_id: "web" },
      },
    });
    expect(docker.appels().filter((a) => a.startsWith("rm "))).toEqual([]);
    const run = readFileSync(path.join(docker.etat, "elpis-sb-hugo.run"), "utf-8").split("\n");
    expect(run[run.indexOf("--network") + 1]).toBe("none");
    const audit = readdirSync(path.join(tmp, "audit")).map((f) =>
      readFileSync(path.join(tmp, "audit", f), "utf-8"),
    );
    const lignes = audit
      .join("")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lignes).toContainEqual(
      expect.objectContaining({
        action: "user.sandbox.mode",
        details: { mode: "docker", network_profile_id: "web" },
      }),
    );
  });

  it("POST : échec de démarrage → erreur sobre, sans les journaux du conteneur, nettoyage des conteneurs arrêtés", async () => {
    docker.poser("run-ko");
    const r = await requete("POST", "/api/sandbox/me", { network_profile_id: "isolated" });
    expect(r.json().bootstrap.container).toEqual({
      error: "The sandbox cannot start. Ask your administrator.",
    });
    expect(docker.appels().filter((a) => a.startsWith("ps -a"))).toEqual([
      "ps -a --filter label=elpis.user_id=7 --filter status=exited --filter status=dead --filter status=created --format {{.ID}}",
    ]);
  });

  it("restart et DELETE : 400 sans conteneur, 503 sans image, puis recréé et détruit", async () => {
    const r400 = await requete("POST", "/api/sandbox/me/restart");
    expect([r400.statusCode, r400.json().detail]).toEqual([
      400,
      "No container to restart. Start it first in your settings.",
    ]);
    await requete("GET", "/api/sandbox/me");
    const ok = await requete("POST", "/api/sandbox/me/restart");
    expect(ok.json()).toEqual({
      ok: true,
      container: { running: true, container_name: "elpis-sb-hugo", container_id: "0123456789ab" },
    });
    const sup = await requete("DELETE", "/api/sandbox/me");
    expect([sup.statusCode, sup.json()]).toEqual([200, { ok: true }]);
    expect(existsSync(path.join(docker.etat, "elpis-sb-hugo.run"))).toBe(false);
  });
});

describe("/api/internal/sandbox/network (profil réseau changé)", () => {
  /** Profile the core gives for the account. */
  let given = "isolated";
  beforeEach(() => setProfileSource(async () => given));
  afterEach(() => setProfileSource(async () => null));
  const appliquer = (profil: string) => {
    given = profil;
    return requete("POST", "/api/internal/sandbox/network");
  };
  const relay = (): string => path.join(tmp, "sb", ".elpis-net", "7", "egress.sock");
  /** Étapes de mise en réseau jouées depuis le début, et relais du compte ouvert. */
  const reseau = (): [string[], boolean] => [
    [
      ...docker
        .appels()
        .join("\n")
        .matchAll(/egress\.py (\w+)/gu),
    ].map((m) => m[1] ?? ""),
    existsSync(relay()),
  ];

  it("bac en marche : mis en réseau une seule fois, conteneur gardé ; bac absent : rien n'est créé ; sans enveloppe : 401", async () => {
    const lancement = path.join(docker.etat, "elpis-sb-hugo.run");
    onTestFinished(await proxyWithoutContainer());
    expect((await appliquer("isolated")).json()).toEqual({ ok: true });
    expect([existsSync(lancement), ...reseau()]).toEqual([false, [], false]);
    await requete("GET", "/api/sandbox/me");
    const options = readFileSync(lancement, "utf-8");
    expect(reseau()).toEqual([[], false]);
    await appliquer("web");
    // The forwarder of the container, which this docker does not run, holds a connection to the relay.
    const forwarder = connect(relay(), () => forwarder.write("S\n"));
    await once(forwarder, "data");
    await appliquer("web");
    expect(reseau()).toEqual([["route", "serve"], true]);
    expect((await appliquer("isolated")).json()).toEqual({ ok: true });
    expect(reseau()).toEqual([["route", "serve"], true]);
    expect(readFileSync(lancement, "utf-8")).toBe(options);
    const sans = await h.app.inject({
      method: "POST",
      url: "/api/internal/sandbox/network",
      headers: { authorization: `Bearer ${SVC}` },
    });
    expect(sans.statusCode).toBe(401);
  });
});

describe("/api/internal/sandbox/set-aside (compte supprimé, bac gardé)", () => {
  const FAUX = entetesId({ nom: "pbacfaux" });

  it("conteneur retiré, P renommé hors de portée des noms de comptes, contenu intact ; sans enveloppe : refusé", async () => {
    await requete("GET", "/api/sandbox/me", undefined, FAUX);
    const dossier = path.join(tmp, "sb", "pbacfaux");
    writeFileSync(path.join(dossier, "work", "f"), "x");
    mkdirSync(path.join(tmp, "sb", "_snapshots", "pbacfaux", "s1"), { recursive: true });
    writeFileSync(path.join(tmp, "sb", "_snapshots", "pbacfaux", "s1", "g"), "y");
    const sans = await h.app.inject({ method: "POST", url: "/api/internal/sandbox/set-aside" });
    expect(sans.statusCode).toBe(401);
    const r = await requete("POST", "/api/internal/sandbox/set-aside", undefined, FAUX);
    expect([r.statusCode, r.json()]).toEqual([200, { ok: true, renamed: true }]);
    expect(existsSync(dossier)).toBe(false);
    expect(existsSync(path.join(docker.etat, "elpis-sb-pbacfaux.run"))).toBe(false);
    const gardes = readdirSync(path.join(tmp, "sb")).filter((n) => /^\.supprime-\d+-\d+$/u.test(n));
    expect(gardes).toHaveLength(1);
    expect(readFileSync(path.join(tmp, "sb", gardes[0] as string, "work", "f"), "utf-8")).toBe("x");
    expect(readdirSync(path.join(tmp, "sb", "_snapshots"))).toEqual([gardes[0]]);
    expect(readFileSync(path.join(tmp, "sb", "_snapshots", gardes[0] as string, "s1", "g"), "utf-8")).toBe(
      "y",
    );
    const absent = await requete("POST", "/api/internal/sandbox/set-aside", undefined, FAUX);
    expect([absent.statusCode, absent.json()]).toEqual([200, { ok: true, renamed: false }]);
  });
});

describe("/api/internal/sandbox/restore et /discard (bac mis de côté sous l'horodatage de la console)", () => {
  const FAUX = entetesId({ nom: "pbacfaux" });
  const garnir = async (): Promise<string> => {
    await requete("GET", "/api/sandbox/me", undefined, FAUX);
    const dossier = path.join(tmp, "sb", "pbacfaux");
    writeFileSync(path.join(dossier, "work", "f"), "x");
    mkdirSync(path.join(tmp, "sb", "_snapshots", "pbacfaux", "s1"), { recursive: true });
    return dossier;
  };

  it("set-aside avec un horodatage : les dossiers prennent ce nom ; restore les remet sous le nom du compte, contenu intact ; un horodatage inconnu ne touche à rien", async () => {
    const dossier = await garnir();
    const mis = await requete("POST", "/api/internal/sandbox/set-aside", { stamp: 1234 }, FAUX);
    expect(mis.json()).toEqual({ ok: true, renamed: true });
    expect(existsSync(path.join(tmp, "sb", `.supprime-7-1234`))).toBe(true);
    const autre = await requete("POST", "/api/internal/sandbox/restore", { stamp: 999 }, FAUX);
    expect(autre.statusCode).toBe(200);
    expect(existsSync(dossier)).toBe(false);
    const r = await requete("POST", "/api/internal/sandbox/restore", { stamp: 1234 }, FAUX);
    expect([r.statusCode, r.json()]).toEqual([200, { ok: true }]);
    expect(readFileSync(path.join(dossier, "work", "f"), "utf-8")).toBe("x");
    expect(existsSync(path.join(tmp, "sb", "_snapshots", "pbacfaux", "s1"))).toBe(true);
  });

  it("discard: the set-aside folder and snapshots removed, nothing else; no stamp: 400, a stamp of another type: 422; no envelope: 401", async () => {
    const dossier = await garnir();
    await requete("POST", "/api/internal/sandbox/set-aside", { stamp: 1234 }, FAUX);
    expect((await requete("POST", "/api/internal/sandbox/discard", undefined, FAUX)).statusCode).toBe(400);
    expect((await requete("POST", "/api/internal/sandbox/discard", { stamp: "1" }, FAUX)).statusCode).toBe(
      422,
    );
    expect((await h.app.inject({ method: "POST", url: "/api/internal/sandbox/discard" })).statusCode).toBe(
      401,
    );
    const r = await requete("POST", "/api/internal/sandbox/discard", { stamp: 1234 }, FAUX);
    expect([r.statusCode, r.json()]).toEqual([200, { ok: true, deleted: true }]);
    expect(readdirSync(path.join(tmp, "sb")).filter((n) => n.startsWith(".supprime-"))).toEqual([]);
    expect(readdirSync(path.join(tmp, "sb", "_snapshots"))).toEqual([]);
    expect(existsSync(dossier)).toBe(false);
  });

  it.skipIf(process.getuid?.() === 0)(
    "discard refusé par le système : 502 générique, sans chemin de l'hôte, cause au journal",
    async () => {
      await garnir();
      await requete("POST", "/api/internal/sandbox/set-aside", { stamp: 4321 }, FAUX);
      const sb = path.join(tmp, "sb");
      chmodSync(sb, 0o500);
      try {
        const r = await requete("POST", "/api/internal/sandbox/discard", { stamp: 4321 }, FAUX);
        expect(r.statusCode).toBe(502);
        expect(r.body).not.toContain(tmp);
        expect(r.body).toContain("Ask your administrator");
      } finally {
        chmodSync(sb, 0o700);
      }
    },
  );

  it("nom de compte commençant par _ : jamais mis de côté, instantanés des autres comptes intacts", async () => {
    mkdirSync(path.join(tmp, "sb", "_snapshots", "autre"), { recursive: true });
    const r = await requete(
      "POST",
      "/api/internal/sandbox/set-aside",
      { stamp: 5 },
      entetesId({ nom: "_snapshots" }),
    );
    expect(r.statusCode).toBe(502);
    expect(existsSync(path.join(tmp, "sb", "_snapshots", "autre"))).toBe(true);
  });
});

describe("/api/internal/sandbox/purge-work (/work d'un bac mis de côté vidé par le root du conteneur)", () => {
  const FAUX = entetesId({ nom: "pbacfaux" });

  it("/work refusé à l'hôte du dossier mis de côté sous l'horodatage vidé par le root du conteneur, conteneur retiré, dossier gardé ; sans horodatage : 400 ; sans enveloppe : refusé", async () => {
    await requete("GET", "/api/sandbox/me", undefined, FAUX);
    await requete("POST", "/api/internal/sandbox/set-aside", { stamp: 1234 }, FAUX);
    const dossier = path.join(tmp, "sb", ".supprime-7-1234");
    const refuse = path.join(dossier, "work", "d");
    mkdirSync(refuse, { recursive: true });
    writeFileSync(path.join(refuse, "f"), "x");
    chmodSync(refuse, 0o500);
    expect((await requete("POST", "/api/internal/sandbox/purge-work", undefined, FAUX)).statusCode).toBe(400);
    const avant = docker.appels().length;
    const r = await requete("POST", "/api/internal/sandbox/purge-work", { stamp: 1234 }, FAUX);
    expect([r.statusCode, r.json()]).toEqual([200, { ok: true }]);
    expect(existsSync(path.join(refuse, "f"))).toBe(false);
    expect(existsSync(dossier)).toBe(true);
    expect(existsSync(path.join(docker.etat, "elpis-sb-pbacfaux.run"))).toBe(false);
    expect(
      docker
        .appels()
        .slice(avant)
        .some((a) => a.includes("find /work -xdev -mindepth 1 -delete")),
    ).toBe(true);
    const audit = readdirSync(path.join(tmp, "audit"))
      .map((f) => readFileSync(path.join(tmp, "audit", f), "utf-8"))
      .join("");
    expect(audit).toContain('"action":"admin.sandbox.purge_work"');
    const sans = await h.app.inject({ method: "POST", url: "/api/internal/sandbox/purge-work" });
    expect(sans.statusCode).toBe(401);
  });

  it("sans binaire docker : rien à faire, ok", async () => {
    vi.stubEnv("PATH", path.join(tmp, "vide"));
    const r = await requete("POST", "/api/internal/sandbox/purge-work", { stamp: 1234 }, FAUX);
    expect([r.statusCode, r.json()]).toEqual([200, { ok: true }]);
  });

  it("conteneur impossible à démarrer : 502 avec la raison", async () => {
    await requete("GET", "/api/sandbox/me", undefined, FAUX);
    await requete("POST", "/api/internal/sandbox/set-aside", { stamp: 1234 }, FAUX);
    docker.poser("run-ko");
    const r = await requete("POST", "/api/internal/sandbox/purge-work", { stamp: 1234 }, FAUX);
    expect(r.statusCode).toBe(502);
    expect(String(r.json().detail)).toContain("The sandbox cannot start.");
  });
});

describe("/api/internal/account/purge (identifiants de sites d'un compte supprimé)", () => {
  const FAUX = entetesId({ nom: "pbacfaux" });

  it("base de l'hôte : identifiants du nom de l'enveloppe retirés, ceux d'un autre compte gardés ; 401 sans enveloppe, 503 sans base", async () => {
    expect((await requete("POST", "/api/internal/account/purge", undefined, FAUX)).statusCode).toBe(503);
    const avant = overrideConfig({ DB_BACKEND: "sqlite", DB_PATH: path.join(tmp, "toolhost.db") });
    try {
      const base = await ouvrirBaseHote(() => journalMuet);
      if (base === null) throw new Error("base de l'hôte non ouverte");
      for (const owner of ["pbacfaux", "pbacfaux", "bob"])
        await base.run(
          "INSERT INTO ax_credentials (owner, site, username, password, last_ok, use_count) VALUES (?, ?, 'u', 'p', 0, 1)",
          [owner, `https://${owner}-${Math.random()}.test`],
        );
      expect((await h.app.inject({ method: "POST", url: "/api/internal/account/purge" })).statusCode).toBe(
        401,
      );
      const r = await requete("POST", "/api/internal/account/purge", undefined, FAUX);
      expect([r.statusCode, r.json()]).toEqual([200, { ok: true, credentials: 2 }]);
      expect(await base.all("SELECT owner FROM ax_credentials")).toEqual([{ owner: "bob" }]);
    } finally {
      await fermerBaseHote();
      avant();
    }
  });
});

function lignes(corps: string): Dict[] {
  return corps
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as Dict);
}

describe("/api/sandbox/snapshots", () => {
  it("création en NDJSON (archive par l'agent), liste, restauration, suppression", async () => {
    const c = await requete("POST", "/api/sandbox/snapshots/create", { name: "  Avant refacto  " });
    expect(c.headers["content-type"]).toBe("application/x-ndjson; charset=utf-8");
    expect([
      c.headers["x-accel-buffering"],
      c.headers["cache-control"],
      c.headers["content-encoding"],
    ]).toEqual(["no", "no-cache", "identity"]);
    const ev = lignes(c.body);
    expect(ev.map((e) => e["event"])).toEqual(["preparing", "start", "progress", "progress", "done"]);
    expect(ev[2]).toEqual({
      event: "progress",
      phase: "snapshot",
      files_done: 1,
      total_files: 2,
      bytes_done: 5,
      total_bytes: 10,
      pct: 50.0,
      current_file: "a.txt",
    });
    expect(c.body).toContain('"pct":50,');
    const meta = ev[4]?.["snapshot"] as Dict;
    expect(meta).toMatchObject({ name: "Avant refacto", file_count: 2, src_bytes: 10, archive_bytes: 10 });
    const dossier = path.join(tmp, "sb", "_snapshots", "hugo");
    expect(readFileSync(path.join(dossier, `${String(meta["id"])}.tar.gz`), "utf-8")).toBe("tgz-octets");
    expect(readdirSync(dossier).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    expect(agentAppels).toEqual(['archive [""] tgz 500000', "fermer"]);

    const l = await requete("GET", "/api/sandbox/snapshots");
    expect([l.headers["cache-control"], l.json().max, l.json().last_restore_incomplete]).toEqual([
      "no-cache",
      10,
      null,
    ]);
    expect(l.json().items.map((m: Dict) => m["id"])).toEqual([meta["id"]]);

    const r = await requete("POST", `/api/sandbox/snapshots/${String(meta["id"])}/restore`);
    const er = lignes(r.body);
    expect(er[0]).toEqual({ event: "preparing", phase: "restore" });
    expect(er[1]).toEqual({ event: "start", phase: "restore", total_files: 2, total_bytes: 10 });
    expect(er.at(-1)).toEqual({
      event: "done",
      phase: "restore",
      files_restored: 2,
      bytes_restored: 10,
      conflicts: 1,
      conflict_paths: ["x".repeat(512)],
    });
    expect(agentAppels.at(-1)).toContain(`extract  {"taille":10,"octets":"tgz-octets"} 500000`);
    expect(existsSync(path.join(dossier, ".elpis_restore_incomplete"))).toBe(false);

    const d = await requete("DELETE", `/api/sandbox/snapshots/${String(meta["id"])}`);
    expect(d.json()).toEqual({ ok: true, id: meta["id"] });
    expect((await requete("DELETE", `/api/sandbox/snapshots/${String(meta["id"])}`)).statusCode).toBe(404);
  });

  it("liens dans le dossier du compte (métadonnées, archive, marqueur) : jamais suivis, leurs cibles intactes", async () => {
    const racine = path.join(tmp, "sb", "_snapshots");
    const id = "b".repeat(32);
    mkdirSync(path.join(racine, "autre"), { recursive: true });
    writeFileSync(path.join(racine, "autre", `${id}.json`), JSON.stringify({ id, name: "autre", ts: 1 }));
    writeFileSync(path.join(racine, "autre", `${id}.tar.gz`), "archive d'un autre");
    const dehors = path.join(tmp, "dehors");
    writeFileSync(dehors, '{"secret": "hors du dossier"}');
    const dossier = path.join(racine, "hugo");
    mkdirSync(dossier, { recursive: true });
    symlinkSync(`../autre/${id}.json`, path.join(dossier, `${id}.json`));
    symlinkSync(`../autre/${id}.tar.gz`, path.join(dossier, `${id}.tar.gz`));
    symlinkSync(dehors, path.join(dossier, ".elpis_restore_incomplete"));
    const l = await requete("GET", "/api/sandbox/snapshots");
    expect([l.json().items, l.json().last_restore_incomplete]).toEqual([[], {}]);
    const r = lignes((await requete("POST", `/api/sandbox/snapshots/${id}/restore`)).body);
    expect(r.at(-1)).toEqual({ event: "error", message: "Snapshot not found" });
    expect(agentAppels.filter((a) => a.startsWith("extract"))).toEqual([]);
    const c = lignes((await requete("POST", "/api/sandbox/snapshots/create")).body);
    const neuf = String((c.at(-1)?.["snapshot"] as Dict)["id"]);
    await requete("POST", `/api/sandbox/snapshots/${neuf}/restore`);
    expect(existsSync(path.join(dossier, ".elpis_restore_incomplete"))).toBe(false);
    expect([
      readFileSync(dehors, "utf-8"),
      readFileSync(path.join(racine, "autre", `${id}.tar.gz`), "utf-8"),
    ]).toEqual(['{"secret": "hors du dossier"}', "archive d'un autre"]);
  });

  it("dossier du compte sous _snapshots en lien (vers celui d'un autre compte) : refusé (403), jamais suivi", async () => {
    const racine = path.join(tmp, "sb", "_snapshots");
    mkdirSync(path.join(racine, "autre"), { recursive: true });
    writeFileSync(path.join(racine, "autre", "a.json"), "{}");
    rmSync(path.join(racine, "hugo"), { recursive: true, force: true });
    symlinkSync("autre", path.join(racine, "hugo"));
    try {
      const l = await requete("GET", "/api/sandbox/snapshots");
      expect([l.statusCode, l.json()]).toEqual([
        403,
        { detail: "Snapshots unavailable. Ask your administrator." },
      ]);
      expect(readdirSync(path.join(racine, "autre"))).toEqual(["a.json"]);
    } finally {
      unlinkSync(path.join(racine, "hugo"));
    }
  });

  it("identifiants invalides (400), marqueur de restauration interrompue exposé puis acquitté", async () => {
    expect((await requete("POST", "/api/sandbox/snapshots/ABC/restore")).json()).toEqual({
      detail: "Invalid snapshot id",
    });
    expect((await requete("DELETE", "/api/sandbox/snapshots/..")).statusCode).toBe(404);
    const dossier = path.join(tmp, "sb", "_snapshots", "hugo");
    mkdirSync(dossier, { recursive: true });
    writeFileSync(path.join(dossier, ".elpis_restore_incomplete"), '{"snap_id": "a", "ts": 1.5}');
    expect((await requete("GET", "/api/sandbox/snapshots")).json().last_restore_incomplete).toEqual({
      snap_id: "a",
      ts: 1.5,
    });
    writeFileSync(path.join(dossier, ".elpis_restore_incomplete"), "{illisible");
    expect((await requete("GET", "/api/sandbox/snapshots")).json().last_restore_incomplete).toEqual({});
    expect((await requete("DELETE", "/api/sandbox/snapshots/restore-marker")).json()).toEqual({ ok: true });
    expect((await requete("DELETE", "/api/sandbox/snapshots/restore-marker")).json()).toEqual({ ok: true });
  });

  it("refus de l'agent : message de l'utilisateur ; restauration refusée lève le marqueur ; agent absent", async () => {
    const c = lignes((await requete("POST", "/api/sandbox/snapshots/create")).body);
    const id = String((c.at(-1)?.["snapshot"] as Dict)["id"]);
    extraction = async () => {
      throw erreurAgent("too_large", "trop", 413, { limit: "member" });
    };
    const r = lignes((await requete("POST", `/api/sandbox/snapshots/${id}/restore`)).body);
    expect(r.at(-1)).toEqual({
      event: "error",
      message:
        "Archive refused: a file exceeds the cap per member (1024 MB; SNAPSHOT_MAX_MEMBER_MB to adjust)",
    });
    expect(existsSync(path.join(tmp, "sb", "_snapshots", "hugo", ".elpis_restore_incomplete"))).toBe(false);
    // F4.2b: an agent older than the host sends the user to restart the sandbox, then to the administrator.
    extraction = async () => {
      throw erreurAgent("agent_outdated", "stat");
    };
    const perime = lignes((await requete("POST", `/api/sandbox/snapshots/${id}/restore`)).body);
    expect(perime.at(-1)).toEqual({ event: "error", message: RESTART_SANDBOX });
    definirFabriqueAgent(null);
    resetUserSandboxCache();
    const sans = lignes((await requete("POST", "/api/sandbox/snapshots/create")).body);
    expect(sans.at(-1)).toEqual({
      event: "error",
      message: "Sandbox environment unavailable: try again in a moment.",
    });
  });

  it("nom du dossier des instantanés : recorded vectors", () => {
    const v = JSON.parse(
      readFileSync(new URL("../../../packages/sandbox/test/vecteurs/bac.json", import.meta.url), "utf-8"),
    ) as { noms_instantanes: { nom: string; dossier: string }[] };
    for (const c of v.noms_instantanes) expect(nomDossierInstantanes(c.nom, 42), c.nom).toBe(c.dossier);
  });

  it("nom du dossier des instantanés : alphanumériques Unicode, - et _", () => {
    expect(nomDossierInstantanes("José.D-u_p", 3)).toBe("JoséD-u_p");
    expect(nomDossierInstantanes("../$", 3)).toBe("user_3");
  });
});
