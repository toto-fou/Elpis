// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/vecteurs.test.ts — vecteurs du vrai Python (migration-kit/vecteurs/fichiers.py) : chemins du bac, historique, verrou, client de l'agent, relais Git, écritures de l'éditeur. */
import { readFileSync } from "node:fs";

import { HttpError, pyJsonLoads } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { ErreurCheminBac, feuilleCourte, lexicalRel, stripWorkPrefix, toContainer } from "@elpis/security";
import { amont, RelayRefused } from "@elpis/sandbox/shared";
import { afterEach, describe, expect, it } from "vitest";

import {
  AgentError,
  base64Strict,
  bilanArchive,
  decalagesEntre,
  entreeValide,
  lignesNdjson,
  parseFrame,
  relSous,
  tramesArchive,
} from "../../src/files/agent";
import { archiveDoneSchema, archiveItemSchema } from "../../src/files/agent-frames-schema";
import { agentHttp, validateRelPath } from "../../src/files/ecritures";
import { MAX_FILE, MAX_VERSIONS, normRel, shaOf, SOURCES } from "../../src/files/historique";
import { basicAuth, commandesPush, longueurPktLine, montrer } from "../../src/files/relais-git";
import { lockName } from "../../src/files/verrou-ecriture";

interface Vecteurs {
  chemins: {
    strip_work_prefix: [string, string][];
    to_container: [string, string][];
    lexical_rel: { base: string; chemin: string | null; allow_root: boolean; tilde: boolean; sortie: Dict }[];
    short_leaf: { nom: string; max: number; sortie: string }[];
  };
  historique: {
    norm_rel: [string | null, string][];
    lock_name: [string, string][];
    sha_of: [string, string][];
    max_file: number;
    max_versions: number;
    sources: string[];
  };
  agent: {
    rel_sous: [unknown, string, boolean][];
    entree_valide: { entree: Dict; max: number; sortie: Dict }[];
    bilan: { entree: Dict; sortie: Dict }[];
    lignes: { blocs: string[]; maxi: number; ligne_max: number; sortie: Dict }[];
    trames: { blocs: string[]; maxi: number; sortie: Dict }[];
    base64: [string, string | null][];
    decalages: { tz: string; maintenant: number; sortie: unknown }[];
  };
  relais: {
    amont: { url: string }[];
    basic_auth: [string, string, string][];
    montrer: [string, string, string][];
    hex4: [string, number | null][];
    commandes_push: { blocs: string[]; permises: string[]; sortie: Dict }[];
  };
  ecritures: { agent_http: [string, number, unknown][]; validate_rel_path: [string, Dict][] };
}

const V = pyJsonLoads(
  readFileSync(new URL("./vecteurs/fichiers.json", import.meta.url), "utf-8"),
) as Vecteurs;

const hex = (h: string): Buffer => Buffer.from(h, "hex");

/** pkt-line lengths retired by the rule "forms read only through Python's int(x, 16)" (blanks, sign, `0x`, `_`): git reads four hex digits and nothing else, the push is refused as malformed (a length written ` 05a` too). */
const PKT_RETIREES = new Set([
  "30783161",
  "20316120",
  "315f3030",
  "2d303031",
  "2b303031",
  "0931610a",
  "30785f31",
  "30583146",
]);

async function* blocs(liste: string[]): AsyncGenerator<Buffer> {
  for (const h of liste) yield hex(h);
}

/** Valeurs relues par pyJsonLoads : entiers sûrs en `number`, flottants entiers en FlottantPy ; comparaison par JSON Python. */
function egal(a: unknown, b: unknown, floatAsInteger = false): void {
  const norme = (x: unknown): string => {
    const texte = JSON.stringify(x, (_k, v: unknown) => (typeof v === "bigint" ? `${v}n` : v));
    // The agent reader reads `1.0` as the number 1; the vector still spells the old float wrapper.
    return floatAsInteger ? texte.replace(/(\d)\.0(?!\d)/g, "$1") : texte;
  };
  expect(norme(a)).toBe(norme(b));
}

/** Python quoted the path with repr (`'x'`); the native message quotes it as JSON (`"x"`): the recorded message in that spelling. */
const pathQuotedAsJson = (sortie: Dict): Dict =>
  typeof sortie["message"] === "string"
    ? {
        ...sortie,
        message: sortie["message"].replace(/: '(.*)'$/su, (_m, p: string) => `: ${JSON.stringify(p)}`),
      }
    : sortie;

describe("chemins du bac (paths.py)", () => {
  it("strip_work_prefix, to_container", () => {
    for (const [e, s] of V.chemins.strip_work_prefix) expect(stripWorkPrefix(e), e).toBe(s);
    for (const [e, s] of V.chemins.to_container) expect(toContainer(e), e).toBe(s);
  });

  it("lexical_rel : relatif ou SandboxPathError, même message", () => {
    for (const c of V.chemins.lexical_rel) {
      let sortie: Dict;
      try {
        sortie = { rel: lexicalRel(c.base, c.chemin, { allowRoot: c.allow_root, tilde: c.tilde }) };
      } catch (e) {
        if (!(e instanceof ErreurCheminBac)) throw e;
        sortie = { erreur: e.name, message: e.message };
      }
      expect(sortie, JSON.stringify(c)).toEqual(pathQuotedAsJson(c.sortie));
    }
  });

  it("_short_leaf", () => {
    for (const c of V.chemins.short_leaf) expect(feuilleCourte(c.nom, c.max)).toBe(c.sortie);
  });
});

describe("historique et verrou d'écriture (file_history.py, file_lock.py)", () => {
  it("norm_rel, lock_name, sha_of, constantes", () => {
    for (const [e, s] of V.historique.norm_rel) expect(normRel(e), String(e)).toBe(s);
    for (const [e, s] of V.historique.lock_name) expect(lockName(e), e).toBe(s);
    for (const [e, s] of V.historique.sha_of) expect(shaOf(hex(e))).toBe(s);
    expect([MAX_FILE, MAX_VERSIONS, [...SOURCES]]).toEqual([
      V.historique.max_file,
      V.historique.max_versions,
      V.historique.sources,
    ]);
  });
});

describe("client de l'agent (agent_client.py)", () => {
  const tz = process.env["TZ"];
  afterEach(() => {
    if (tz === undefined) delete process.env["TZ"];
    else process.env["TZ"] = tz;
  });

  function essayer(f: () => unknown): Dict {
    try {
      return { ok: f() };
    } catch (e) {
      if (!(e instanceof AgentError)) throw e;
      return { code: e.code, message: e.message };
    }
  }

  /** A recorded entry as the agent writes it since its integers that can pass 2^53 travel as decimal text: numeric `size` and `mtime_ns` written as their digits. */
  const wireForm = (entry: Dict): Dict => {
    const out: Dict = { ...entry };
    for (const k of ["size", "mtime_ns"])
      if (typeof out[k] === "number" || typeof out[k] === "bigint") out[k] = String(out[k]);
    return out;
  };

  // The Python client defaulted absent fields; the TS schemas require them (the agent always sends them), so each vector is completed with those defaults before it is parsed.
  it("_rel_sous, _entree_valide, _bilan", () => {
    for (const [p, b, s] of V.agent.rel_sous) expect(relSous(p, b), String(p)).toBe(s);
    for (const c of V.agent.entree_valide) {
      const expected = "ok" in c.sortie ? { ok: wireForm(c.sortie["ok"] as Dict) } : c.sortie;
      const actual = essayer(() => {
        const f = parseFrame(
          archiveItemSchema,
          wireForm({ size: 0, mtime_ns: 0, mode: 0, ...c.entree }),
          "trame JSON invalide",
        );
        if (!("entry" in f)) throw new Error("not an entry");
        return entreeValide(f, c.max);
      });
      // A refusal is compared by code: its text is the one of the frame schema or of the bounds check.
      if ("code" in expected) expect(actual["code"]).toBe(expected["code"]);
      else egal(actual, expected);
    }
    // Vectors 1 to 3 pin the Python client's tolerance of values the agent cannot send (negative count, boolean, text instead of a list, malformed skipped items): the schema refuses them. The bounds on skipped items are pinned in characterization-frames.test.ts (`archive/long-skipped-list-is-truncated`, `end/skipped-text-bounds`).
    V.agent.bilan.forEach((c, i) => {
      const completed = {
        files: 0,
        dirs: 0,
        bytes: 0,
        omitted: 0,
        truncated: false,
        skipped: [],
        ...c.entree,
      };
      if (i >= 1) {
        expect(() => parseFrame(archiveDoneSchema, completed, "x")).toThrow(AgentError);
        return;
      }
      egal(bilanArchive(parseFrame(archiveDoneSchema, completed, "x")), c.sortie);
    });
  });

  // A JSON number in a line reads as JSON.parse reads it (a long integer rounded): the agent writes its integers that can pass 2^53 as decimal text.
  it("_lignes: bounded NDJSON, keep-alive lines skipped, numbers read as JSON.parse reads them", async () => {
    const asJsonParse = (v: unknown): unknown =>
      JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? Number(x) : x)));
    for (const c of V.agent.lignes) {
      let sortie: Dict;
      try {
        const objets: Dict[] = [];
        for await (const o of lignesNdjson(blocs(c.blocs), c.maxi, c.ligne_max)) objets.push(o);
        sortie = { ok: objets };
      } catch (e) {
        if (!(e instanceof AgentError)) throw e;
        sortie = { code: e.code, message: e.message };
      }
      egal(sortie, asJsonParse(c.sortie), true);
    }
  });

  it("_trames : trames D/J bornées, découpées n'importe où", async () => {
    for (const c of V.agent.trames) {
      let sortie: Dict;
      try {
        const vues: [string, string][] = [];
        for await (const [g, corps] of tramesArchive(blocs(c.blocs), c.maxi))
          vues.push([g, corps.toString("hex")]);
        sortie = { ok: vues };
      } catch (e) {
        if (!(e instanceof AgentError)) throw e;
        sortie = { code: e.code, message: e.message };
      }
      egal(sortie, c.sortie);
    }
  });

  it("base64 strict (b64decode validate=True)", () => {
    for (const [s, h] of V.agent.base64) expect(base64Strict(s)?.toString("hex") ?? null, s).toBe(h);
  });

  it("décalages de l'heure locale de l'hôte pour les zip, fuseau par fuseau", () => {
    for (const c of V.agent.decalages) {
      process.env["TZ"] = c.tz;
      egal(decalagesEntre(315532800, c.maintenant + 2 * 365 * 86400), c.sortie);
    }
  });
});

describe("relais Git (git_relay.py)", () => {
  it("amont : base normalisée, dépôt, origine telle qu'écrite ; refus typés", () => {
    for (const c of V.relais.amont) {
      let sortie: Dict;
      try {
        sortie = { url: c.url, ok: amont(c.url) };
      } catch (e) {
        if (!(e instanceof RelayRefused)) throw e;
        sortie = { url: c.url, code: e.code, message: e.message };
      }
      expect(sortie).toEqual(c);
    }
  });

  it("basic_auth, _montrer, int(pkt-len, 16)", () => {
    for (const [u, t, s] of V.relais.basic_auth) expect(basicAuth(u, t)).toBe(s);
    for (const [url, base, s] of V.relais.montrer) expect(montrer(url, base), url).toBe(s);
    for (const [h, n] of V.relais.hex4)
      expect(longueurPktLine(hex(h)), h).toBe(PKT_RETIREES.has(h) ? null : n);
    expect(V.relais.hex4.filter(([h]) => PKT_RETIREES.has(h))).toHaveLength(PKT_RETIREES.size);
  });

  it("_commandes_push : refs permises seules, jamais de suppression, corps rendu tel quel", async () => {
    for (const c of V.relais.commandes_push) {
      let sortie: Dict;
      try {
        const morceaux: Buffer[] = [];
        for await (const b of await commandesPush(blocs(c.blocs), new Set(c.permises))) morceaux.push(b);
        sortie = { ok: Buffer.concat(morceaux).toString("hex") };
      } catch (e) {
        const r = e as { statut?: number; message: string };
        if (r.statut === undefined) throw e;
        sortie = { statut: r.statut, message: r.message };
      }
      const retiree = c.blocs.join("") === "20303561";
      expect(sortie, JSON.stringify(c.blocs)).toEqual(
        retiree ? { statut: 400, message: "Relais Git : push mal formé" } : c.sortie,
      );
    }
  });
});

describe("écritures de l'éditeur (exec_bridge.py)", () => {
  it("agent_http et _validate_rel_path", () => {
    for (const [code, statut, detail] of V.ecritures.agent_http) {
      const e = agentHttp(new AgentError(code, "m"), "Libellé");
      expect([e.statusCode, e.detail], code).toEqual([statut, detail]);
    }
    for (const [p, s] of V.ecritures.validate_rel_path) {
      let sortie: Dict;
      try {
        sortie = { ok: validateRelPath(p) };
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        sortie = { statut: e.statusCode, detail: e.detail };
      }
      expect(sortie, p).toEqual(s);
    }
  });
});
