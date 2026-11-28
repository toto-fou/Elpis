// SPDX-License-Identifier: MIT
/** packages/security/test/chiffrement.test.ts — Fernet et clé maître rejouent `cryptography` et encryption.py. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { urlsafeB64Decode } from "../src/base64";
import {
  cleFernetPresente,
  coerceToFernetKey,
  configurerChiffrement,
  decryptStrict,
  deriveFernetKey,
  EncryptionUnavailable,
  encryptFromParts,
  encryptionKeyPath,
  Fernet,
  InvalidToken,
} from "../src/chiffrement";
import type { SourceCle } from "../src/chiffrement";
import { attendu, essai, keyFromConfig, vecteurs } from "./aides";
import type { Resultat } from "./aides";

const dossiers: string[] = [];

function dossierTemporaire(): string {
  const d = mkdtempSync(join(tmpdir(), "elpis-securite-"));
  dossiers.push(d);
  return d;
}

afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

/** Asserts the master key the read-only lookup resolves for `source` (`null`: none), through the public functions. */
function expectReadKey(source: SourceCle, key: string | null): void {
  configurerChiffrement(source);
  expect(cleFernetPresente()).toBe(key !== null);
  if (key === null) expect(() => decryptStrict("gAAAAA")).toThrow(EncryptionUnavailable);
  else expect(decryptStrict(new Fernet(key).encrypt(Buffer.from("probe")))).toBe("probe");
}

describe("encryption not configured", () => {
  it("decryptStrict and cleFernetPresente refuse until the key source is set", () => {
    expect(() => decryptStrict("x")).toThrow(/non configuré/);
    expect(() => cleFernetPresente()).toThrow(/non configuré/);
  });
});

describe("vecteurs Fernet de cryptography (IV et heure imposés)", () => {
  for (const [i, cas] of vecteurs.fernet.jetons.entries()) {
    it(`${i} : ${cas.clair_hex.length / 2} octets, heure ${cas.heure}`, () => {
      const clair = Buffer.from(cas.clair_hex, "hex");
      expect(encryptFromParts(cas.cle, clair, BigInt(cas.heure), Buffer.from(cas.iv, "hex"))).toBe(cas.jeton);
      expect(new Fernet(cas.cle).decrypt(cas.jeton).toString("hex")).toBe(cas.clair_hex);
    });
  }
});

/** Retired at the Fernet level: Python split an undecodable token between `InvalidToken` and a `ValueError` for non-ASCII text; the decoder has one refusal, so the class refuses it as `InvalidToken` too (the module result is unchanged). */
const FERNET_LEVEL_RETIRED: ReadonlyMap<string, Resultat> = new Map([
  ["non_ascii", { erreur: "InvalidToken" }],
]);

describe("altered tokens: the same refusals as Python at the Fernet level", () => {
  it("each retired row names a recorded case", () => {
    for (const nom of FERNET_LEVEL_RETIRED.keys())
      expect(vecteurs.fernet.alteres.some((c) => c.nom === nom)).toBe(true);
  });

  for (const cas of vecteurs.fernet.alteres) {
    it(cas.nom, () => {
      expect(essai(() => new Fernet(cas.cle).decrypt(cas.jeton).toString("hex"))).toEqual(
        FERNET_LEVEL_RETIRED.get(cas.nom) ?? attendu(cas),
      );
    });
  }
});

describe("durée de vie (decrypt_at_time)", () => {
  it("retired: the row without a ttl (the signature of decryptAtTime requires one)", () => {
    expect(vecteurs.fernet.ttl.filter((c) => c.ttl === null).map((c) => c.nom)).toEqual(["ttl_absent"]);
  });

  for (const cas of vecteurs.fernet.ttl) {
    if (cas.ttl === null) continue;
    const ttl = BigInt(cas.ttl);
    it(cas.nom, () => {
      const obtenu = essai(() =>
        new Fernet(cas.cle).decryptAtTime(cas.jeton, ttl, BigInt(cas.maintenant)).toString("hex"),
      );
      expect(obtenu).toEqual(attendu(cas));
    });
  }

  it("decrypt sans ttl ne regarde pas l'heure ; avec ttl, elle compte", () => {
    const cle = Fernet.generateKey();
    const ancien = new Fernet(cle).encryptAtTime(Buffer.from("x"), 1000);
    expect(new Fernet(cle).decrypt(ancien).toString()).toBe("x");
    expect(() => new Fernet(cle).decrypt(ancien, 60)).toThrow(InvalidToken);
    const futur = new Fernet(cle).encryptAtTime(Buffer.from("y"), Math.floor(Date.now() / 1000) + 3600);
    expect(() => new Fernet(cle).decrypt(futur, 7200)).toThrow(InvalidToken);
    expect(new Fernet(cle).decrypt(new Fernet(cle).encrypt(Buffer.from("z")), 60).toString()).toBe("z");
  });

  it("refuses a time outside 0..2^64-1 or not whole, and an IV that is not 16 bytes (RangeError)", () => {
    const f = new Fernet(Fernet.generateKey());
    expect(essai(() => f.encryptAtTime(Buffer.from("x"), -1))).toEqual({ erreur: "RangeError" });
    expect(essai(() => f.encryptAtTime(Buffer.from("x"), 2n ** 64n))).toEqual({ erreur: "RangeError" });
    expect(essai(() => f.encryptAtTime(Buffer.from("x"), 1.5))).toEqual({ erreur: "RangeError" });
    expect(essai(() => encryptFromParts(Fernet.generateKey(), Buffer.from("x"), 0, Buffer.alloc(8)))).toEqual(
      { erreur: "RangeError" },
    );
  });
});

describe("clés : dérivation et acceptation telle quelle", () => {
  for (const [i, cas] of vecteurs.fernet.derivation.entries()) {
    it(`dérive ${i} ${JSON.stringify(cas.entree).slice(0, 30)}`, () => {
      expect(essai(() => deriveFernetKey(cas.entree))).toEqual(attendu(cas));
    });
  }

  for (const [i, cas] of vecteurs.fernet.coercition.entries()) {
    it(`accepte ou dérive ${i} ${JSON.stringify(cas.entree).slice(0, 30)}`, () => {
      expect(essai(() => coerceToFernetKey(cas.entree))).toEqual(attendu(cas));
      if (cas.effective !== null) {
        expect(urlsafeB64Decode(coerceToFernetKey(cas.entree)).toString("hex")).toBe(cas.effective);
      }
    });
  }

  it("une clé générée fait 44 caractères base64url avec son `=`", () => {
    const cle = Fernet.generateKey();
    expect(cle).toMatch(/^[A-Za-z0-9_-]{43}=$/);
    expect(coerceToFernetKey(cle)).toBe(cle);
  });

  it("refuse une clé de mauvaise taille avec le message de cryptography", () => {
    expect(() => new Fernet("QUJD")).toThrow("Fernet key must be 32 url-safe base64-encoded bytes.");
    expect(() => new Fernet("A".repeat(43))).toThrow("Fernet key must be 32 url-safe base64-encoded bytes.");
    expect(() => new Fernet("clé")).toThrow("Fernet key must be 32 url-safe base64-encoded bytes.");
    expect(() => new Fernet("QUJD")).toThrow(RangeError);
  });
});

describe("chemin de la clé à côté de la base", () => {
  for (const cas of vecteurs.chemins_cle) {
    it(JSON.stringify(cas.entree), () => {
      expect(encryptionKeyPath(cas.entree)).toBe(cas.sortie);
    });
  }
});

/** Écarts voulus : jamais de clé dérivée d'un non-texte. */
const REFUS_TS = new Set([
  "env_vide_config_entier",
  "config_vrai",
  "config_liste",
  "config_dict",
  "config_flottant",
]);

describe("key source: environment, config.json, key file (vectors of _load_or_create_key), read-only lookup", () => {
  it("chaque écart voulu désigne un vecteur existant", () => {
    const noms = new Set(vecteurs.source_cle.map((c) => c.nom));
    for (const nom of REFUS_TS) expect(noms.has(nom)).toBe(true);
  });

  for (const cas of vecteurs.source_cle) {
    it(cas.nom, () => {
      const fichierCle = join(dossierTemporaire(), "base", ".encryption_key");
      if (cas.fichier === "$parent_fichier") {
        writeFileSync(dirname(fichierCle), "un fichier, pas un dossier");
      } else if (cas.fichier !== null) {
        mkdirSync(dirname(fichierCle), { recursive: true });
        writeFileSync(fichierCle, cas.fichier_octets ? Buffer.from(cas.fichier, "hex") : cas.fichier);
      }
      const avant = existsSync(fichierCle) ? readFileSync(fichierCle) : null;
      const source: SourceCle = {
        cleEnv: cas.env,
        ...(cas.config === "$absent" ? {} : { cleConfig: keyFromConfig(cas.config) }),
        fichierCle,
      };
      expectReadKey(source, REFUS_TS.has(cas.nom) || cas.genere ? null : (cas.cle ?? null));
      expect(existsSync(fichierCle) ? readFileSync(fichierCle) : null).toEqual(avant);
    });
  }
});

describe("fichier de clé existant : jamais régénéré ni remplacé", () => {
  it.skipIf(process.getuid?.() === 0)("unreadable (chmod 000): no key, file intact", () => {
    const fichierCle = join(dossierTemporaire(), ".encryption_key");
    const cle = Fernet.generateKey();
    writeFileSync(fichierCle, cle, { mode: 0o600 });
    chmodSync(fichierCle, 0o000);
    try {
      expectReadKey({ fichierCle }, null);
    } finally {
      chmodSync(fichierCle, 0o600);
    }
    expect(readFileSync(fichierCle, "utf-8")).toBe(cle);
    expect(readdirSync(dirname(fichierCle))).toEqual([".encryption_key"]);
  });

  it("a relative path gives no key (it would depend on the working folder), unless the environment gives the key", () => {
    expectReadKey({ fichierCle: "user_db/.encryption_key" }, null);
    expectReadKey({ cleEnv: "k", fichierCle: "relatif" }, deriveFernetKey("k"));
  });

  it("a config.json key that is not text gives no key instead of one derived from its str()", () => {
    const fichierCle = join(dossierTemporaire(), ".encryption_key");
    for (const valeur of [12345, 2.0, true, ["a"], { k: "v" }]) {
      expectReadKey({ cleConfig: keyFromConfig(valeur), fichierCle }, null);
    }
    expect(existsSync(fichierCle)).toBe(false);
    expectReadKey({ cleEnv: "k", cleConfig: keyFromConfig(12345), fichierCle }, deriveFernetKey("k"));
    expectReadKey({ cleConfig: " k ", fichierCle }, deriveFernetKey("k"));
  });

  it("two generated keys differ", () => {
    expect(Fernet.generateKey()).not.toBe(Fernet.generateKey());
  });
});
