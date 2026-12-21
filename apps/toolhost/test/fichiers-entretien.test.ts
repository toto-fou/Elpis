// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fichiers-entretien.test.ts — thread des remplacements par requête (expression coûteuse tuée à l'échéance, boucle de l'hôte et autres requêtes libres), texte d'un .docx, quota inconnu et balayages périodiques de l'hôte. */
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Journal } from "@elpis/http";
import { afterAll, describe, expect, it, vi } from "vitest";

import { RAPPEL_ABSENT } from "../src/files/commun";
import { arreterPerimesAuDemarrage, BALAYAGES, boucleBalayage } from "../src/files/entretien";
import { quotaMb } from "../src/files/quota";
import { arreterFilsCalcul, avecFilCalcul, DelaiCalcul, SessionCalcul } from "../src/files/calcul-execution";

const CATASTROPHE = { query: "(a+)+$", replacement: "x", regex: true, caseSensitive: true };
const SIMPLE = { query: "a", replacement: "b", regex: false, caseSensitive: true };
const TEXTE = Buffer.from("a".repeat(40) + "!");

afterAll(async () => {
  await arreterFilsCalcul();
});

describe("thread des remplacements", () => {
  it("aperçu d'un lot dans le thread de la requête : échantillons et nombre", async () => {
    const r = await avecFilCalcul((fil) =>
      fil.lot(
        { query: "o", replacement: "0", regex: false, caseSensitive: true },
        ["a.txt", "b.txt"],
        [Buffer.from("foo\nbar"), null],
        10,
        Date.now() + 10_000,
      ),
    );
    expect(r).toEqual([
      ["a.txt", { n: 2, echantillons: [[1, "foo", "f00"]] }],
      ["b.txt", null],
    ]);
  }, 30_000);

  it("expression catastrophique : seul le thread de sa requête est tué, la boucle et les autres requêtes continuent", async () => {
    let battements = 0;
    const minuterie = setInterval(() => (battements += 1), 50);
    const voisine = new SessionCalcul();
    const debut = Date.now();
    const [r, autre] = await Promise.all([
      // Thread started first: on a loaded machine its start alone can outlast the 300 ms, and the batch would then stop before the regex.
      avecFilCalcul(async (fil) => {
        await fil.un(SIMPLE, { kind: "file" }, Buffer.from("aa"));
        return fil.lot(CATASTROPHE, ["a.txt"], [TEXTE], 10, Date.now() + 300);
      }),
      voisine.un(SIMPLE, { kind: "file" }, Buffer.from("aa")),
    ]);
    clearInterval(minuterie);
    expect(r).toBeNull();
    expect(autre).toEqual({ n: 2, echantillons: [[1, "aa", "bb"]], nouveau: "bb" });
    expect(Date.now() - debut).toBeLessThan(10_000);
    expect(battements).toBeGreaterThan(5);
    await expect(
      avecFilCalcul((fil) => fil.un(CATASTROPHE, { kind: "file" }, TEXTE, 300)),
    ).rejects.toBeInstanceOf(DelaiCalcul);
    expect(await voisine.un(SIMPLE, { kind: "file" }, Buffer.from("aa"))).toEqual({
      n: 2,
      echantillons: [[1, "aa", "bb"]],
      nouveau: "bb",
    });
    await voisine.fermer();
  }, 30_000);
});

describe("texte d'un .docx dans le thread", () => {
  it("refus de python-docx rendu en 422, comme sur place", async () => {
    await expect(avecFilCalcul((fil) => fil.docx(Buffer.from("pas un zip")))).rejects.toMatchObject({
      statusCode: 422,
      detail: "Lecture .docx impossible : File is not a zip file",
    });
  }, 30_000);
});

describe("quota du compte", () => {
  it("surcharge inconnue (core injoignable) : 503 plutôt que le quota global", async () => {
    await expect(
      quotaMb({ ...RAPPEL_ABSENT, quotaCompte: () => Promise.resolve(undefined) }, 7),
    ).rejects.toMatchObject({
      statusCode: 503,
      detail: "Quota du compte indisponible (core injoignable)",
    });
    expect(await quotaMb({ ...RAPPEL_ABSENT, quotaCompte: () => Promise.resolve(250) }, 7)).toBe(250);
  });
});

describe("balayage des envois abandonnés", () => {
  it("un passage au démarrage, journal du nombre retiré, arrêt sur le signal ; une panne n'arrête pas la boucle", async () => {
    const lignes: string[] = [];
    const journal = new Journal({ niveau: "debug", sortie: (l) => lignes.push(l) });
    const arret = new AbortController();
    let appels = 0;
    const parts = (balayer: () => Promise<number>) => [{ quoi: "tmp d'upload abandonnés", balayer }];
    const boucle = boucleBalayage(
      journal,
      arret.signal,
      parts(async () => {
        appels += 1;
        return 3;
      }),
    );
    await new Promise((f) => setTimeout(f, 20));
    arret.abort();
    await boucle;
    expect(appels).toBe(1);
    expect(lignes.join("\n")).toContain("3 tmp d'upload abandonnés supprimés");
    const arret2 = new AbortController();
    const boucle2 = boucleBalayage(journal, arret2.signal, [
      ...parts(() => Promise.reject(new Error("docker absent"))),
      { quoi: "verrous d'écriture périmés", balayer: async () => 2 },
    ]);
    await new Promise((f) => setTimeout(f, 20));
    arret2.abort();
    await boucle2;
    expect(lignes.join("\n")).toContain("balayage des tmp d'upload abandonnés échoué : docker absent");
    expect(lignes.join("\n")).toContain("2 verrous d'écriture périmés supprimés");
  });

  it.skipIf(!existsSync("/proc/locks"))(
    "verrous d'écriture : ceux du dossier des bacs de plus de 24 h retirés par l'hôte, les récents gardés",
    async () => {
      const bacs = mkdtempSync(path.join(tmpdir(), "elpis-balayage-hote-"));
      try {
        vi.stubEnv("APP_SANDBOX_DIR", bacs);
        mkdirSync(path.join(bacs, ".write_locks"));
        const [vieux, recent] = ["a", "b"].map((n) => path.join(bacs, ".write_locks", `${n}.lock`));
        for (const f of [vieux, recent]) writeFileSync(f as string, "");
        const t = Date.now() / 1000 - 2 * 86_400;
        utimesSync(vieux as string, t, t);
        const verrous = BALAYAGES.find((b) => b.quoi === "verrous d'écriture périmés");
        expect(await verrous?.balayer()).toBe(1);
        expect([existsSync(vieux as string), existsSync(recent as string)]).toEqual([false, true]);
      } finally {
        vi.unstubAllEnvs();
        rmSync(bacs, { recursive: true, force: true });
      }
    },
  );

  it("balayages de l'hôte : envois abandonnés, verrous d'écriture et cache des aperçus Office (plus par main)", () => {
    expect(BALAYAGES.map((b) => b.quoi)).toEqual([
      "tmp d'upload abandonnés",
      "verrous d'écriture périmés",
      "entrées du cache d'aperçus Office",
    ]);
  });
});

describe("arrêt des bacs à relancer au démarrage", () => {
  it("noms journalisés ; rien à dire : silence ; échec avalé", async () => {
    const lignes: string[] = [];
    const journal = new Journal({ niveau: "debug", sortie: (l) => lignes.push(l) });
    await arreterPerimesAuDemarrage(journal, async () => ["elpis-sb-a", "elpis-sb-b"]);
    expect(lignes.join("\n")).toContain("2 bac(s) à relancer arrêté(s) : elpis-sb-a, elpis-sb-b");
    lignes.length = 0;
    await arreterPerimesAuDemarrage(journal, async () => []);
    expect(lignes).toEqual([]);
    await expect(
      arreterPerimesAuDemarrage(journal, () => Promise.reject(new Error("docker absent"))),
    ).resolves.toBeUndefined();
    expect(lignes.join("\n")).toContain("arrêt des bacs à relancer échoué : docker absent");
  });
});
