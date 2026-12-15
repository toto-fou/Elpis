// SPDX-License-Identifier: MIT
/** apps/frontend/test/secrets/manager.test.ts — table des secrets : liste triée (vidée sur refus, déconnexion ou autre compte, dernière lecture seule retenue), menu, rotation, vérification, création et modification (corps minimal), suppression confirmée sur place (garde du double-clic), refus en français sous la ligne, Échap par couches avec accord avant de jeter une saisie. */
import { describe, expect, it, vi } from "vitest";

import { createSecretsManager, CONFIRM_GUARD_MS } from "../../src/features/secrets/manager";
import type { VaultScope } from "../../src/features/secrets/api";
import { fauxServeur, json, refus, secret } from "./helpers";

function monter(
  route: Parameters<typeof fauxServeur>[0],
  o: { portee?: VaultScope; maintenant?: () => number; accord?: boolean } = {},
) {
  const { api, appels } = fauxServeur(route);
  const toasts: string[] = [];
  const ouvrir = vi.fn();
  const notifier = vi.fn();
  const demanderAbandon = vi.fn(() => Promise.resolve(o.accord ?? true));
  const g = createSecretsManager({
    api,
    scope: o.portee ?? "compte",
    toast: (m) => toasts.push(m),
    open: ouvrir,
    notify: notifier,
    confirmAbandon: demanderAbandon,
    ...(o.maintenant ? { now: o.maintenant } : {}),
  });
  return { g, appels, toasts, ouvrir, notifier, confirmAbandon: demanderAbandon };
}

const LISTE = [secret(2, { name: "proxy" }), secret(1, { name: "intranet" })];

describe("liste et menu", () => {
  it("charge la liste triée par nom ; un refus vide la liste (aucune liste périmée à côté de l'erreur)", async () => {
    let echec = false;
    const { g } = monter(() =>
      echec ? refus(503, "secret_key_unavailable", "Vault key unavailable.") : json({ secrets: LISTE }),
    );
    await g.load();
    expect(g.secrets.value.map((s) => s.name)).toEqual(["intranet", "proxy"]);
    expect(g.loaded.value).toBe(true);
    echec = true;
    await g.load();
    expect(g.listError.value).toBe("Clé du coffre indisponible sur le serveur (./elpis doctor).");
    expect(g.secrets.value).toEqual([]);
    expect(g.loaded.value).toBe(false);
  });

  it("compte : les secrets de connecteur (llm, mcp, git) restent dans leur menu ; la console les liste tous", async () => {
    const tous = [
      secret(1, { name: "intranet" }),
      secret(2, { name: "llm-moonshot-2", kind: "llm", scope: { connector_id: 2 } }),
      secret(3, { name: "git-gitea", kind: "git", scope: { host: "gitea.lan" } }),
      secret(4, { name: "mcp-docs", kind: "mcp", scope: { server: "docs" } }),
    ];
    const compte = monter(() => json({ secrets: tous }));
    await compte.g.load();
    expect(compte.g.secrets.value.map((s) => s.name)).toEqual(["intranet"]);
    const instance = monter(() => json({ secrets: tous }), { portee: "instance" });
    await instance.g.load();
    expect(instance.g.secrets.value).toHaveLength(4);
  });

  it("déconnexion ou autre compte : liste, saisies et lecture en vol oubliées", async () => {
    const { g } = monter(() => json({ secrets: LISTE }));
    await g.load();
    g.startCreation();
    g.clear();
    expect([g.secrets.value, g.loaded.value, g.creating.value, g.listError.value]).toEqual([
      [],
      false,
      null,
      "",
    ]);
    let liberer: (() => void) | null = null;
    const { api } = fauxServeur(() => json({}));
    const lent = createSecretsManager({
      api: { ...api, list: () => new Promise((r) => (liberer = () => r({ ok: true, value: LISTE }))) },
      scope: "compte",
    });
    const lecture = lent.load();
    lent.clear();
    liberer!();
    await lecture;
    expect(lent.secrets.value).toEqual([]);
    expect(lent.loading.value).toBe(false);
  });

  it("deux lectures croisées : seule la dernière demandée est retenue", async () => {
    const reponses: Array<() => void> = [];
    const listes = [[secret(1, { name: "ancien" })], LISTE];
    let n = 0;
    const { api } = fauxServeur(() => json({}));
    const g = createSecretsManager({
      api: {
        ...api,
        list: () => {
          const valeur = listes[n++] ?? [];
          return new Promise((r) => reponses.push(() => r({ ok: true, value: valeur })));
        },
      },
      scope: "compte",
    });
    const p1 = g.load();
    const p2 = g.load();
    reponses[1]?.();
    await p2;
    reponses[0]?.();
    await p1;
    expect(g.secrets.value.map((s) => s.name)).toEqual(["intranet", "proxy"]);
    expect(g.loading.value).toBe(false);
  });

  it("une action non permise par le genre n'ouvre rien ; « gérer » renvoie au connecteur", async () => {
    const { g, ouvrir } = monter(
      () => json({ secrets: [secret(7, { kind: "mcp", scope: { server: "srv" }, name: "mcp-srv" })] }),
      { portee: "instance" },
    );
    await g.load();
    g.toggleMenu(7);
    expect(g.menu.value).toBe(7);
    g.choose(7, "rotation");
    expect(g.panel.value).toBeNull();
    expect(g.menu.value).toBeNull();
    g.choose(7, "gerer");
    expect(ouvrir).toHaveBeenCalledWith("mcp");
  });
});

describe("rotation et vérification", () => {
  it("rotation : nouvelle valeur envoyée, ligne remplacée (version + 1), panneau refermé, avis aux autres vues", async () => {
    const { g, appels, toasts, notifier } = monter((url, methode) =>
      methode === "GET"
        ? json({ secrets: LISTE })
        : json({ secret: secret(1, { name: "intranet", version: 2 }) }),
    );
    await g.load();
    g.choose(1, "rotation");
    expect(g.panel.value).toEqual({ id: 1, mode: "rotation" });
    await g.rotate(1);
    expect(appels).toHaveLength(1);
    g.rotationValue.value = "n0uvelle";
    await g.rotate(1);
    expect(appels.at(-1)).toEqual({
      url: "/api/secrets/1/rotate",
      methode: "POST",
      corps: { value: "n0uvelle" },
    });
    expect(g.secrets.value.find((s) => s.id === 1)?.version).toBe(2);
    expect(g.panel.value).toBeNull();
    expect(g.rotationValue.value).toBe("");
    expect(toasts).toEqual(["intranet : version 2"]);
    expect(notifier).toHaveBeenCalledTimes(1);
  });

  it("rotation refusée : détail du serveur sous la ligne, valeur gardée", async () => {
    const { g } = monter((url, methode) =>
      methode === "GET"
        ? json({ secrets: LISTE })
        : refus(409, "secret_undecryptable", "Secret 'intranet' cannot be decrypted."),
    );
    await g.load();
    g.choose(1, "rotation");
    g.rotationValue.value = "x";
    await g.rotate(1);
    expect(g.error.value).toEqual({
      target: 1,
      message: "intranet : indéchiffrable avec la clé courante : rotation, ou ./elpis vault rekey.",
    });
    expect(g.panel.value).toEqual({ id: 1, mode: "rotation" });
    expect(g.rotationValue.value).toBe("x");
  });

  it("vérifier : seulement un secret unverified ; il devient active", async () => {
    const importe = secret(9, { kind: "http-auth", state: "unverified", name: "ax-intranet" });
    const { g, appels } = monter((url, methode) =>
      methode === "GET"
        ? json({ secrets: [importe, secret(1)] })
        : json({ secret: { ...importe, state: "active" } }),
    );
    await g.load();
    g.choose(1, "verifier");
    expect(g.panel.value).toBeNull();
    g.choose(9, "verifier");
    expect(g.panel.value).toEqual({ id: 9, mode: "verifier" });
    await g.verify(9);
    expect(appels.at(-1)).toMatchObject({ url: "/api/secrets/9/verify", methode: "POST" });
    expect(g.secrets.value.find((s) => s.id === 9)?.state).toBe("active");
  });
});

describe("création et modification", () => {
  it("création : rien ne part tant que le formulaire est faux ; puis POST et ligne ajoutée", async () => {
    const cree = secret(4, { name: "gitea-web" });
    const { g, appels } = monter((url, methode) =>
      methode === "GET" ? json({ secrets: LISTE }) : json({ secret: cree }),
    );
    await g.load();
    g.startCreation();
    expect(await g.save(g.creating.value)).toBe(false);
    expect(appels).toHaveLength(1);
    Object.assign(g.creating.value!, {
      name: "gitea-web",
      origins: "https://gitea.example.lan",
      username: "ci",
      value: "s3cret",
    });
    expect(g.hasChanges.value).toBe(true);
    expect(await g.save(g.creating.value)).toBe(true);
    expect(appels.at(-1)).toEqual({
      url: "/api/secrets",
      methode: "POST",
      corps: {
        kind: "web-login",
        scope: { origins: ["https://gitea.example.lan"] },
        name: "gitea-web",
        username: "ci",
        value: "s3cret",
        policy: { tls: "strict", subagents: true, routines: false },
      },
    });
    expect(g.creating.value).toBeNull();
    expect(g.secrets.value.map((s) => s.name)).toEqual(["gitea-web", "intranet", "proxy"]);
  });

  it("création refusée (nom pris) : détail du serveur sous le formulaire, saisie gardée", async () => {
    const { g } = monter((url, methode) =>
      methode === "GET"
        ? json({ secrets: [] })
        : refus(409, "secret_name_taken", "A secret named 'x' already exists."),
    );
    g.startCreation("token");
    Object.assign(g.creating.value!, { name: "x", value: "v" });
    expect(await g.save(g.creating.value)).toBe(false);
    expect(g.error.value).toEqual({ target: "nouveau", message: "x : nom déjà pris." });
    expect(g.creating.value?.name).toBe("x");
  });

  it("modification : PUT des seuls champs changés ; inchangé : aucun appel", async () => {
    const { g, appels } = monter((url, methode) =>
      methode === "GET" ? json({ secrets: LISTE }) : json({ secret: secret(1, { name: "intranet-v2" }) }),
    );
    await g.load();
    g.choose(1, "modifier");
    expect(g.editing.value?.name).toBe("intranet");
    expect(await g.save(g.editing.value)).toBe(true);
    expect(appels).toHaveLength(1);
    g.choose(1, "modifier");
    g.editing.value!.name = "intranet-v2";
    expect(await g.save(g.editing.value)).toBe(true);
    expect(appels.at(-1)).toEqual({ url: "/api/secrets/1", methode: "PUT", corps: { name: "intranet-v2" } });
    expect(g.secrets.value.map((s) => s.name)).toEqual(["intranet-v2", "proxy"]);
  });
});

describe("suppression confirmée sur place", () => {
  it("le même bouton arme puis confirme ; un double-clic ne vaut pas confirmation", async () => {
    let t = 1000;
    const { g, appels } = monter(
      (url, methode) => (methode === "GET" ? json({ secrets: LISTE }) : json({ ok: true })),
      { maintenant: () => t },
    );
    await g.load();
    g.toggleMenu(1);
    await g.clickDelete(1);
    expect(g.confirming.value).toBe(1);
    t += CONFIRM_GUARD_MS - 1;
    await g.clickDelete(1);
    expect(appels).toHaveLength(1);
    t += 1;
    await g.clickDelete(1);
    expect(appels.at(-1)).toMatchObject({ url: "/api/secrets/1", methode: "DELETE" });
    expect(g.secrets.value.map((s) => s.id)).toEqual([2]);
    expect(g.menu.value).toBeNull();
    expect(g.confirming.value).toBeNull();
  });

  it("console : suppression par la route d'instance ; refus `secret_managed` dit en français sous la ligne", async () => {
    let t = 0;
    const { g, appels } = monter(
      (url, methode) =>
        methode === "GET"
          ? json({ secrets: [secret(5, { owner: "instance", name: "proxy-shared" })] })
          : refus(409, "secret_managed", "Secret 'proxy-shared' is managed by its connector."),
      { portee: "instance", maintenant: () => (t += 500) },
    );
    await g.load();
    await g.clickDelete(5);
    await g.clickDelete(5);
    expect(appels.at(-1)).toMatchObject({ url: "/api/admin/secrets/5", methode: "DELETE" });
    expect(g.error.value).toEqual({
      target: 5,
      message: "proxy-shared : géré par son connecteur : à modifier depuis sa page.",
    });
    expect(g.secrets.value).toHaveLength(1);
  });
});

describe("Échap par couches et sortie de la vue", () => {
  it("menu, puis confirmation, puis panneau, puis formulaire de création ; ensuite plus rien", async () => {
    const { g } = monter(() => json({ secrets: LISTE }));
    await g.load();
    g.startCreation();
    g.choose(1, "rotation");
    g.toggleMenu(2);
    expect(g.closeLayer()).toBe(true);
    expect(g.menu.value).toBeNull();
    g.confirming.value = 2;
    expect(g.closeLayer()).toBe(true);
    expect(g.confirming.value).toBeNull();
    expect(g.closeLayer()).toBe(true);
    expect(g.panel.value).toBeNull();
    expect(g.closeLayer()).toBe(true);
    expect(g.creating.value).toBeNull();
    expect(g.closeLayer()).toBe(false);
  });

  it("Échap sur une saisie faite : accord demandé d'abord ; refusé, rien n'est jeté ; saisie vide : fermée sans question", async () => {
    const refuse = monter(() => json({ secrets: LISTE }), { accord: false });
    refuse.g.startCreation();
    expect(refuse.g.closeLayer()).toBe(true);
    expect(refuse.confirmAbandon).not.toHaveBeenCalled();
    expect(refuse.g.creating.value).toBeNull();
    refuse.g.startCreation();
    refuse.g.creating.value!.name = "brouillon";
    expect(refuse.g.closeLayer()).toBe(true);
    await Promise.resolve();
    expect(refuse.confirmAbandon).toHaveBeenCalledTimes(1);
    expect(refuse.g.creating.value?.name).toBe("brouillon");
    const accepte = monter(() => json({ secrets: LISTE }), { accord: true });
    await accepte.g.load();
    accepte.g.choose(1, "rotation");
    accepte.g.rotationValue.value = "n0uvelle";
    expect(accepte.g.closeLayer()).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(accepte.g.panel.value).toBeNull();
    expect(accepte.g.rotationValue.value).toBe("");
  });

  it("vue quittée : menus, panneaux, saisies et erreurs effacés", async () => {
    const { g } = monter(() => json({ secrets: LISTE }));
    await g.load();
    g.choose(1, "rotation");
    g.rotationValue.value = "x";
    g.startCreation();
    g.resetView();
    expect([g.panel.value, g.creating.value, g.rotationValue.value, g.hasChanges.value]).toEqual([
      null,
      null,
      "",
      false,
    ]);
  });
});
