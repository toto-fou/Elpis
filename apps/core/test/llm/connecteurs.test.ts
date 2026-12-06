// SPDX-License-Identifier: MIT
/** apps/core/test/llm/connecteurs.test.ts — connecteurs LLM : enregistrements (presets, liste blanche, vues sans clé, champs de création, cloud fermé par défaut aux comptes non admin ; clés dans le coffre) et magasin en base, SQLite et PostgreSQL. */
import "./environnement-fournisseurs";

import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { HttpError } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { schemaCorpsConnecteurPartage } from "@elpis/contracts";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerChiffrement, configurerCoffre } from "@elpis/security";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  allowedProviderTypes,
  bumpLastUsed,
  champsDeCreation,
  champsDeLimites,
  cloudProviderTypes,
  compteAdmin,
  createConnector,
  deleteSharedConnector,
  deleteUserConnector,
  getMeta,
  getSecretForUser,
  getSharedSecret,
  getUserSecret,
  listSharedConnectors,
  listUserConnectors,
  nettoyer,
  portConnecteurs,
  posOrNone,
  presetsPublics,
  PROVIDER_PRESETS,
  PROVIDER_TYPES,
  typesOuverts,
  updateSharedConnector,
  updateUserConnector,
  vueAvecCle,
  vuePublique,
} from "../../src/llm/connecteurs";
import { EngineUnavailable, resolveLlmTarget } from "../../src/llm/cible";
import { readLimits } from "../../src/llm/connector-row-schema";
import { installerConnecteurs } from "../../src/llm/ports";
import { ErreurSecret } from "../../src/secrets/erreurs";
import { listerSecrets } from "../../src/secrets/stockage";

type Dict = Record<string, unknown>;
type Issue = { valeur: unknown } | { http: [number, unknown] };

const V = JSON.parse(readFileSync(new URL("../vecteurs/llm-connecteurs.json", import.meta.url), "utf-8")) as {
  provider_types: string[];
  presets: Dict;
  presets_publics: Dict;
  cloud: string[];
  autorises: ({ config: unknown } & Issue)[];
  pos_or_none: ({ entree: unknown } & Issue)[];
  limits_of: ({ ligne: Dict } & Issue)[];
  publiques: ({ ligne: Dict } & Issue)[];
  avec_cle: ({ ligne: Dict } & Issue)[];
  nettoyages: ({ entree: string | null; n: number } & Issue)[];
  creations: ({ corps: unknown; admin: boolean; liste: unknown } & Issue)[];
  limites_admin: ({ corps: unknown } & Issue)[];
};

/** Connector queue limits, removed with Elpis's LLM queue: the recorded outcomes are read without them. */
const QUEUE_LIMITS: ReadonlySet<string> = new Set(["max_models", "max_concurrency"]);

/** A recorded outcome that was only the refusal of a queue limit: not replayed, the field is ignored. */
const isQueueLimitRefusal = (attendu: Issue): boolean =>
  "http" in attendu && /^max_(?:models|concurrency) /u.test(String(attendu.http[1]));

/** A recorded outcome without the queue limits. */
function withoutQueueLimits(attendu: Issue): Issue {
  if (!("valeur" in attendu)) return attendu;
  const v = attendu.valeur;
  if (v === null || typeof v !== "object" || Array.isArray(v)) return attendu;
  return { valeur: Object.fromEntries(Object.entries(v).filter(([k]) => !QUEUE_LIMITS.has(k))) };
}

/** Issue d'un appel : valeur, ou statut et détail HTTP. */
function issue(f: () => unknown): Issue {
  try {
    return { valeur: f() };
  } catch (e) {
    if (e instanceof HttpError) return { http: [e.statusCode, e.detail] };
    throw e;
  }
}

/** A body the console route reads: the shared connector schema accepts it (the field readers never see another). */
function routeBody(body: unknown): ReturnType<typeof schemaCorpsConnecteurPartage.parse> | null {
  const parsed = schemaCorpsConnecteurPartage.safeParse(body);
  return parsed.success ? parsed.data : null;
}

/** Runs `read` with `config` as the content of config.json (the allow-list is read from the file). */
function withConfig<T>(config: unknown, read: () => T): T {
  const dir = mkdtempSync(path.join(tmpdir(), "elpis-config-"));
  const file = path.join(dir, "config.json");
  writeFileSync(file, JSON.stringify(config));
  const restore = surchargerConfig({ CONFIG_JSON_PATH: file });
  invalidateConfigCache();
  try {
    return read();
  } finally {
    restore();
    invalidateConfigCache();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("enregistrements", () => {
  it("presets et types : mêmes valeurs, même ordre", () => {
    expect([...PROVIDER_TYPES]).toEqual(V.provider_types);
    expect(Object.keys(PROVIDER_PRESETS)).toEqual(Object.keys(V.presets));
    expect(PROVIDER_PRESETS).toEqual(V.presets);
    expect(presetsPublics()).toEqual(V.presets_publics);
    expect(cloudProviderTypes()).toEqual(V.cloud);
  });

  it.each(V.autorises.map((c, i) => [i, c] as const))("allowed_provider_types %i", (_i, c) => {
    const { config, ...attendu } = c;
    expect(
      issue(() => withConfig(config, () => allowedProviderTypes())),
      JSON.stringify(config),
    ).toEqual(attendu);
  });

  it("types ouverts : tous les cloud pour un administrateur, la liste blanche pour les autres", () => {
    const liste = { llm: { allowed_provider_types: ["mistral"] } };
    expect(withConfig({}, () => typesOuverts(true))).toEqual(V.cloud);
    expect(withConfig(liste, () => typesOuverts(true))).toEqual(V.cloud);
    expect(withConfig({}, () => typesOuverts(false))).toEqual([]);
    expect(withConfig(liste, () => typesOuverts(false))).toEqual(["mistral"]);
  });

  it("_pos_or_none et _limits_of", () => {
    for (const { entree, ...attendu } of V.pos_or_none)
      expect(
        issue(() => posOrNone(entree)),
        JSON.stringify(entree),
      ).toEqual(attendu);
    for (const { ligne, ...attendu } of V.limits_of)
      expect(
        issue(() => readLimits(ligne)),
        JSON.stringify(ligne),
      ).toEqual(withoutQueueLimits(attendu));
  });

  it("vues publique (sans clé) et avec clé : mêmes champs, même ordre, `key_error` en plus", () => {
    for (const { ligne, ...recorded } of V.publiques) {
      const attendu = withoutQueueLimits(recorded);
      const r = issue(() => vuePublique(ligne));
      expect(r).toEqual(attendu);
      if ("valeur" in r)
        expect(Object.keys(r.valeur as Dict)).toEqual(Object.keys((attendu as { valeur: Dict }).valeur));
      expect(JSON.stringify(r)).not.toContain('"api_key"');
    }
    for (const { ligne, ...recorded } of V.avec_cle) {
      const attendu = withoutQueueLimits(recorded);
      const r = issue(() => vueAvecCle(ligne));
      expect(r).toEqual(attendu);
      if ("valeur" in r)
        expect(Object.keys(r.valeur as Dict)).toEqual(Object.keys((attendu as { valeur: Dict }).valeur));
    }
  });

  it("_clean", () => {
    for (const { entree, n, ...attendu } of V.nettoyages)
      expect(
        issue(() => nettoyer(entree, n)),
        JSON.stringify({ entree, n }).slice(0, 80),
      ).toEqual(attendu);
  });

  const creations = V.creations
    .map((c, i) => [i, c] as const)
    .filter(([, { corps: _c, admin: _a, liste: _l, ...attendu }]) => !isQueueLimitRefusal(attendu));
  it.each(creations)("_resolve_create_fields %i", (_i, c) => {
    const { corps, admin, liste, ...attendu } = c;
    const config = liste === null ? {} : { llm: { allowed_provider_types: liste } };
    const body = routeBody(corps);
    if (body === null) throw new Error(`the route schema refuses ${JSON.stringify(corps)}`);
    const r = issue(() =>
      champsDeCreation(body, admin, () => withConfig(config, () => allowedProviderTypes())),
    );
    expect(r, JSON.stringify(corps).slice(0, 120)).toEqual(withoutQueueLimits(attendu));
  });

  it("_limit_fields", () => {
    for (const { corps, ...attendu } of V.limites_admin) {
      if (isQueueLimitRefusal(attendu)) continue;
      const body = routeBody(corps);
      if (body === null) throw new Error(`the route schema refuses ${JSON.stringify(corps)}`);
      expect(
        issue(() => champsDeLimites(body)),
        JSON.stringify(corps),
      ).toEqual(withoutQueueLimits(attendu));
    }
  });
});

const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
let dossierCle: string;

/** Clé du coffre des essais, ou chemin absent pour un coffre indisponible. */
function coffre(indisponible = false): void {
  configurerCoffre(
    indisponible
      ? { fichier: path.join(dossierCle, "absente", "vault.key"), repli: path.join(dossierCle, ".vault.key") }
      : {
          cleEnv: randomBytes(32).toString("base64"),
          systeme: path.join(dossierCle, "absente.key"),
          repli: path.join(dossierCle, ".vault.key"),
        },
  );
}

beforeAll(() => {
  dossierCle = mkdtempSync(path.join(tmpdir(), "elpis-cle-connecteurs-"));
  configurerChiffrement({ cleEnv: "unit-test-master-key", fichierCle: path.join(dossierCle, ".k") });
  coffre();
});

afterAll(() => {
  rmSync(dossierCle, { recursive: true, force: true });
});

describe.each(MOTEURS)("magasin des connecteurs (%s)", (moteur) => {
  let t: BaseDeTest;

  beforeEach(async () => {
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
    for (const [id, nom] of [
      [1, "alice"],
      [2, "bob"],
    ] as const)
      await t.base.run(
        "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (?,?,?,?,?,?)",
        [id, nom, "s", "h", 1, 0],
      );
  });

  afterEach(async () => {
    await t.fermer();
  });

  const perso = (base = t.base, proprietaire = 1) =>
    createConnector(base, {
      scope: "user",
      owner_user_id: proprietaire,
      provider_type: "anthropic",
      wire: "anthropic",
      base_url: "https://api.anthropic.com",
      api_key: "sk-ant-SECRET",
      label: "claude",
    });

  it("clé dans le coffre, jamais dans la vue publique ni en clair en base, déchiffrée côté serveur", async () => {
    const cid = await perso();
    const pub = (await listUserConnectors(t.base, 1))[0] as Dict;
    expect([pub["has_key"], pub["key_error"]]).toEqual([true, null]);
    expect(Object.keys(pub)).not.toContain("api_key");
    expect(Object.keys(pub)).not.toContain("api_key_enc");
    const brut = (await t.base.get(
      "SELECT api_key_enc, key_scheme, secret_id FROM llm_connectors WHERE id=?",
      [cid],
    )) as Dict;
    expect([brut["key_scheme"], brut["api_key_enc"]]).toEqual(["vault", ""]);
    expect((await listerSecrets(t.base, 1)).map((s) => [s.id, s.kind, s.scope])).toEqual([
      [Number(brut["secret_id"]), "llm", { connector_id: cid }],
    ]);
    expect(JSON.stringify(await t.base.all("SELECT * FROM vault_secrets"))).not.toContain("sk-ant-SECRET");
    expect((await getSecretForUser(t.base, 1, cid))?.["api_key"]).toBe("sk-ant-SECRET");
  });

  it("CRUD et IDOR : chacun ses connecteurs perso, les partagés pour tous", async () => {
    const cid = await createConnector(t.base, {
      scope: "user",
      owner_user_id: 1,
      provider_type: "openai",
      wire: "openai",
      base_url: "https://api.openai.com/v1",
      api_key: "k",
      label: "gpt",
    });
    const sid = await createConnector(t.base, {
      scope: "shared",
      provider_type: "vllm",
      wire: "openai",
      base_url: "http://x:8000/v1",
      label: "vLLM",
    });
    expect((await listUserConnectors(t.base, 1)).map((c) => c["id"])).toEqual([cid]);
    expect(await listUserConnectors(t.base, 2)).toEqual([]);
    expect((await listSharedConnectors(t.base)).map((c) => c["id"])).toEqual([sid]);
    expect(await getUserSecret(t.base, 2, cid)).toBeNull();
    expect(await updateUserConnector(t.base, 2, cid, { label: "hax" })).toBe(false);
    expect(await deleteUserConnector(t.base, 2, cid)).toBe(false);
    expect(await getSecretForUser(t.base, 2, cid)).toBeNull();
    expect(await getSecretForUser(t.base, 2, sid)).not.toBeNull();
    expect(await updateUserConnector(t.base, 1, cid, { label: "renamed" })).toBe(true);
    expect((await getSecretForUser(t.base, 1, cid))?.["api_key"]).toBe("k");
    expect((await listUserConnectors(t.base, 1)).map((c) => c["label"])).toEqual(["renamed"]);
    expect(await updateUserConnector(t.base, 1, cid, {})).toBe(false);
    expect(await updateUserConnector(t.base, 1, cid, { label: null, enabled: null })).toBe(false);
    expect(await updateSharedConnector(t.base, cid, { label: "x" })).toBe(false);
    expect(await getSharedSecret(t.base, cid)).toBeNull();
    const partage = (await getSharedSecret(t.base, sid)) as Dict;
    expect([partage["id"], partage["api_key"], Object.hasOwn(partage, "has_key")]).toEqual([sid, "", false]);
    expect(await deleteSharedConnector(t.base, cid)).toBe(false);
    expect(await deleteUserConnector(t.base, 1, cid)).toBe(true);
    expect(await deleteSharedConnector(t.base, sid)).toBe(true);
  });

  it("mise à jour : nouvelle clé rechiffrée, désactivation, limites présentes écrites (vide = NULL), date", async () => {
    const sid = await createConnector(t.base, {
      scope: "shared",
      provider_type: "llamacpp",
      wire: "openai",
      base_url: "http://l",
      context_window: "0",
    });
    let meta = (await getMeta(t.base, sid)) as Dict;
    expect([meta["context_window"], meta["enabled"]]).toEqual([null, true]);
    const avant = meta["updated_at"] as number;
    await new Promise((ok) => setTimeout(ok, 5));
    expect(
      await updateSharedConnector(t.base, sid, {
        enabled: false,
        api_key: "nouvelle",
        context_window: 65536,
      }),
    ).toBe(true);
    meta = (await getMeta(t.base, sid)) as Dict;
    expect([meta["context_window"], meta["enabled"], meta["has_key"]]).toEqual([65536, false, true]);
    expect(meta["updated_at"] as number).toBeGreaterThan(avant);
    expect((await getSharedSecret(t.base, sid))?.["api_key"]).toBe("nouvelle");
    expect(await getMeta(t.base, 999)).toBeNull();
  });

  it("listes triées par libellé puis id ; identifiants par dialecte", async () => {
    for (const [label, wire] of [
      ["b", "openai"],
      ["a", "anthropic"],
      ["b", "openai"],
    ] as const)
      await createConnector(t.base, {
        scope: "shared",
        provider_type: "generic",
        wire,
        base_url: "http://g",
        label,
      });
    expect((await listSharedConnectors(t.base)).map((c) => [c["label"], c["id"]])).toEqual([
      ["a", 2],
      ["b", 1],
      ["b", 3],
    ]);
  });

  it("dernier usage posé au mieux ; port du moteur branché sur la base", async () => {
    const cid = await perso();
    await bumpLastUsed(t.base, cid);
    expect((await getMeta(t.base, cid))?.["last_used"]).toBeTypeOf("number");
    const port = portConnecteurs(t.base);
    expect((await port.getSecretForUser(1, cid))?.api_key).toBe("sk-ant-SECRET");
    expect(await port.getSecretForUser(2, cid)).toBeNull();
    expect(await port.getMeta(cid)).toMatchObject({ id: cid, has_key: true, context_window: null });
    expect(await port.allowedProviderTypes(1)).toEqual([]);
    await t.base.exec("DROP TABLE llm_connectors");
    await expect(bumpLastUsed(t.base, cid)).resolves.toBeUndefined();
  });

  it("cloud fermé par défaut : connecteur perso d'un compte non admin refusé à la résolution, celui d'un administrateur servi", async () => {
    await t.base.run("UPDATE users SET is_admin=? WHERE id=?", [1, 2]);
    await t.base.run(
      "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (?,?,?,?,?,?)",
      [3, "carole", "s", "h", 1, 2],
    );
    expect([
      await compteAdmin(t.base, 1),
      await compteAdmin(t.base, 2),
      await compteAdmin(t.base, 3),
    ]).toEqual([false, true, false]);
    const port = portConnecteurs(t.base);
    expect([await port.allowedProviderTypes(1), await port.allowedProviderTypes(3)]).toEqual([[], []]);
    expect(await port.allowedProviderTypes(2)).toEqual(cloudProviderTypes());
    const deAlice = await perso();
    const deBob = await perso(t.base, 2);
    installerConnecteurs(port);
    try {
      const refus = await resolveLlmTarget(1, deAlice, null, { strict: true }).catch((e: unknown) => e);
      expect(refus).toBeInstanceOf(EngineUnavailable);
      expect((refus as EngineUnavailable).reason).toBe("provider");
      const cible = await resolveLlmTarget(2, deBob, null, { strict: true, touch: false });
      expect([cible.providerType, cible.apiKey, cible.connectorId]).toEqual([
        "anthropic",
        "sk-ant-SECRET",
        deBob,
      ]);
    } finally {
      installerConnecteurs(null);
    }
  });
});

describe("coffre indisponible", () => {
  it("création d'une clé refusée sans rien écrire (jamais stockée en clair), connecteur sans clé accepté", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      coffre(true);
      const refus = await createConnector(t.base, {
        scope: "shared",
        provider_type: "vllm",
        wire: "openai",
        api_key: "x",
      }).catch((e: unknown) => e);
      expect(refus).toBeInstanceOf(ErreurSecret);
      expect((refus as ErreurSecret).code).toBe("secret_key_unavailable");
      expect(await t.base.all("SELECT id FROM llm_connectors")).toEqual([]);
      expect(
        await createConnector(t.base, { scope: "shared", provider_type: "vllm", wire: "openai" }),
      ).toBeTypeOf("number");
      expect(await t.base.all("SELECT api_key_enc, secret_id FROM llm_connectors")).toEqual([
        { api_key_enc: "", secret_id: null },
      ]);
    } finally {
      coffre();
      await t.fermer();
    }
  });
});
