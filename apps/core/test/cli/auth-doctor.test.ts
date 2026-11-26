// SPDX-License-Identifier: MIT
/** apps/core/test/cli/auth-doctor.test.ts — `./elpis auth doctor` : lignes « niveau<TAB>texte » de la connexion d'entreprise (fournisseur actif ou activé mais inopérant avec sa raison, autorité de certification, accès de secours), en lecture seule et sans secret. */
import { createUser } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commandeAuth } from "../../src/cli/identite";
import { enregistrerSecret, enregistrerTestReussi } from "../../src/identity/fournisseurs";
import { lireReglagesAuth } from "../../src/identity/reglages";
import { configDeTest, oidcValide } from "../identity/aides";
import type { ConfigDeTest } from "../identity/aides";
import { MOTEURS, URL_PUBLIQUE } from "../identity/banc";
import { creerAutorite, creerFeuille, effacer, OPENSSL_DISPONIBLE } from "../identity/pki-openssl";

const GROUPE = "elpis";
const env = (): NodeJS.ProcessEnv => ({
  ELPIS_VAULT_KEY: Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 251)).toString("base64"),
});
const ACTEUR = { userId: null, username: null, ip: null };
const SECURITE = { https: { enabled: true }, session: { https_only: true } };

describe.each(MOTEURS)("auth doctor (%s)", (moteur) => {
  let t: BaseDeTest;
  let cfg: ConfigDeTest;
  beforeEach(async () => {
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
    configurerCoffre({
      cleEnv: env().ELPIS_VAULT_KEY,
      systeme: "/nonexistent/elpis-vault.key",
      repli: "/nonexistent/elpis/.vault.key",
    });
    cfg = configDeTest();
  });
  afterEach(async () => {
    cfg.fermer();
    await t.fermer();
  });

  /** Base de l'essai que la commande ne ferme pas. */
  const prete = (): Base =>
    new Proxy(t.base, {
      get: (b, k) => (k === "fermer" ? () => Promise.resolve() : (Reflect.get(b, k, b) as unknown)),
    });
  const lancer = async (maintenant?: () => number): Promise<string[]> => {
    const out: string[] = [];
    const code = await commandeAuth(
      ["doctor"],
      { sortie: (x) => void out.push(x), erreur: () => undefined },
      { env: env(), ouvrir: prete, maintenant },
    );
    expect(code).toBe(0);
    return out.join("").split("\n").filter(Boolean);
  };
  const ecrire = (fournisseurs: Record<string, unknown>[], extra: Record<string, unknown> = {}): void =>
    cfg.ecrire({
      security: SECURITE,
      auth: { public_url: URL_PUBLIQUE, providers: fournisseurs, ...extra },
    });
  /** Active le fournisseur : secret rangé et test réussi. */
  const activer = async (): Promise<void> => {
    const r = lireReglagesAuth();
    for (const f of r.providers) {
      await enregistrerSecret(t.base, f, "mdp-service", ACTEUR);
      await enregistrerTestReussi(t.base, f, r.public_url);
    }
  };
  it("aucun fournisseur : une seule ligne d'information", async () => {
    cfg.ecrire({});
    expect(await lancer()).toEqual(["info\tSSO OpenID Connect : aucun fournisseur, connexion locale seule"]);
  });

  it("fournisseur activé mais inopérant : erreur avec la raison, sans adresse complète", async () => {
    await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
    ecrire([oidcValide({ enabled: true, required_groups: [GROUPE] })]);
    const l = await lancer();
    expect(l).toContain(
      "warn\tSSO OpenID Connect sso (idp.exemple.lan) : NON (activé mais inopérant : pas de test réussi pour les réglages courants)",
    );
    expect(l.join("\n")).not.toContain("https://");
    ecrire([oidcValide({ enabled: true })]);
    expect((await lancer()).join("\n")).toContain("aucun groupe requis");
    cfg.ecrire({ auth: { providers: [oidcValide({ enabled: true, required_groups: [GROUPE] })] } });
    expect((await lancer()).join("\n")).toContain("adresse publique absente ou invalide");
    cfg.ecrire({
      auth: {
        public_url: URL_PUBLIQUE,
        providers: [oidcValide({ enabled: true, required_groups: [GROUPE] })],
      },
    });
    expect((await lancer()).join("\n")).toContain("cookie de session non sécurisé");
  });

  it("secret absent : dit tel", async () => {
    await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
    ecrire([oidcValide({ enabled: true, required_groups: [GROUPE] })]);
    const f = lireReglagesAuth().providers[0];
    if (f === undefined) throw new Error("fournisseur absent");
    await enregistrerTestReussi(t.base, f, URL_PUBLIQUE);
    expect((await lancer()).join("\n")).toContain("secret absent ou hors de portée");
  });

  it("fournisseur actif : ligne « ok », sans autre avertissement", async () => {
    await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
    ecrire([oidcValide({ enabled: true, required_groups: [GROUPE] })]);
    await activer();
    const l = await lancer(() => 1_800_000_000);
    expect(l).toContain("ok\tSSO OpenID Connect sso (idp.exemple.lan) : actif");
    expect(l.filter((x) => x.startsWith("warn"))).toEqual([]);
  });

  it("rôles et groupes gérés : information ; groupes d'administrateurs sans second facteur demandé : avertis", async () => {
    await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
    const droits = (extra: Record<string, unknown>): Record<string, unknown> =>
      oidcValide({
        enabled: true,
        required_groups: [GROUPE],
        roles: { enabled: true, admin_groups: ["elpis-admins"], moderator_groups: [] },
        group_map: { enabled: true, map: [] },
        ...extra,
      });
    const nom = "SSO OpenID Connect sso (idp.exemple.lan)";
    ecrire([droits({ required_amr: ["pwd", "otp"] })]);
    await activer();
    let l = await lancer(() => 1_800_000_000);
    expect(l).toContain(`info\t${nom} : rôles et groupes gérés par le fournisseur`);
    expect(l.filter((x) => x.startsWith("warn"))).toEqual([]);
    const ignores = `warn\t${nom} : NON (groupes d'administrateurs ignorés : aucun second facteur demandé en amr ni déclaré en acr)`;
    for (const extra of [{ required_amr: ["pwd"] }, { required_acr: ["loa-2", "loa-5"] }]) {
      ecrire([droits(extra)]);
      await activer();
      l = await lancer(() => 1_800_000_000);
      expect(l, JSON.stringify(extra)).toContain(ignores);
    }
    ecrire([droits({ required_acr: ["loa-2", "loa-5"], mfa_acr: ["loa-5"] })]);
    await activer();
    l = await lancer(() => 1_800_000_000);
    expect(l.filter((x) => x.startsWith("warn"))).toEqual([]);
    const refuses = `warn\t${nom} : NON (administrateurs toujours refusés : aucun niveau exigé en acr n'est déclaré comme second facteur, et aucune méthode forte n'est exigée en amr)`;
    for (const extra of [
      { required_acr: ["loa-2"], mfa_acr: ["loa-5"] },
      { required_acr: ["1", "2"], mfa_acr: ["3"], required_amr: ["pwd"] },
    ]) {
      ecrire([droits(extra)]);
      await activer();
      l = await lancer(() => 1_800_000_000);
      expect(l, JSON.stringify(extra)).toContain(refuses);
      expect(l, JSON.stringify(extra)).not.toContain(ignores);
    }
    for (const extra of [
      { required_acr: ["loa-2"], mfa_acr: ["loa-5"], required_amr: ["otp"] },
      { required_acr: [], mfa_acr: ["loa-5"] },
    ]) {
      ecrire([droits(extra)]);
      await activer();
      l = await lancer(() => 1_800_000_000);
      expect(
        l.filter((x) => x.startsWith("warn")),
        JSON.stringify(extra),
      ).toEqual([]);
    }
  });

  it("fournisseur actif : ok ; fournisseur éteint : information ; réglages illisibles : avertis", async () => {
    await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
    ecrire([
      oidcValide({ enabled: true, required_groups: [GROUPE] }),
      oidcValide({ id: "autre", label: "Autre" }),
      { id: "casse", enabled: true },
    ]);
    const f = lireReglagesAuth().providers.find((p) => p.id === "sso");
    if (f === undefined) throw new Error("fournisseur absent");
    await enregistrerSecret(t.base, f, "secret-client", ACTEUR);
    await enregistrerTestReussi(t.base, f, URL_PUBLIQUE);
    const l = await lancer();
    expect(l).toContain("ok\tSSO OpenID Connect sso (idp.exemple.lan) : actif");
    expect(l).toContain("info\tSSO OpenID Connect autre (idp.exemple.lan) : éteint");
    expect(
      l.some((x) => x.startsWith("warn\t") && x.includes("casse") && x.includes("réglages illisibles")),
    ).toBe(true);
    expect(l.join("\n")).not.toContain("secret-client");
  });

  it("clé du coffre illisible par ce compte : information « secret non vérifiable », ni « NON » ni autre ligne", async () => {
    await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
    ecrire([oidcValide({ enabled: true, required_groups: [GROUPE] })]);
    await activer();
    const out: string[] = [];
    const code = await commandeAuth(
      ["doctor"],
      { sortie: (x) => void out.push(x), erreur: () => undefined },
      { env: { ...env(), ELPIS_DOCTOR_COFFRE_ILLISIBLE: "1" }, ouvrir: prete },
    );
    expect(code).toBe(0);
    const l = out.join("").split("\n").filter(Boolean);
    expect(l).toContain(
      "info\tSSO OpenID Connect sso (idp.exemple.lan) : secret non vérifiable par ce compte (doctor sous le compte des services, ou avec sudo)",
    );
    expect(l.every((x) => /^(ok|info|warn)\t/u.test(x))).toBe(true);
    expect(l.join("\n")).not.toContain("NON");
  });

  it("identifiant invalide ou à caractères de contrôle : « ? » dans doctor et status, aucun caractère de contrôle imprimé", async () => {
    await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
    ecrire([
      { id: "mauvais\u001b[31m\nid", enabled: true },
      { id: "Majuscule", enabled: false },
    ]);
    const l = await lancer();
    expect(l.filter((x) => x.includes("réglages illisibles")).map((x) => x.split("\t")[1])).toEqual([
      "SSO OpenID Connect ? : NON (réglages illisibles)",
      "SSO OpenID Connect ? : (réglages illisibles, éteint)",
    ]);
    const brut: string[] = [];
    await commandeAuth(
      ["status"],
      { sortie: (x) => void brut.push(x), erreur: () => undefined },
      { env: env(), ouvrir: prete },
    );
    const texte = [...l, ...brut].join("");
    expect(brut.join("")).toContain("Fournisseur ?  réglages illisibles");
    expect(texte.replace(/[\n\t]/gu, "")).not.toMatch(/\p{Cc}/u);
  });

  it("aucun administrateur local actif : erreur ; mode local « admins » : information", async () => {
    ecrire([oidcValide()], { local: { mode: "admins" } });
    const l = await lancer();
    expect(
      l.some((x) => x.startsWith("warn\t") && x.includes("aucun administrateur actif à mot de passe local")),
    ).toBe(true);
    expect(l).toContain("info\tSSO OpenID Connect : mot de passe local réservé aux administrateurs");
    await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
    expect((await lancer()).some((x) => x.includes("aucun administrateur"))).toBe(false);
  });

  it.runIf(OPENSSL_DISPONIBLE)(
    "autorité de certification : saine, expirée, proche de l'échéance",
    async () => {
      await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
      const ca = creerAutorite("Doctor");
      const proche = creerFeuille(ca, { jours: 10 });
      const expiree = creerFeuille(ca, { avant: "20200101000000Z", apres: "20200201000000Z" });
      try {
        ecrire([oidcValide({ ca_pem: ca.cert })]);
        expect((await lancer()).some((x) => x.includes("autorité"))).toBe(false);
        ecrire([oidcValide({ ca_pem: expiree.cert })]);
        expect(await lancer()).toContain(
          "warn\tSSO OpenID Connect sso (idp.exemple.lan) : NON (autorité de certification expirée le 2020-02-01)",
        );
        ecrire([oidcValide({ ca_pem: `${ca.cert}\n${proche.cert}` })]);
        const date = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
        expect((await lancer()).join("\n")).toMatch(
          new RegExp(`autorité de certification expire le (${date}|\\d{4}-\\d{2}-\\d{2})`, "u"),
        );
      } finally {
        effacer(ca);
      }
    },
  );

  it("usage : doctor n'accepte aucun argument", async () => {
    const err: string[] = [];
    expect(
      await commandeAuth(
        ["doctor", "x"],
        { sortie: () => undefined, erreur: (x) => void err.push(x) },
        { ouvrir: () => t.base },
      ),
    ).toBe(2);
    expect(err.join("")).toContain("doctor");
  });
});
