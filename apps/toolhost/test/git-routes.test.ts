// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-routes.test.ts — routes Git de l'hôte de bout en bout (tests/sandbox/test_git_routes_agent_2026_09_29.py) : vrai agent Python sans conteneur, vrai git, relais TS, amont `git http-backend` joint par une adresse du réseau local. */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { createServer, connect } from "node:net";
import type { AddressInfo, Server } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { AgentClient, arreterRelais, forgetLegacySeen } from "../src/files";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "./files/aides";
import { BASIC, demarrerAmont, git, JETON } from "./files/amont-git";
import type { Amont } from "./files/amont-git";
import { creerAppToolhost } from "../src/app";
import { RAPPEL_ABSENT } from "../src/files/commun";
import type { RappelFichiers } from "../src/files/commun";
import { gitSettings } from "../src/git/repo";
import { gitRoutes } from "../src/git/routes";
import { configTest, entetes, journalMuet } from "./aides";

/** Adresse IPv4 privée de la machine : le relais refuse la boucle locale, le LAN est permis. */
function ipLan(): string | null {
  for (const liste of Object.values(networkInterfaces()))
    for (const a of liste ?? [])
      if (
        a.family === "IPv4" &&
        !a.internal &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/u.test(a.address)
      )
        return a.address;
  return null;
}

const IP = ipLan();

/** Relais TCP de `ip:port` vers l'amont en boucle locale. */
async function relaisTcp(ip: string, port: number): Promise<{ port: number; fermer(): Promise<void> }> {
  const s: Server = createServer((c) => {
    const u = connect(port, "127.0.0.1");
    c.pipe(u);
    u.pipe(c);
    c.on("error", () => u.destroy());
    u.on("error", () => c.destroy());
  });
  await new Promise<void>((ok) => s.listen(0, ip, ok));
  return {
    port: (s.address() as AddressInfo).port,
    fermer: () => new Promise((ok) => s.close(() => ok())),
  };
}

let racine: string;
let nettoyer: () => void;
let bac: BacTest;
let app: FastifyInstance;
let work: string;
let rappel: RappelFichiers;
const enregistres: unknown[][] = [];

async function monter(b: BacTest, r: Partial<RappelFichiers> = {}): Promise<FastifyInstance> {
  const agent = new AgentClient(b);
  rappel = {
    ...RAPPEL_ABSENT,
    enregistrerIdentifiantGit: async (compte, ...a) => {
      enregistres.push([compte.user_id, ...a]);
      return compte.username !== "";
    },
    ...r,
  };
  const a = await creerAppToolhost({
    tc: configTest(),
    familles: [
      {
        nom: "git",
        routes: gitRoutes({
          bac: { racine: async () => b.sandboxPath, agent: async () => agent },
          rappel,
          journal: journalMuet,
        }),
      },
    ],
    journal: journalMuet,
  });
  return a;
}

async function appel(
  methode: "GET" | "POST",
  route: string,
  donnees?: Dict,
): Promise<{ statut: number; corps: Dict }> {
  const url =
    `/api/sandbox/git/${route}` +
    (methode === "GET" && donnees
      ? `?${new URLSearchParams(donnees as Record<string, string>).toString()}`
      : "");
  const r = await app.inject({
    method: methode,
    url,
    headers: {
      ...entetes(1, "alice"),
      ...(methode === "POST" ? { "content-type": "application/json" } : {}),
    },
    ...(methode === "POST" ? { payload: JSON.stringify(donnees ?? {}) } : {}),
  });
  return { statut: r.statusCode, corps: r.json() as Dict };
}

function refs(depot: string): string[] {
  return spawnSync("git", ["for-each-ref", "--format=%(refname)"], { cwd: depot, encoding: "utf-8" })
    .stdout.split(/\s+/u)
    .filter(Boolean);
}

function depotLocal(nom = "p"): string {
  git(work, "init", "-q", "-b", "main", nom);
  const p = path.join(work, nom);
  writeFileSync(path.join(p, "a.txt"), "a\n");
  git(p, "add", "a.txt");
  git(p, "commit", "-q", "-m", "a");
  return p;
}

beforeEach(async () => {
  [racine, nettoyer] = dossierTemporaire("elpis-git-routes-");
  bac = new BacTest(racine, "alice");
  work = bac.sandboxPath;
  enregistres.length = 0;
  forgetLegacySeen();
  app = await monter(bac);
});

afterEach(async () => {
  gitSettings.maxOutput = 8 << 20;
  await app.close();
  await bac.arreter();
  await arreterRelais();
  nettoyer();
});

describe.skipIf(!PYTHON || !IP)("réseau par le relais (amont du réseau local)", () => {
  let amont: Amont;
  let relais: { port: number; fermer(): Promise<void> };
  let url = "";
  /** Credentials typed for the server of the test. */
  const ids = () => ({ cred_user: "u", cred_token: JETON, cred_origin: new URL(url).origin });

  beforeEach(async () => {
    amont = await demarrerAmont(racine);
    relais = await relaisTcp(IP as string, Number(new URL(amont.url).port));
    url = `http://${IP}:${relais.port}/depot.git`;
  });

  afterEach(async () => {
    await relais.fermer();
    await amont.fermer();
  });

  it("clone, pull, push, fetch : identifiants saisis après le 401, jamais écrits ; enregistrés pour l'hôte, avec la portée choisie", async () => {
    let r = await appel("POST", "clone", { url, dir: "copie", ...ids() });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    expect(r.corps).toEqual({
      ok: true,
      repo: "copie",
      message: "Cloned into copie/",
      credentials_saved: true,
    });
    expect(enregistres).toEqual([[1, url, "u", JETON, null]]);
    const config = readFileSync(path.join(work, "copie", ".git", "config"), "utf-8");
    expect(config).toContain(url);
    expect(config).not.toContain(JETON);
    expect(amont.vus[0]?.[2]).toBeUndefined();
    expect(amont.vus.slice(1).every(([, , a]) => a === BASIC)).toBe(true);
    const borne = await appel("POST", "clone", {
      url,
      dir: "copie-bornee",
      ...ids(),
      cred_scope: " equipe ",
    });
    expect(borne.statut, JSON.stringify(borne.corps)).toBe(200);
    expect(enregistres.at(-1)).toEqual([1, url, "u", JETON, "equipe"]);

    writeFileSync(path.join(amont.src, "c.txt"), "c\n");
    git(amont.src, "add", "c.txt");
    git(amont.src, "commit", "-q", "-m", "c");
    git(amont.src, "push", "-q", path.join(amont.racine, "depot.git"), "main");
    r = await appel("POST", "pull", { repo: "copie", ...ids() });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    expect(readFileSync(path.join(work, "copie", "c.txt"), "utf-8")).toBe("c\n");

    writeFileSync(path.join(work, "copie", "b.txt"), "b\n");
    expect((await appel("POST", "stage", { repo: "copie" })).statut).toBe(200);
    r = await appel("POST", "commit", { repo: "copie", message: "b" });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    r = await appel("POST", "push", { repo: "copie", ...ids() });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    const log = spawnSync("git", ["log", "-1", "--format=%s|%an", "main"], {
      cwd: path.join(amont.racine, "depot.git"),
      encoding: "utf-8",
    });
    expect(log.stdout.trim()).toBe("b|alice");

    git(path.join(work, "copie"), "remote", "add", "local", amont.src);
    amont.vus.length = 0;
    r = await appel("POST", "fetch", { repo: "copie" });
    expect(r.statut, JSON.stringify(r.corps)).toBe(400);
    expect(amont.vus.length).toBeGreaterThan(0);
    expect(amont.vus.every(([, , a]) => a === undefined)).toBe(true);
    const lu = { statut: 200, corps: { ok: true, skipped: [{ remote: "local", reason: "scheme" }] } };
    expect(await appel("POST", "fetch", { repo: "copie", ...ids() })).toEqual(lu);
    await app.close();
    app = await monter(bac, {
      gitCredential: async () => ({ username: "u", token: JETON, host: `${IP}:${relais.port}` }),
    });
    expect(await appel("POST", "fetch", { repo: "copie" })).toEqual(lu);
  }, 90_000);

  it("dépôt public : des identifiants saisis ne lui sont jamais présentés, donc jamais enregistrés", async () => {
    const dossier = path.join(racine, "public");
    mkdirSync(dossier);
    const ouvert = await demarrerAmont(dossier, false);
    const tcp = await relaisTcp(IP as string, Number(new URL(ouvert.url).port));
    try {
      const r = await appel("POST", "clone", {
        url: `http://${IP}:${tcp.port}/depot.git`,
        dir: "publique",
        ...ids(),
        cred_scope: "",
      });
      expect(r.statut, JSON.stringify(r.corps)).toBe(200);
      expect(r.corps).toMatchObject({ ok: true, repo: "publique", credentials_saved: false });
      expect(enregistres).toEqual([]);
      expect(ouvert.vus.length).toBeGreaterThan(0);
      expect(ouvert.vus.every(([, , a]) => a === undefined)).toBe(true);
    } finally {
      await tcp.fermer();
      await ouvert.fermer();
    }
  });

  it("push : configuration de git suivie, rien de nouveau → « Already up to date »", async () => {
    expect((await appel("POST", "clone", { url, dir: "copie", ...ids() })).statut).toBe(200);
    const c = path.join(work, "copie");
    git(c, "branch", "autre");
    git(c, "config", "remote.origin.push", "refs/heads/*:refs/heads/revue/*");
    git(c, "tag", "-a", "v1", "-m", "v1");
    git(c, "config", "push.followTags", "true");
    let r = await appel("POST", "push", { repo: "copie", ...ids() });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    expect(refs(path.join(amont.racine, "depot.git"))).toEqual([
      "refs/heads/main",
      "refs/heads/revue/autre",
      "refs/heads/revue/main",
      "refs/tags/v1",
    ]);
    r = await appel("POST", "push", { repo: "copie", ...ids() });
    expect(r).toEqual({ statut: 200, corps: { ok: true, message: "Already up to date" } });
  }, 90_000);

  it("push : suppression refusée en 409, rejet de l'amont en 400, réécriture non demandée en 409", async () => {
    expect((await appel("POST", "clone", { url, dir: "copie", ...ids() })).statut).toBe(200);
    const c = path.join(work, "copie");
    git(c, "config", "remote.origin.push", ":refs/heads/main");
    let r = await appel("POST", "push", { repo: "copie", ...ids() });
    expect(r.statut).toBe(409);
    expect(r.corps["detail"]).toContain("deletion of refs/heads/main refused");
    expect(refs(path.join(amont.racine, "depot.git"))).toEqual(["refs/heads/main"]);
    git(c, "config", "--unset", "remote.origin.push");

    writeFileSync(path.join(amont.src, "z.txt"), "z\n");
    git(amont.src, "add", "z.txt");
    git(amont.src, "commit", "-q", "-m", "z");
    git(amont.src, "push", "-q", path.join(amont.racine, "depot.git"), "main");
    writeFileSync(path.join(c, "b.txt"), "b\n");
    git(c, "add", "b.txt");
    git(c, "commit", "-q", "-m", "b");
    r = await appel("POST", "push", { repo: "copie", ...ids() });
    expect(r.statut, JSON.stringify(r.corps)).toBe(400);
    expect(r.corps["detail"]).toContain("rejected");
    git(c, "config", "remote.origin.push", "+refs/heads/main:refs/heads/main");
    r = await appel("POST", "push", { repo: "copie", ...ids() });
    expect(r.statut).toBe(409);
    expect(r.corps["detail"]).toContain("forced");
  }, 90_000);

  it("clone : cible occupée 409, échec 400 sans reste, nom invalide 400 ; nouvelle branche poussée et suivie", async () => {
    mkdirSync(path.join(work, "plein"));
    writeFileSync(path.join(work, "plein", "x"), "x");
    expect((await appel("POST", "clone", { url, dir: "plein", ...ids() })).statut).toBe(409);
    const r = await appel("POST", "clone", { url: url.replace("depot.git", "absent.git"), ...ids() });
    expect(r.statut).toBe(400);
    expect(existsSync(path.join(work, "absent"))).toBe(false);
    expect((await appel("POST", "clone", { url, dir: "../x", ...ids() })).statut).toBe(400);

    expect((await appel("POST", "clone", { url, dir: "copie", ...ids() })).statut).toBe(200);
    expect((await appel("POST", "checkout", { repo: "copie", branch: "neuve", create: true })).statut).toBe(
      200,
    );
    expect((await appel("POST", "push", { repo: "copie", ...ids() })).statut).toBe(200);
    expect(refs(path.join(amont.racine, "depot.git"))).toContain("refs/heads/neuve");
    const suivi = spawnSync("git", ["rev-parse", "--abbrev-ref", "neuve@{upstream}"], {
      cwd: path.join(work, "copie"),
      encoding: "utf-8",
    }).stdout.trim();
    expect(suivi).toBe("origin/neuve");
  }, 90_000);
});

describe.skipIf(!PYTHON)("routes locales par l'agent", () => {
  it("refus du relais et de la garde : sans remote 400, métadonnées 403, file:// 403", async () => {
    depotLocal();
    let r = await appel("POST", "push", { repo: "p" });
    expect(r.statut).toBe(400);
    expect(r.corps["detail"]).toContain("not found");
    git(path.join(work, "p"), "remote", "add", "origin", "http://169.254.169.254/x.git");
    r = await appel("POST", "push", { repo: "p" });
    expect(r.statut).toBe(403);
    expect(r.corps["detail"]).toContain("SSRF protection");
    expect((await appel("POST", "remote", { repo: "p", url: "file:///etc/passwd" })).statut).toBe(403);
    expect((await appel("POST", "remote", { repo: "p", url: "http://127.0.0.1:9/x.git" })).statut).toBe(403);
  }, 60_000);

  it("dépôts du bac et branche courante (HEAD détachée, worktree, dépôt dans un dépôt)", async () => {
    git(work, "init", "-q", "-b", "main", "a");
    git(path.join(work, "a"), "commit", "-q", "--allow-empty", "-m", "x");
    git(path.join(work, "a"), "checkout", "-q", "--detach");
    git(work, "init", "-q", "-b", "dev", "g/b");
    git(path.join(work, "a"), "worktree", "add", "-q", "-b", "arbre", path.join(work, "w", "arbre"));
    const r = await appel("GET", "repos");
    expect(r.statut).toBe(200);
    const repos = Object.fromEntries((r.corps["repos"] as Dict[]).map((x) => [x["path"], x["branch"]]));
    expect(repos).toEqual({ a: "(HEAD)", "g/b": "dev", "w/arbre": "arbre" });
  }, 60_000);

  it("init dans un sous-dossier ; abandon de modifications : un fichier non suivi, hors du dépôt ou derrière un lien n'est jamais supprimé", async () => {
    let r = await appel("POST", "init", { dir: "neuf/sous", user_name: "Moi" });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    expect(existsSync(path.join(work, "neuf", "sous", ".git"))).toBe(true);
    writeFileSync(path.join(work, "neuf", "sous", "tmp.txt"), "x");
    writeFileSync(path.join(work, "garde.txt"), "x");
    r = await appel("POST", "discard", { repo: "neuf/sous", paths: ["tmp.txt", "../../garde.txt"] });
    expect(r.statut).toBe(400);
    expect(existsSync(path.join(work, "neuf", "sous", "tmp.txt"))).toBe(true);
    expect(existsSync(path.join(work, "garde.txt"))).toBe(true);

    const p = depotLocal("r");
    mkdirSync(path.join(work, "autre"));
    writeFileSync(path.join(work, "autre", "precieux.txt"), "x");
    symlinkSync("../autre", path.join(p, "lnk"));
    mkdirSync(path.join(p, "vrai"));
    writeFileSync(path.join(p, "vrai", "neuf.txt"), "x");
    for (const chemin of ["lnk/precieux.txt", "vrai/neuf.txt"])
      expect((await appel("POST", "discard", { repo: "r", paths: [chemin] })).statut, chemin).toBe(400);
    expect(existsSync(path.join(work, "autre", "precieux.txt"))).toBe(true);
    expect(existsSync(path.join(p, "vrai", "neuf.txt"))).toBe(true);
  }, 60_000);

  it("gestes du panneau signés du compte, sans identité à saisir : dépôt neuf sans identité, et dépôt qui porte celle de l'assistant (elle reste dans sa configuration)", async () => {
    const signatures = (d: string, n = 1): string[] =>
      spawnSync("git", ["log", `-${n}`, "--format=%an <%ae> | %cn <%ce>"], { cwd: d, encoding: "utf-8" })
        .stdout.trim()
        .split("\n");
    const identiteLocale = (d: string): string =>
      spawnSync("git", ["config", "--local", "--get-regexp", "^user\\."], {
        cwd: d,
        encoding: "utf-8",
      }).stdout.trim();
    let r = await appel("POST", "init", { dir: "sans-identite" });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    const neuf = path.join(work, "sans-identite");
    expect(identiteLocale(neuf)).toBe("");
    writeFileSync(path.join(neuf, "a.txt"), "a\n");
    r = await appel("POST", "stage", { repo: "sans-identite", paths: ["a.txt"] });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    r = await appel("POST", "commit", { repo: "sans-identite", message: "premier" });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    expect(signatures(neuf)).toEqual(["alice <alice@elpis> | alice <alice@elpis>"]);
    expect(identiteLocale(neuf)).toBe("");
    // L'assistant a travaillé dans le dépôt : son identité y est posée, mais un geste du panneau reste celui du compte.
    spawnSync("git", ["config", "--local", "user.name", "alice (Elpis agent)"], { cwd: neuf });
    spawnSync("git", ["config", "--local", "user.email", "alice@elpis.local"], { cwd: neuf });
    writeFileSync(path.join(neuf, "a.txt"), "b\n");
    await appel("POST", "stage", { repo: "sans-identite", paths: ["a.txt"] });
    r = await appel("POST", "commit", { repo: "sans-identite", message: "second" });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    r = await appel("POST", "revert-last", { repo: "sans-identite" });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    expect(signatures(neuf, 2)).toEqual([
      "alice <alice@elpis> | alice <alice@elpis>",
      "alice <alice@elpis> | alice <alice@elpis>",
    ]);
    expect(identiteLocale(neuf)).toContain("alice (Elpis agent)");
  });

  it("`~` est un nom de dépôt ; status, branches, log, diff, arbre, commit-diff, show-file", async () => {
    git(work, "init", "-q", "-b", "main", "~");
    let r = await appel("GET", "status", { repo: "~" });
    expect(r.corps["is_repo"]).toBe(true);
    expect(r.corps["branch"]).toBe("main");
    expect((await appel("GET", "status")).corps).toEqual({ is_repo: false });

    const p = depotLocal();
    const h = spawnSync("git", ["rev-parse", "HEAD"], { cwd: p, encoding: "utf-8" }).stdout.trim();
    r = await appel("GET", "commit-diff", { repo: "p", hash: h });
    expect(r.corps["files"]).toEqual([{ status: "A", path: "a.txt" }]);
    expect(r.corps["truncated"]).toBe(false);
    expect(r.corps["author"]).toBe("t");
    writeFileSync(path.join(p, "gros.txt"), "x".repeat(5000));
    git(p, "add", "gros.txt");
    git(p, "commit", "-q", "-m", "gros");
    gitSettings.maxOutput = 1000;
    r = await appel("GET", "show-file", { repo: "p", hash: "HEAD", path: "gros.txt" });
    expect(r.statut).toBe(413);
    writeFileSync(path.join(p, "gros.txt"), "y".repeat(5000));
    expect((await appel("GET", "diff", { repo: "p" })).corps["truncated"]).toBe(true);
    gitSettings.maxOutput = 8 << 20;
    r = await appel("GET", "status", { repo: "p" });
    expect(r.corps["modified"]).toEqual([{ path: "gros.txt", status: "M", add: 1, del: 1 }]);
    r = await appel("GET", "log", { repo: "p", n: "1" });
    expect((r.corps["commits"] as Dict[]).map((c) => c["message"])).toEqual(["gros"]);
    r = await appel("GET", "tree", { repo: "p" });
    expect((r.corps["items"] as Dict[]).map((i) => i["name"])).toEqual(["a.txt", "gros.txt"]);
    expect((await appel("POST", "checkout", { repo: "p", branch: "feat", create: true })).statut).toBe(200);
    expect((await appel("GET", "branches", { repo: "p" })).corps["current"]).toBe("feat");
    expect((await appel("POST", "checkout", { repo: "p", branch: "-x", create: true })).statut).toBe(400);
  }, 60_000);

  it("pull d'une branche qui suit une branche locale : fusion seule, sans réseau", async () => {
    const p = depotLocal();
    git(p, "checkout", "-q", "-b", "feature", "--track", "main");
    git(p, "checkout", "-q", "main");
    writeFileSync(path.join(p, "b.txt"), "b\n");
    git(p, "add", "b.txt");
    git(p, "commit", "-q", "-m", "b");
    git(p, "checkout", "-q", "feature");
    const r = await appel("POST", "pull", { repo: "p" });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    expect(existsSync(path.join(p, "b.txt"))).toBe(true);
  }, 60_000);

  it("restauration d'un commit : sale → 409, forcée → sauvegarde étiquetée ; annulation du dernier commit", async () => {
    const p = depotLocal();
    const premier = spawnSync("git", ["rev-parse", "HEAD"], { cwd: p, encoding: "utf-8" }).stdout.trim();
    writeFileSync(path.join(p, "a.txt"), "deux\n");
    git(p, "commit", "-q", "-am", "deux");
    writeFileSync(path.join(p, "a.txt"), "sale\n");
    let r = await appel("POST", "restore-commit", { repo: "p", hash: premier });
    expect(r.statut).toBe(409);
    r = await appel("POST", "restore-commit", { repo: "p", hash: premier, force: true });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    expect(String(r.corps["backup_ref"])).toMatch(/^restore-backup-\d+$/u);
    expect(readFileSync(path.join(p, "a.txt"), "utf-8")).toBe("a\n");
    expect(refs(p)).toContain(`refs/tags/${String(r.corps["backup_ref"])}`);
    r = await appel("POST", "revert-last", { repo: "p" });
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    expect(readFileSync(path.join(p, "a.txt"), "utf-8")).toBe("deux\n");
  }, 60_000);

  it("rafraîchissement passif : conteneur arrêté → 503, ni redémarré ni agent lancé", async () => {
    depotLocal();
    let reveils = 0;
    const arrete = new (class extends BacTest {
      override async ensureRunning() {
        reveils++;
        return super.ensureRunning();
      }
    })(racine, "alice");
    arrete.running = false;
    await app.close();
    app = await monter(arrete);
    for (const [route, q] of [
      ["status", { repo: "p" }],
      ["repos", {}],
      ["tree", { repo: "p" }],
    ] as const)
      expect((await appel("GET", route, q)).statut, route).toBe(503);
    expect(reveils).toBe(0);
    expect(arrete.demarrages).toBe(0);
  }, 60_000);
});

describe.skipIf(!PYTHON)("log, commit-diff and merge-preview with separators inside a field", () => {
  function commit(cwd: string, author: string, subject: string, date: string): string {
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: author,
      GIT_AUTHOR_EMAIL: "a@x",
      GIT_AUTHOR_DATE: `${date} +0000`,
      GIT_COMMITTER_NAME: "c",
      GIT_COMMITTER_EMAIL: "c@x",
      GIT_COMMITTER_DATE: `${date} +0000`,
    };
    spawnSync("git", ["commit", "-q", "--allow-empty", "-m", subject], { cwd, env });
    return spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8" }).stdout.trim();
  }

  it("a `|`, a tab or a quote in an author or a subject is kept; dates and authors are the right ones", async () => {
    git(work, "init", "-q", "-b", "main", "p");
    const p = path.join(work, "p");
    commit(p, "A | B", "first | with pipe", "1700000000");
    const hash = commit(p, "C", 'tab\there "quoted"', "1700000100");
    git(p, "switch", "-q", "-c", "dev");
    commit(p, "D | E", "side | change", "1700000200");
    git(p, "switch", "-q", "main");
    const log = await appel("GET", "log", { repo: "p" });
    expect(log.corps["commits"]).toMatchObject([
      { author: "C", message: 'tab\there "quoted"', timestamp: 1700000100 },
      { author: "A | B", message: "first | with pipe", timestamp: 1700000000 },
    ]);
    const info = await appel("GET", "commit-diff", { repo: "p", hash });
    expect(info.corps).toMatchObject({ message: 'tab\there "quoted"', author: "C", timestamp: 1700000100 });
    const preview = await appel("GET", "merge-preview", { repo: "p", branch: "dev" });
    expect(preview.corps["commits"]).toMatchObject([{ message: "side | change", author: "D | E" }]);
  }, 60_000);
});
