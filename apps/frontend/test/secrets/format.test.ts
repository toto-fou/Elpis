// SPDX-License-Identifier: MIT
/** apps/frontend/test/secrets/format.test.ts — règles du coffre côté interface : actions par genre et propriétaire (secrets de connecteur gérés par leur page, mcp sans rotation, Vérifier pour tout importé), refus en français par code, portée affichée, dernier usage, slug et origines comme le serveur, corps de création et de modification, valeur exigée par un élargissement. */
import { describe, expect, it } from "vitest";

import {
  lastUsage,
  rightsOf,
  isAttachable,
  formFrom,
  formChanged,
  emptyForm,
  secretMessage,
  isValidName,
  exactOrigin,
  scopeText,
  secretSummary,
  formVerdict,
} from "../../src/features/secrets/format";
import { secret } from "./helpers";

describe("actions permises", () => {
  it("compte : web-login, http-auth et token complets ; git et llm en rotation seule ; mcp en lecture seule", () => {
    const d = (kind: "web-login" | "http-auth" | "token" | "git" | "llm" | "mcp", state = "active") =>
      rightsOf(secret(1, { kind, state: state as "active" }), "compte");
    expect(d("web-login")).toEqual({
      rotate: true,
      edit: true,
      verify: false,
      remove: true,
      managedBy: null,
    });
    expect(d("http-auth", "unverified").verify).toBe(true);
    expect(d("token").remove).toBe(true);
    expect(d("git")).toEqual({
      rotate: true,
      edit: false,
      verify: false,
      remove: false,
      managedBy: { target: "secrets:git", label: "secrets:managed_by.git" },
    });
    expect(d("llm")).toMatchObject({ rotate: true, remove: false, managedBy: { target: "ai_models" } });
    expect(d("mcp")).toEqual({
      rotate: false,
      edit: false,
      verify: false,
      remove: false,
      managedBy: { target: "mcp", label: "secrets:managed_by.mcp_account" },
    });
  });

  it("compte : Vérifier pour tout secret importé, git compris (jetons de la sandbox repris) ; rien d'autre ne change", () => {
    const git = rightsOf(secret(1, { kind: "git", state: "unverified", scope: { host: "g.lan" } }), "compte");
    expect(git).toMatchObject({
      verify: true,
      rotate: true,
      remove: false,
      edit: false,
    });
    expect(rightsOf(secret(1, { kind: "mcp", state: "unverified" }), "compte").verify).toBe(true);
  });

  it("instance : secrets de connecteur (llm, mcp, git, moteur d'images) sans suppression, mcp sans rotation ; renvoi gardé", () => {
    const d = (o: Parameters<typeof secret>[1]) =>
      rightsOf(secret(1, { owner: "instance", ...o }), "instance");
    expect(d({ kind: "llm" })).toEqual({
      rotate: true,
      edit: false,
      verify: false,
      remove: false,
      managedBy: { target: "inference", label: "secrets:managed_by.llm_instance" },
    });
    expect(d({ kind: "mcp" })).toEqual({
      rotate: false,
      edit: false,
      verify: false,
      remove: false,
      managedBy: { target: "mcp", label: "secrets:managed_by.mcp_instance" },
    });
    expect(d({ kind: "git" })).toMatchObject({ rotate: true, remove: false });
    expect(d({ kind: "token", name: "image-engine" })).toMatchObject({
      rotate: true,
      remove: false,
      managedBy: { target: "images", label: "secrets:managed_by.images" },
    });
    expect(d({ kind: "token", name: "autre" })).toMatchObject({ remove: true, managedBy: null });
    expect(d({ kind: "web-login", state: "unverified" })).toMatchObject({
      remove: true,
      verify: false,
    });
  });

  it("refus par code : une ligne en français, nom cité en tête ; code inconnu : rien (le détail anglais servira)", () => {
    expect(secretMessage("secret_managed", "Secret 'llm-a' is managed by its connector.")).toBe(
      "llm-a : géré par son connecteur : à modifier depuis sa page.",
    );
    expect(secretMessage("secret_unknown", "No secret with id 5.")).toBe(
      "Secret introuvable (supprimé ailleurs ?).",
    );
    expect(secretMessage("secret_name_taken", "A secret named 'x' already exists.")).toBe(
      "x : nom déjà pris.",
    );
    expect(secretMessage("secret_autre", "Other.")).toBeNull();
    expect(secretMessage(null, "Other.")).toBeNull();
  });

  it("attachable : web-login ou http-auth, vérifié", () => {
    expect(isAttachable(secret(1))).toBe(true);
    expect(isAttachable(secret(1, { kind: "http-auth" }))).toBe(true);
    expect(isAttachable(secret(1, { state: "unverified" }))).toBe(false);
    expect(isAttachable(secret(1, { kind: "token", scope: {} }))).toBe(false);
  });
});

describe("affichage", () => {
  it("portée : origines, hôte, connecteur, serveur ; rien pour un jeton", () => {
    expect(scopeText(secret(1, { scope: { origins: ["https://a.lan", "https://b.lan:8443"] } }))).toEqual([
      "https://a.lan",
      "https://b.lan:8443",
    ]);
    expect(scopeText(secret(1, { kind: "git", scope: { host: "git.example.lan:3000" } }))).toEqual([
      "git.example.lan:3000",
    ]);
    expect(
      scopeText(secret(1, { kind: "git", scope: { host: "git.example.lan:3000", path: "acme/api" } })),
    ).toEqual(["git.example.lan:3000/acme/api"]);
    expect(scopeText(secret(1, { kind: "llm", scope: { connector_id: 4 } }))).toEqual(["connector_id=4"]);
    expect(scopeText(secret(1, { kind: "mcp", scope: { server: "srv-1" } }))).toEqual(["server=srv-1"]);
    expect(scopeText(secret(1, { kind: "token", scope: {} }))).toEqual([]);
  });

  it("résumé d'une ligne de menu : genre, première origine (+n), identifiant ; jamais de valeur", () => {
    const s = secret(1, { scope: { origins: ["https://a.lan", "https://idp.lan"] }, username: "svc" });
    expect(secretSummary(s)).toBe("web-login · https://a.lan +1 · user=svc");
    expect(secretSummary(secret(2, { kind: "token", scope: {}, username: null }))).toBe("token");
  });

  it("dernier usage compact ; jamais utilisé : tiret", () => {
    const t = 1_800_000_000;
    expect(lastUsage(null, t)).toBe("—");
    expect(lastUsage(t - 30, t)).toBe("< 1 min");
    expect(lastUsage(t - 180, t)).toBe("3 min");
    expect(lastUsage(t - 7200, t)).toBe("2 h");
    expect(lastUsage(t - 5 * 86400, t)).toBe("5 j");
  });
});

describe("formulaire", () => {
  it("slug strict et origines exactes, comme le serveur", () => {
    expect(["intranet-admin", "a", "proxy.basic_2"].every(isValidName)).toBe(true);
    expect(["Intranet", "-a", "", "a".repeat(49), "nom avec espace"].some(isValidName)).toBe(false);
    expect(exactOrigin(" HTTPS://Intranet.Example.lan:443 ")).toBe("https://intranet.example.lan");
    expect(exactOrigin("https://intranet.example.lan:8443")).toBe("https://intranet.example.lan:8443");
    for (const faux of ["https://a.lan/login", "https://u:p@a.lan", "ftp://a.lan", "https://a.lan?", "a.lan"])
      expect(exactOrigin(faux)).toBeNull();
  });

  it("création : erreurs de champ, puis corps complet (portée normalisée, politique sans confirm_first_use)", () => {
    const f = emptyForm("web-login");
    expect(formVerdict(f).errors).toEqual({
      name: "slug [a-z0-9][a-z0-9._-]{0,47}",
      origins: "une origine au moins",
      value: "valeur requise",
    });
    Object.assign(f, {
      name: "intranet-admin",
      origins:
        "https://Intranet.example.lan:8443\nhttps://idp.example.lan/\n\nhttps://intranet.example.lan:8443",
      username: " admin ",
      value: "p4ss",
      tls: "insecure",
      routines: true,
    });
    expect(formVerdict(f).body).toEqual({
      kind: "web-login",
      scope: { origins: ["https://intranet.example.lan:8443", "https://idp.example.lan"] },
      name: "intranet-admin",
      username: "admin",
      value: "p4ss",
      policy: { tls: "insecure", subagents: true, routines: true },
    });
    f.origins = "https://intranet.example.lan/login";
    expect(formVerdict(f).errors.origins).toBe("origine invalide : https://intranet.example.lan/login");
  });

  it("création d'un jeton : aucune portée envoyée", () => {
    const f = { ...emptyForm("token"), name: "ci-token", value: "t" };
    expect(formVerdict(f).body).toEqual({
      kind: "token",
      name: "ci-token",
      username: null,
      value: "t",
      policy: { tls: "strict", subagents: true, routines: false },
    });
  });

  it("modification : seuls les champs changés partent, valeur vide = inchangée", () => {
    const f = formFrom(secret(5, { name: "intranet", username: "admin" }));
    expect(formChanged(f)).toBe(false);
    expect(formVerdict(f).body).toEqual({});
    f.username = "root";
    f.subagents = false;
    expect(formChanged(f)).toBe(true);
    expect(formVerdict(f).body).toEqual({
      username: "root",
      policy: { tls: "strict", subagents: false, routines: false },
    });
  });

  it("élargir la portée ou passer en tls insecure exige la valeur ; la restreindre, non", () => {
    const base = secret(5, {
      scope: { origins: ["https://a.lan", "https://b.lan"] },
    });
    const restreinte = { ...formFrom(base), origins: "https://a.lan" };
    expect(formVerdict(restreinte)).toMatchObject({
      requiredValueReason: null,
      body: { scope: { origins: ["https://a.lan"] } },
    });
    const elargie = { ...formFrom(base), origins: "https://a.lan\nhttps://c.lan" };
    expect(formVerdict(elargie)).toMatchObject({
      requiredValueReason: "valeur requise : portée élargie",
      errors: { value: "valeur requise : portée élargie" },
      body: null,
    });
    expect(formVerdict({ ...elargie, value: "neuve" }).body).toEqual({
      scope: { origins: ["https://a.lan", "https://c.lan"] },
      value: "neuve",
    });
    const insecure = { ...formFrom(base), tls: "insecure" as const };
    expect(formVerdict(insecure).requiredValueReason).toBe("valeur requise : tls insecure");
  });
});
