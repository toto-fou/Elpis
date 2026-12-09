// SPDX-License-Identifier: MIT
/** apps/core/test/ops/zip-disque.test.ts — archive writer: small members in one call, data that does not compress stored (judged on a sample), member names in their own memory, progress and abort, a failed write fatal. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as NodeZlib from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DateHeureZip } from "@elpis/common";

import { estErreurOs } from "../../src/ops/erreurs-os";
import { EcrivainZip, LecteurZip } from "../../src/ops/zip-disque";

const deflates = vi.hoisted(() => ({ tailles: [] as number[] }));

vi.mock("node:zlib", async (orig) => {
  const reel = await orig<typeof NodeZlib>();
  return {
    ...reel,
    deflateRawSync: (b: Buffer, o?: object) => {
      deflates.tailles.push(b.length);
      return reel.deflateRawSync(b, o);
    },
  };
});

const DATE: DateHeureZip = [2024, 5, 6, 7, 8, 10];
const STOCKE = 0;
const DEFLATE = 8;

let R: string;
let chemin: string;

beforeEach(() => {
  R = mkdtempSync(join(tmpdir(), "elpis-zip-"));
  chemin = join(R, "a.zip");
  writeFileSync(chemin, "");
});

afterEach(() => {
  rmSync(R, { recursive: true, force: true });
});

/** Text that deflates well, of `n` bytes. */
const texte = (n: number): Buffer =>
  Buffer.from("ligne de journal, toujours la même\n".repeat(Math.ceil(n / 35))).subarray(0, n);

/** Each member as written: its method and whether its content reads back identical. */
async function relire(attendus: Record<string, Buffer>): Promise<Record<string, [number, boolean]>> {
  const zf = await LecteurZip.ouvrir(chemin);
  try {
    const vus: Record<string, [number, boolean]> = {};
    for (const m of zf.membres)
      vus[m.nom] = [m.methode, (await zf.lire(m)).equals(attendus[m.nom] as Buffer)];
    return vus;
  } finally {
    await zf.fermer();
  }
}

describe("members", () => {
  it("small and large, compressible or not: deflated when it pays, stored otherwise, all read back", async () => {
    const contenus: Record<string, Buffer> = {
      "vide.txt": Buffer.alloc(0),
      "petit.txt": texte(4096),
      "petit.bin": randomBytes(4096),
      "gros.txt": texte(3 * 1024 * 1024),
      "gros.bin": randomBytes(3 * 1024 * 1024),
    };
    const zip = await EcrivainZip.ouvrir(chemin);
    for (const [nom, c] of Object.entries(contenus)) {
      // Large members arrive in 1 MiB chunks, as files are read.
      const morceaux = [];
      for (let i = 0; i < c.length; i += 1 << 20) morceaux.push(c.subarray(i, i + (1 << 20)));
      await zip.ajouterFlux({ nom, dateHeure: DATE, tailleAnnoncee: c.length }, morceaux);
    }
    await zip.fermer();
    expect(await relire(contenus)).toEqual({
      "vide.txt": [STOCKE, true],
      "petit.txt": [DEFLATE, true],
      "petit.bin": [STOCKE, true],
      "gros.txt": [DEFLATE, true],
      "gros.bin": [STOCKE, true],
    });
  });

  it("a small member that does not compress is judged on its first 64 KiB, never deflated whole", async () => {
    const contenu = randomBytes(512 * 1024);
    const zip = await EcrivainZip.ouvrir(chemin);
    deflates.tailles = [];
    await zip.ajouterFlux({ nom: "moyen.bin", dateHeure: DATE }, [contenu]);
    await zip.fermer();
    expect([deflates.tailles, await relire({ "moyen.bin": contenu })]).toEqual([
      [64 * 1024],
      { "moyen.bin": [STOCKE, true] },
    ]);
  });

  it("member names use their own memory, never a slice of Buffer's shared pool", async () => {
    const zip = await EcrivainZip.ouvrir(chemin);
    for (let i = 0; i < 50; i++) await zip.ajouterFlux({ nom: `d/f${i}.txt`, dateHeure: DATE }, [texte(100)]);
    const ecrits = (zip as unknown as { ecrits: { nom: Buffer }[] }).ecrits;
    expect(ecrits.every((e) => e.nom.buffer.byteLength === e.nom.byteLength)).toBe(true);
    await zip.fermer();
  });
});

describe("progress and abort", () => {
  it("counts the bytes taken in and reports each chunk", async () => {
    let appels = 0;
    const zip = await EcrivainZip.ouvrir(chemin, { progres: () => void appels++ });
    await zip.ajouterFlux({ nom: "a", dateHeure: DATE }, [texte(10), texte(20)]);
    await zip.ajouterFlux({ nom: "b", dateHeure: DATE }, [texte(5)]);
    expect([zip.octetsLus, appels]).toEqual([35, 3]);
    await zip.fermer();
  });

  it("an abort stops the member being written and is thrown", async () => {
    const arret = new AbortController();
    const zip = await EcrivainZip.ouvrir(chemin, { signal: arret.signal });
    async function* source(): AsyncGenerator<Buffer> {
      yield texte(2 * 1024 * 1024);
      arret.abort();
      yield texte(10);
    }
    await expect(zip.ajouterFlux({ nom: "a", dateHeure: DATE }, source())).rejects.toMatchObject({
      name: "AbortError",
    });
    await zip.abandonner();
  });
});

describe("a failed write", () => {
  it("is not an unreadable file: the member, the next ones and the close all fail with it", async () => {
    const zip = await EcrivainZip.ouvrir(chemin);
    await zip.ajouterFlux({ nom: "a", dateHeure: DATE }, [texte(100)]);
    const fichier = (zip as unknown as { fichier: { write: () => Promise<never> } }).fichier;
    fichier.write = () =>
      Promise.reject(Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }));
    const erreur = await zip
      .ajouterFlux({ nom: "b", dateHeure: DATE }, [texte(1 << 20), texte(1 << 20)])
      .catch((e: unknown) => e);
    expect([
      erreur instanceof Error && erreur.message,
      estErreurOs(erreur),
      (erreur as Error).cause instanceof Error && estErreurOs((erreur as Error).cause),
    ]).toEqual(["archive write failed: ENOSPC: no space left on device, write", false, true]);
    await expect(zip.ajouterFlux({ nom: "c", dateHeure: DATE }, [texte(10)])).rejects.toBe(erreur);
    await expect(zip.fermer()).rejects.toBe(erreur);
  });
});
