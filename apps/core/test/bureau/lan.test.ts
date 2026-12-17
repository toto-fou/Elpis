// SPDX-License-Identifier: MIT
/** apps/core/test/bureau/lan.test.ts — the server side's pure desktop functions replayed on the Python vectors: Pillow's dHash signature, cropping, accessibility ⊕ vision merge, application names and the installers byte for byte. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { bestEffort } from "@elpis/common";
import { FlottantPy, pyJsonDumps, pyJsonLoads } from "@elpis/common/legacy";
import pngjs from "pngjs";
import { describe, expect, it } from "vitest";

import {
  actionHint,
  b64decodePy,
  cropForRegion,
  elementImportance,
  frameSig,
  installPs1,
  installSh,
  iou,
  mergeElements,
  normAppName,
  POWERSHELL_INSTALLER_TEMPLATE,
  resolveAppTarget,
  SHELL_INSTALLER_TEMPLATE,
  stripDataUrl,
} from "../../src/bureau";

type Issue = { valeur: string } | { erreur: string };

/** Seul écart voulu des installeurs (E35) : sondes HTTPS en GET au lieu de HEAD (405 côté app). */
function sondesEnGetVecteur(texte: string): string {
  return texte.split('--head "').join('-o /dev/null "').split("-Method Head -Uri").join("-Method Get -Uri");
}

const V = pyJsonLoads(
  readFileSync(new URL("../vecteurs/bureau-lan.json", import.meta.url), "utf-8"),
) as Record<string, unknown[][]>;
const octets = (b64: unknown): Uint8Array => new Uint8Array(Buffer.from(String(b64), "base64"));
const nombre = (v: unknown): number => (v instanceof FlottantPy ? v.valeur : Number(v));

/** Résultat sérialisé comme `json.dumps(…, ensure_ascii=False)`, ou la seule présence d'une erreur. */
function issue(f: () => unknown): Issue {
  try {
    return { valeur: pyJsonDumps(f(), { ensureAscii: false }) };
  } catch (e) {
    return { erreur: (e as Error).name };
  }
}

/** Décodeurs JPEG différents (jpeg-js, libjpeg-turbo de Pillow) : quelques niveaux d'écart par canal. */
const ECART_JPEG = 8;

const sansType = (i: unknown): unknown => ("erreur" in (i as object) ? { erreur: true } : i);

/** Pixels RVBA d'un PNG (largeur, hauteur, sha256), comme `convert("RGBA").tobytes()`. */
function pixels(png: Uint8Array): [number, number, string] {
  const p = pngjs.PNG.sync.read(Buffer.from(png));
  return [p.width, p.height, createHash("sha256").update(p.data).digest("hex")];
}

describe("bureau (LAN) : images de l'agent", () => {
  it("signature dHash 64 bits identique à Pillow (convert L, resize bicubique 9×8)", async () => {
    const images = new Map(V["images"]!.map(([nom, b64]) => [nom as string, b64]));
    for (const [nom, attendu] of V["signatures"]!)
      expect(await frameSig(octets(images.get(nom as string))), String(nom)).toBe(attendu);
  });

  it("recadrage pour l'OCR : mêmes pixels que Pillow, capture d'origine si la zone est trop petite ou illisible", async () => {
    const images = new Map(V["images"]!.map(([nom, b64]) => [nom as string, b64]));
    for (const [nom, boite, attendu] of V["recadrages"]!) {
      const source = octets(images.get(nom as string));
      const sortie = await cropForRegion(source, boite as unknown[]);
      const message = `${String(nom)} ${JSON.stringify(boite)}`;
      if (Array.isArray(attendu) && String(attendu[2]).startsWith("rgba:")) {
        const p = pngjs.PNG.sync.read(Buffer.from(sortie));
        const ref = Buffer.from(String(attendu[2]).slice(5), "base64");
        expect([p.width, p.height], message).toEqual([attendu[0], attendu[1]]);
        expect(Math.max(...p.data.map((x, i) => Math.abs(x - (ref[i] ?? 0)))), message).toBeLessThanOrEqual(
          ECART_JPEG,
        );
        continue;
      }
      const vu =
        Buffer.compare(Buffer.from(sortie), Buffer.from(source)) === 0 ? "identique" : pixels(sortie);
      expect(vu, message).toEqual(attendu);
    }
  });

  it("Python's base64: characters outside the alphabet ignored", () => {
    for (const [s, tolerant] of V["base64"]!) {
      const enc = (f: () => Uint8Array): unknown => {
        const sortie = bestEffort("[test] base64 decode", f);
        return sortie === undefined ? { erreur: true } : { valeur: Buffer.from(sortie).toString("base64") };
      };
      expect(
        enc(() => b64decodePy(s as string)),
        JSON.stringify(s),
      ).toEqual(sansType(tolerant));
    }
    for (const [s, attendu] of V["data_urls"]!) expect(stripDataUrl(s as string)).toBe(attendu);
  });
});

describe("bureau (LAN) : fusion des éléments", () => {
  it("a11y ⊕ vision : boîtes, centres, indices d'action, libellés fabriqués, erreurs de type", () => {
    for (const [a, v, attendu] of V["fusions"]!)
      expect(sansType(issue(() => mergeElements(a, v as unknown[]))), JSON.stringify([a, v])).toEqual(
        sansType(attendu),
      );
  });

  it("indice d'action, IoU, importance", () => {
    for (const [r, p, attendu] of V["indices"]!)
      expect(sansType(issue(() => actionHint(r, p))), JSON.stringify([r, p])).toEqual(sansType(attendu));
    for (const [a, b, attendu] of V["ious"]!) expect(iou(a as number[], b as number[])).toBe(nombre(attendu));
    for (const [e, attendu] of V["importances"]!)
      expect(sansType(issue(() => elementImportance(e))), JSON.stringify(e)).toEqual(sansType(attendu));
  });
});

describe("bureau (LAN) : noms", () => {
  it("applications amicales → cible lançable (Windows seulement), nom normalisé", () => {
    for (const [a, o, cible, norme] of V["applis"]!) {
      expect(
        issue(() => resolveAppTarget(a, o as string)),
        JSON.stringify([a, o]),
      ).toEqual(cible);
      expect(
        issue(() => normAppName(a)),
        JSON.stringify(a),
      ).toEqual(norme);
    }
  });
});

describe("bureau (LAN) : scripts servis à l'octet près", () => {
  it("install.sh et install.ps1 identiques au Python ; le .ps1 reste 100 % ASCII", () => {
    for (const [base, sh, ps1] of V["installeurs"]!) {
      const b = (gabarit: string): string => gabarit.replaceAll("__BASE__", () => String(base));
      expect(b(SHELL_INSTALLER_TEMPLATE), String(base)).toBe(sh);
      expect(b(POWERSHELL_INSTALLER_TEMPLATE), String(base)).toBe(ps1);
      expect(installSh(base as string), String(base)).toBe(sondesEnGetVecteur(String(sh)));
      expect(installPs1(base as string), String(base)).toBe(sondesEnGetVecteur(String(ps1)));
      expect(installSh(base as string)).not.toMatch(/--head|-Method Head/);
      expect(installPs1(base as string)).not.toMatch(/--head|-Method Head/);
      expect(/^[\p{ASCII}]*$/u.test(installPs1(base as string))).toBe(true);
    }
  });
});
