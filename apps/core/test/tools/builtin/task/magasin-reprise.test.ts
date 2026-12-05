// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/magasin-reprise.test.ts — store disque de reprise des sous-agents : chemins (oracle Python), écriture 0600 et mtime calée, plafond, TTL, fichier illisible, ramasse-miettes. */
import { mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  MAX_BYTES,
  cheminEnregistrement,
  get,
  peekTs,
  prune,
  put,
  putAsync,
  storeDir,
} from "../../../../src/tools/builtin/task/magasin-reprise";

let racine = "";
let dossier = "";

beforeEach(() => {
  racine = mkdtempSync(path.join(tmpdir(), "elpis-reprise-"));
  dossier = path.join(racine, "store");
  process.env["ELPIS_TASK_RESUME_DIR"] = dossier;
});

afterEach(() => {
  delete process.env["ELPIS_TASK_RESUME_DIR"];
  rmSync(racine, { recursive: true, force: true });
});

describe("store de reprise des sous-agents", () => {
  it("chemins : compte haché, child_id assaini en points de code et borné à 64 (oracle Python)", () => {
    const nom = (u: string, c: string): string => path.basename(cheminEnregistrement(u, c));
    expect(nom("alice", "t1-ab12")).toBe("2bd806c97f0e00af-t1-ab12.json");
    expect(nom("bob é", "../etc/passwd")).toBe("cc169bc9ba0df7d8-___etc_passwd.json");
    expect(nom("x", "é😀".repeat(40))).toBe("2d711642b726b044-" + "_".repeat(64) + ".json");
    expect(nom("", "")).toBe("e3b0c44298fc1c14-_.json");
    expect(nom("u", "a".repeat(70))).toBe("0bfe935e70c321c7-" + "a".repeat(64) + ".json");
    expect(path.dirname(cheminEnregistrement("a", "b"))).toBe(dossier);
  });

  it("dossier : ELPIS_TASK_RESUME_DIR, sinon ELPIS_RUNTIME_DIR/task_resume, sinon /tmp", () => {
    process.env["ELPIS_TASK_RESUME_DIR"] = "  ";
    process.env["ELPIS_RUNTIME_DIR"] = "/srv/run";
    expect(storeDir()).toBe("/srv/run/task_resume");
    delete process.env["ELPIS_RUNTIME_DIR"];
    expect(storeDir()).toBe("/tmp/elpis_task_resume");
  });

  it("put puis get : JSON 0600 dans un dossier 0700, mtime calée sur ts (peekTs), relu tel quel", () => {
    const ts = Date.now() / 1000 - 10;
    const rec = { ts, history: [{ role: "user", content: "é" }], n: 1 };
    expect(put("alice", "t1-a", rec)).toBe(true);
    const p = cheminEnregistrement("alice", "t1-a");
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(statSync(dossier).mode & 0o777).toBe(0o700);
    expect(readdirSync(dossier)).toEqual([path.basename(p)]);
    expect(Math.abs(peekTs("alice", "t1-a")! - ts)).toBeLessThan(1e-3);
    expect(get("alice", "t1-a", 3600)).toEqual(rec);
    expect(get("bob", "t1-a", 3600)).toBeNull();
    expect(peekTs("bob", "t1-a")).toBeNull();
  });

  it("au-delà du plafond rien n'est écrit ; un record non sérialisable non plus", () => {
    expect(put("alice", "gros", { ts: 1, blob: "x".repeat(MAX_BYTES) })).toBe(false);
    const rond: Record<string, unknown> = { ts: 1 };
    rond["moi"] = rond;
    expect(put("alice", "rond", rond)).toBe(false);
    expect(readdirSync(dossier)).toEqual([]);
  });

  it("the asynchronous write refuses a record whose JSON text exceeds the cap, and one it cannot write", async () => {
    expect(await putAsync("alice", "gros-async", { ts: 1, blob: "x".repeat(MAX_BYTES) })).toBe(false);
    const rond: Record<string, unknown> = { ts: 1 };
    rond["moi"] = rond;
    expect(await putAsync("alice", "rond-async", rond)).toBe(false);
    expect(readdirSync(dossier)).toEqual([]);
  });

  it("get retire un record périmé ou illisible, garde un non-objet", () => {
    put("alice", "vieux", { ts: Date.now() / 1000 - 100 });
    expect(get("alice", "vieux", 50)).toBeNull();
    expect(peekTs("alice", "vieux")).toBeNull();
    writeFileSync(cheminEnregistrement("alice", "casse"), "{pas du json");
    expect(get("alice", "casse", 50)).toBeNull();
    expect(peekTs("alice", "casse")).toBeNull();
    writeFileSync(
      cheminEnregistrement("alice", "octets"),
      Buffer.from([0x7b, 0x22, 0x74, 0x73, 0x22, 0x3a, 0xff, 0x7d]),
    );
    expect(get("alice", "octets", 50)).toBeNull();
    expect(peekTs("alice", "octets")).toBeNull();
    writeFileSync(cheminEnregistrement("alice", "liste"), "[1]");
    expect(get("alice", "liste", 50)).toBeNull();
    expect(peekTs("alice", "liste")).not.toBeNull();
  });

  it("prune : TTL sur la mtime, puis cap en retirant les plus anciens ; dossier absent sans erreur", () => {
    const maintenant = 1_000_000;
    const ages: Record<string, number> = { a: 10, b: 500, c: 30, d: 20, e: 40 };
    for (const [c, age] of Object.entries(ages)) {
      put("u", c, { ts: maintenant - age });
      utimesSync(cheminEnregistrement("u", c), maintenant - age, maintenant - age);
    }
    writeFileSync(path.join(dossier, "autre.tmp"), "x");
    prune(100, 0, maintenant);
    expect(readdirSync(dossier)).toHaveLength(5);
    expect(peekTs("u", "b")).toBeNull();
    prune(100, 2, maintenant);
    const restants = readdirSync(dossier).sort();
    expect(restants).toEqual(
      [
        "autre.tmp",
        path.basename(cheminEnregistrement("u", "a")),
        path.basename(cheminEnregistrement("u", "d")),
      ].sort(),
    );
    prune(100, 0, maintenant);
    expect(readdirSync(dossier)).toHaveLength(3);
    process.env["ELPIS_TASK_RESUME_DIR"] = path.join(dossier, "absent");
    expect(() => prune(1, 1)).not.toThrow();
  });
});
