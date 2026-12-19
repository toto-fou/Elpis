// SPDX-License-Identifier: MIT
/** apps/core/test/cli/cli-sauvegarde.test.ts — ./elpis backup en TS : dossier et droits, codes 1 et 3, avertissements, métrique ; /work lu et restauré par l'hôte d'outils (hôte factice : trames, refus, coupures). */
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { oublierManifeste } from "@elpis/mcp";

import { remplacerBase } from "../../src/base";
import { CycleDeVie } from "../../src/cycle";
import { sauvegarder } from "../../src/cli/sauvegarde";
import { Journal } from "../../src/journal";
import { brancherTravail, makeBackupZip, nettoyerTemporaires, portTravail } from "../../src/ops/sauvegarde";
import type { PortTravail } from "../../src/ops/sauvegarde";
import { brancherTravailDesComptes, portTravailHote } from "../../src/ops/travail-hote";
import { EcrivainZip, LecteurZip } from "../../src/ops/zip-disque";
import { FauxToolhost, JETON } from "../relay/aides";

let racine: string;
let R: string;
let base: Base;
let restaurer: () => void;
let umask: number;

/** Détails de la ligne `cli.backup` du journal de sécurité, un par lancement. */
const retenus: Record<string, unknown>[] = [];

async function lancer(
  argv: string[],
  travail?: PortTravail,
): Promise<{ code: number; sortie: string; erreur: string }> {
  const r = { code: 0, sortie: "", erreur: "" };
  r.code = await sauvegarder(argv, {
    base,
    retenirAudit: (d) => void retenus.push(d),
    ...(travail ? { travail } : {}),
    sorties: { sortie: (t) => void (r.sortie += t), erreur: (t) => void (r.erreur += t) },
  });
  return r;
}

async function membres(chemin: string): Promise<string[]> {
  const zf = await LecteurZip.ouvrir(chemin);
  try {
    return zf.membres.map((m) => m.nom);
  } finally {
    await zf.fermer();
  }
}

const sansTravail: PortTravail = {
  sauvegarder: (_u, arcroot, _z, skipped) => {
    skipped.push(`${arcroot} — agent_unavailable: absent : /work non sauvegardé`);
    return Promise.resolve(false);
  },
  restaurer: () => Promise.resolve(),
};

beforeAll(async () => {
  umask = process.umask(0o022);
  racine = mkdtempSync(join(tmpdir(), "elpis-cli-sauvegarde-"));
  R = join(racine, "R");
  mkdirSync(join(R, "user_db"), { recursive: true });
  restaurer = surchargerConfig({
    DB_PATH: join(R, "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    PROJECT_ROOT: R,
    SANDBOX_DIR: join(R, "sb"),
    MCP_SERVERS_DIR: join(R, "mcp"),
    SKINS_DIR: join(R, "skins"),
    USER_SKILLS_DIR: join(R, "skills"),
  });
  base = ouvrirBase({ backend: "sqlite", path: join(R, "user_db", "app.db") });
  await initialiserBase(base);
  await base.exec(
    "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (1,'alice','s','h',0,0)",
  );
  writeFileSync(join(R, "user_db", "cle.txt"), "k");
  mkdirSync(join(R, "sb", "alice", "work"), { recursive: true });
  writeFileSync(join(R, "sb", "alice", ".work-migrated"), "1");
  writeFileSync(join(R, "sb", "alice", "work", "w.txt"), "travail");
});

afterAll(async () => {
  await base.fermer();
  restaurer();
  process.umask(umask);
  rmSync(racine, { recursive: true, force: true });
});

describe("./elpis backup", () => {
  it("backups/ du dépôt créé 0700, archive 0600, chemin sur stdout", async () => {
    retenus.length = 0;
    const r = await lancer(["db"]);
    expect(retenus).toEqual([{ scope: "db" }]);
    expect(r.code).toBe(0);
    const chemin = r.sortie.trim();
    expect(chemin).toMatch(new RegExp(`^${R}/backups/backup_db_\\d+\\.zip$`, "u"));
    expect(statSync(join(R, "backups")).mode & 0o777).toBe(0o700);
    expect(statSync(chemin).mode & 0o777).toBe(0o600);
    expect(await membres(chemin)).toEqual(["db/app.db", "user_db/cle.txt"]);
    expect(r.erreur).toBe("");
  });

  it("dossier existant : ses droits restent ; rien ne traîne si la construction échoue", async () => {
    const partage = join(racine, "partage");
    mkdirSync(partage);
    chmodSync(partage, 0o775);
    expect((await lancer(["mcp", "--dest", partage])).code).toBe(0);
    expect(statSync(partage).mode & 0o777).toBe(0o775);
    const avant = readdirSync(partage);
    const casse: PortTravail = {
      ...sansTravail,
      sauvegarder: () => Promise.reject(new Error("disque plein")),
    };
    await expect(lancer(["sandboxes", "--dest", partage], casse)).rejects.toThrow("disque plein");
    expect(readdirSync(partage)).toEqual(avant);
  });

  it("/work d'un compte manquant : code 3, archive « _incomplet », avertissements sur stderr", async () => {
    const r = await lancer(["sandboxes", "--dest", join(racine, "b3")], sansTravail);
    expect(r.code).toBe(3);
    expect(r.sortie.trim()).toMatch(/backup_sandboxes_\d+_incomplet\.zip$/u);
    expect(r.erreur).toBe(
      "Fichiers ignorés (illisibles depuis l'hôte) :\n" +
        `sandboxes/alice/work — agent_unavailable: absent : /work non sauvegardé\n` +
        "sauvegarde incomplète : des données n'ont pas pu être lues (liste ci-dessus)\n",
    );
  });

  it("sans la base : code 1, aucune métrique de sauvegarde", async () => {
    const vide = mkdtempSync(join(tmpdir(), "elpis-cli-vide-"));
    const r2 = surchargerConfig({ DB_PATH: join(vide, "absente.db") });
    try {
      const avant = await base.valeurs("SELECT COUNT(*) FROM metric_events");
      const r = await lancer(["db", "--dest", join(vide, "b")]);
      expect(r.code).toBe(1);
      expect(r.erreur).toBe("sauvegarde incomplète : la base n'y est pas\n");
      expect(await base.valeurs("SELECT COUNT(*) FROM metric_events")).toEqual(avant);
      expect(existsSync(join(vide, "absente.db"))).toBe(false);
    } finally {
      r2();
      rmSync(vide, { recursive: true, force: true });
    }
  });

  it("sauvegarde réussie : métrique backup_created dans la base de l'instance", async () => {
    await base.run("DELETE FROM metric_events");
    expect((await lancer(["mcp", "--dest", join(racine, "bm")])).code).toBe(0);
    const lignes = await base.all<{ event_type: string; tags_json: string }>(
      "SELECT event_type, tags_json FROM metric_events",
    );
    expect(lignes.map((l) => l.event_type)).toEqual(["backup_created"]);
    expect(Object.keys(JSON.parse(lignes[0]?.tags_json ?? "{}") as object).sort()).toEqual([
      "bytes",
      "scope",
      "skipped",
    ]);
  });

  it("user_db : un lien vers un fichier hors de user_db n'est jamais suivi (consigné, absent de l'archive)", async () => {
    writeFileSync(join(racine, "dehors.txt"), "secret de l'hôte");
    symlinkSync(join(racine, "dehors.txt"), join(R, "user_db", "vers-dehors"));
    try {
      const r = await lancer(["db", "--dest", join(racine, "bl")]);
      expect(r.code).toBe(0);
      expect(await membres(r.sortie.trim())).toEqual(["db/app.db", "user_db/cle.txt", "backup-warnings.txt"]);
      expect(r.erreur).toContain(`${R}/user_db/vers-dehors — lien symbolique, non suivi`);
    } finally {
      unlinkSync(join(R, "user_db", "vers-dehors"));
    }
  });

  it("un compte par service : archive écrite sur le descripteur reçu de root, rien gardé ni écrit dans backups/", async () => {
    const cible = join(racine, "recue.zip");
    // A temporary root of its own, so the folders other test files create in the shared one stay out of the count.
    const ownTmp = mkdtempSync(join(racine, "tmp-"));
    const tmpBefore = process.env["TMPDIR"];
    process.env["TMPDIR"] = ownTmp;
    const avant = readdirSync(tmpdir()).filter((n) => n.startsWith("elpis-sauvegarde-"));
    const fd = openSync(cible, "w", 0o600);
    const r = { sortie: "", erreur: "" };
    let code: number;
    let apres: string[];
    try {
      code = await sauvegarder(["db"], {
        base,
        fdSortie: fd,
        sorties: { sortie: (t) => void (r.sortie += t), erreur: (t) => void (r.erreur += t) },
      });
      apres = readdirSync(tmpdir()).filter((n) => n.startsWith("elpis-sauvegarde-"));
    } finally {
      closeSync(fd);
      if (tmpBefore === undefined) delete process.env["TMPDIR"];
      else process.env["TMPDIR"] = tmpBefore;
    }
    expect(code).toBe(0);
    expect(r.sortie).toBe("");
    expect(await membres(cible)).toEqual(["db/app.db", "user_db/cle.txt"]);
    expect(apres).toEqual(avant);
  });

  it("arguments : erreur d'argparse, code 2, rien d'écrit", async () => {
    const r = await lancer(["tout", "--dest", join(racine, "jamais")]);
    expect(r.code).toBe(2);
    expect(r.erreur).toContain("invalid choice: 'tout'");
    expect(existsSync(join(racine, "jamais"))).toBe(false);
  });
});

describe("process du core", () => {
  it("/work des comptes par l'hôte d'outils jusqu'à l'arrêt du process", async () => {
    const absent = portTravail();
    const cycle = new CycleDeVie(new Journal({ niveau: "silent" }));
    brancherTravailDesComptes(cycle, base, new Journal({ niveau: "silent" }));
    expect(portTravail()).not.toBe(absent);
    await cycle.executerArrets();
    expect(portTravail()).toBe(absent);
  });
});

/** Trames de l'hôte : « J » (objet JSON) ou « D » (octets), longueur sur 4 octets. */
function trame(genre: "J" | "D", corps: Buffer | Record<string, unknown>): Buffer {
  const octets = Buffer.isBuffer(corps) ? corps : Buffer.from(JSON.stringify(corps));
  const tete = Buffer.alloc(5);
  tete.write(genre, 0, "latin1");
  tete.writeUInt32BE(octets.length, 1);
  return Buffer.concat([tete, octets]);
}

describe("flux de l'hôte d'outils", () => {
  let hote: FauxToolhost;
  let d: string;
  const manifesteAvant = process.env["APP_MCP_MANIFEST"];

  beforeEach(async () => {
    d = mkdtempSync(join(tmpdir(), "elpis-raw-"));
    hote = await new FauxToolhost().demarrer();
    writeFileSync(
      join(d, "mcp.json"),
      JSON.stringify({ mcpServers: {}, sandboxHosts: { main: { url: hote.url, token: JETON } } }),
    );
    process.env["APP_MCP_MANIFEST"] = join(d, "mcp.json");
    oublierManifeste();
    remplacerBase(base);
  });

  afterEach(async () => {
    await hote.arreter();
    remplacerBase(undefined);
    if (manifesteAvant === undefined) delete process.env["APP_MCP_MANIFEST"];
    else process.env["APP_MCP_MANIFEST"] = manifesteAvant;
    oublierManifeste();
    rmSync(d, { recursive: true, force: true });
  });

  /** L'hôte répond à la sauvegarde du /work par ces trames. */
  function servir(trames: Buffer[]): void {
    hote.traitements.set("/api/internal/sandbox/backup-work", (_q, r) => {
      r.writeHead(200, { "content-type": "application/octet-stream" });
      r.end(Buffer.concat(trames));
    });
  }

  async function lire(
    chemin: string,
  ): Promise<{ ok: boolean; skipped: string[]; membres: [string, number][]; contenus: string[] }> {
    writeFileSync(chemin, "");
    const zip = await EcrivainZip.ouvrir(chemin);
    const skipped: string[] = [];
    const ok = await portTravailHote(base).sauvegarder(1, "w", zip, skipped);
    await zip.fermer();
    const zf = await LecteurZip.ouvrir(chemin);
    try {
      const contenus: string[] = [];
      for (const m of zf.membres) contenus.push((await zf.lireNom(m.nom)).toString());
      return { ok, skipped, membres: zf.membres.map((m) => [m.nom, m.attributsExternes >>> 16]), contenus };
    } finally {
      await zf.fermer();
    }
  }

  it("fichier coupé « incomplet », omissions consignées, droits gardés", async () => {
    const entree = (nom: string, size: number) => ({
      entry: nom,
      size,
      mtime_ns: 1_700_000_000_000_000_000,
      mode: 0o640,
    });
    servir([
      trame("J", entree("a.txt", 4)),
      trame("D", Buffer.from("ab")),
      trame("D", Buffer.from("cd")),
      trame("J", entree("sous/b.bin", 3)),
      trame("D", Buffer.from("x")),
      trame("J", {
        fin: { done: true, skipped: [{ path: "lien", error: "link" }], omitted: 3, truncated: true },
      }),
    ]);
    const r = await lire(join(d, "t.zip"));
    expect(r.ok).toBe(true);
    expect(r.membres).toEqual([
      ["w/a.txt", 0o100640],
      ["w/sous/b.bin", 0o100640],
    ]);
    expect(r.contenus).toEqual(["abcd", "x"]);
    expect(r.skipped).toEqual([
      "w/sous/b.bin — incomplet (1/3 octets)",
      "w/lien — link",
      "w — 2 autre(s) entrée(s) omise(s)",
      "w — sauvegarde tronquée (5000000 entrées au plus)",
    ]);
    expect(hote.requetes.map((q) => [q.methode, q.url, q.identite?.username])).toEqual([
      ["POST", "/api/internal/sandbox/backup-work", "alice"],
    ]);
  });

  it("a suspended account's /work is saved and restored like any other", async () => {
    await base.run("UPDATE users SET suspended_at=1 WHERE id=1");
    try {
      servir([
        trame("J", { entry: "a.txt", size: 2, mtime_ns: 1_700_000_000_000_000_000, mode: 0o640 }),
        trame("D", Buffer.from("ab")),
        trame("J", { fin: { done: true, skipped: [], omitted: 0, truncated: false } }),
      ]);
      expect(await lire(join(d, "t.zip"))).toMatchObject({ ok: true, skipped: [], contenus: ["ab"] });
      hote.traitements.set("/api/internal/sandbox/work-file", (_q, r) => {
        r.writeHead(200, { "content-type": "application/json" });
        r.end(JSON.stringify({ ok: true }));
      });
      const [restored, errors]: [string[], string[]] = [[], []];
      await portTravailHote(base).restaurer(
        1,
        [["w/a.txt", "a.txt"]],
        () => Promise.resolve(Buffer.from("ab")),
        restored,
        errors,
      );
      expect([restored, errors]).toEqual([["w/a.txt"], []]);
    } finally {
      await base.run("UPDATE users SET suspended_at=NULL WHERE id=1");
    }
  });

  it("octets hors d'une entrée : réponse invalide, /work non sauvegardé", async () => {
    servir([trame("D", Buffer.from("x")), trame("J", { fin: {} })]);
    const r = await lire(join(d, "t.zip"));
    expect(r.ok).toBe(false);
    expect(r.skipped).toEqual(["w — bad_response: octets hors d'une entrée : /work non sauvegardé"]);
  });

  it("refus de l'agent en route : raison consignée, /work non sauvegardé", async () => {
    servir([trame("J", { error: "container_down", message: "conteneur arrêté" })]);
    const r = await lire(join(d, "t.zip"));
    expect([r.ok, r.skipped]).toEqual([
      false,
      ["w — container_down: conteneur arrêté : /work non sauvegardé"],
    ]);
  });

  it("an entry or a note of the host that does not read leaves the account incomplete, the readable files are kept", async () => {
    servir([
      trame("J", { entry: "ok.txt", size: 1, mtime_ns: 0, mode: 0o644 }),
      trame("D", Buffer.from("x")),
      trame("J", { entry: 5, size: 1, mtime_ns: 0, mode: 0o644 }),
      trame("D", Buffer.from("y")),
      trame("J", { fin: { done: true } }),
    ]);
    const r = await lire(join(d, "t.zip"));
    expect(r.ok).toBe(false);
    expect(r.membres.map((m) => m[0])).toEqual(["w/ok.txt"]);
    servir([trame("J", { fin: { done: true, skipped: [{ path: 1 }] } })]);
    expect((await lire(join(d, "t2.zip"))).ok).toBe(false);
  });

  it("flux coupé avant le bilan : /work non sauvegardé", async () => {
    servir([trame("J", { entry: "a.txt", size: 1, mtime_ns: 0, mode: 0o644 }), trame("D", Buffer.from("x"))]);
    const r = await lire(join(d, "t.zip"));
    expect([r.ok, r.skipped]).toEqual([false, ["w — bad_response: flux interrompu : /work non sauvegardé"]]);
  });

  it("refus HTTP de l'hôte : son détail, sans mécanisme interne", async () => {
    hote.traitements.set("/api/internal/sandbox/backup-work", (_q, r) => {
      r.writeHead(503, { "content-type": "application/json" });
      r.end(JSON.stringify({ detail: "Sauvegarde indisponible" }));
    });
    const r = await lire(join(d, "t.zip"));
    expect([r.ok, r.skipped]).toEqual([
      false,
      ["w — hôte d'outils : Sauvegarde indisponible : /work non sauvegardé"],
    ]);
  });

  it("restauration : un fichier par requête ; refus par fichier consigné, panne de l'hôte pour le reste du lot", async () => {
    hote.traitements.set("/api/internal/sandbox/work-file", async (q, r) => {
      const morceaux: Buffer[] = [];
      for await (const m of q) morceaux.push(m as Buffer);
      const corps = Buffer.concat(morceaux).toString();
      const refuse = corps.includes("../evasion");
      r.writeHead(200, { "content-type": "application/json" });
      r.end(JSON.stringify(refuse ? { ok: false, code: "bad_path", status: 400 } : { ok: true }));
    });
    const restored: string[] = [];
    const errors: string[] = [];
    await portTravailHote(base).restaurer(
      1,
      [
        ["e1", "neuf/un.txt"],
        ["e2", "../evasion.txt"],
        ["e3", "trois.txt"],
      ],
      (e) => Promise.resolve(Buffer.from(e)),
      restored,
      errors,
    );
    expect([restored, errors]).toEqual([["e1", "e3"], ["e2: bad_path"]]);
    expect(hote.requetes.map((q) => q.url)).toEqual(Array(3).fill("/api/internal/sandbox/work-file"));
    await hote.arreter();
    const restes: string[] = [];
    await portTravailHote(base).restaurer(
      1,
      [
        ["e4", "x"],
        ["e5", "y"],
      ],
      () => Promise.resolve(Buffer.from("")),
      [],
      restes,
    );
    expect(restes).toEqual(["e4: agent_unavailable", "e5: agent_unavailable"]);
  });
});

describe("arrêt par signal", () => {
  it("Ctrl+C : archive temporaire retirée", async () => {
    const d = mkdtempSync(join(tmpdir(), "elpis-signal-"));
    const dest = join(d, "dest");
    mkdirSync(dest);
    let liberer: () => void = () => undefined;
    const attente = new Promise<void>((ok) => (liberer = ok));
    const lent: PortTravail = {
      sauvegarder: async () => {
        await attente;
        return true;
      },
      restaurer: () => Promise.resolve(),
    };
    try {
      brancherTravail(lent);
      const enCours = makeBackupZip(base, "sandboxes", { dossier: dest });
      for (let i = 0; i < 500 && readdirSync(dest).length === 0; i++)
        await new Promise((ok) => setTimeout(ok, 10));
      expect(readdirSync(dest)).toHaveLength(1);
      nettoyerTemporaires();
      expect(readdirSync(dest)).toEqual([]);
      liberer();
      await Promise.allSettled([enCours]);
    } finally {
      brancherTravail(null);
      liberer();
      rmSync(d, { recursive: true, force: true });
    }
  });
});
