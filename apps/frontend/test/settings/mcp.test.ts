// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/mcp.test.ts — gestionnaire MCP à deux volets : sélection et garde de saisie, formulaire unique (perso, publié), test par serveur, suppression en ligne, modèles. */
import { ref } from "vue";
import * as Vue from "vue";
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { mcpFormErrors, mcpTestSummary } from "../../src/features/settings/mcp";
import type { McpTestState } from "../../src/features/settings/mcp";
import { setupSettings } from "../../src/features/settings/settings";
import type {
  SettingsContext,
  SettingsRefs,
  AppSettings,
  McpServer,
} from "../../src/features/settings/types";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const PERSO: McpServer[] = [
  {
    id: "server_1",
    name: "Git interne",
    type: "http",
    url: "http://git.lan:4445/mcp",
    command: "",
    visible: true,
    auth_mode: "bearer",
    has_auth: true,
  },
  {
    id: "server_2",
    name: "Jenkins",
    type: "sse",
    url: "https://jenkins.lan/sse",
    command: "",
    visible: false,
  },
];
const PARTAGE = {
  id: "shared:3",
  name: "Annuaire",
  type: "http",
  url: "http://annuaire.lan/mcp",
  enabled: true,
  has_auth: false,
  shared: true,
};

/** Options du faux core : test retenu jusqu'à `liberer()`, relecture de la bibliothèque en panne. */
interface Options {
  retenirTest?: boolean;
  bibliothequeKo?: boolean;
  /** Fixed answer of the publish, delete and test routes of shared servers. */
  failure?: Response;
}

function monter(o: Options = {}) {
  let liberer: () => void = () => undefined;
  const retenue = new Promise<void>((r) => (liberer = r));
  const appels: { url: string; methode: string; corps: Record<string, unknown> }[] = [];
  let stockes: Record<string, unknown>[] = JSON.parse(JSON.stringify(PERSO)) as Record<string, unknown>[];
  const partages: Record<string, unknown>[] = [{ ...PARTAGE }];
  const route = (url: string, init?: RequestInit): Response => {
    const methode = init?.method ?? "GET";
    const corps = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    appels.push({ url, methode, corps });
    if (url === "/api/settings" && methode === "PUT") {
      if (Array.isArray(corps["mcp_servers"])) stockes = corps["mcp_servers"] as Record<string, unknown>[];
      return json({ ok: true });
    }
    if (url === "/api/settings") return json({ mcp_servers: stockes });
    if (o.failure && methode !== "GET" && url.startsWith("/api/mcp/")) return o.failure.clone();
    if (url === "/api/mcp/shared-servers" && methode === "POST") {
      const s = { ...corps, id: "shared:9", shared: true, has_auth: false };
      partages.push(s);
      return json({ ok: true, server: s });
    }
    if (url === "/api/mcp/shared-servers")
      return o.bibliothequeKo
        ? json({ detail: "non" }, 500)
        : json({ ok: true, servers: partages, can_publish: true });
    if (url === "/api/mcp/test")
      return corps["url"] === "http://mauvais"
        ? json({ ok: false, error: "401 Unauthorized" })
        : json({ ok: true, tools: ["a", "b"], ms: 42 });
    return json({});
  };
  const fetchFaux = (url: string, init?: RequestInit): Promise<Response> =>
    o.retenirTest && url === "/api/mcp/test"
      ? retenue.then(() => route(url, init))
      : Promise.resolve(route(url, init));
  const settings = ref<AppSettings>({});
  const config = ref({ active_mcp_ids: ["server_1"] });
  const refs: SettingsRefs = {
    user: ref({ username: "alice", role: "admin" }),
    settings,
    config,
    inputMessage: ref(""),
    inputRef: ref(null),
  };
  const http = new HttpClient(new SessionManager(), fetchFaux);
  const toasts: string[] = [];
  const ctx: SettingsContext = {
    showToast: (message: string) => void toasts.push(message),
    http,
    openConfirm: () => Promise.resolve(true),
    openPrompt: () => Promise.resolve(null),
  };
  const R = setupSettings(Vue, refs, ctx, http);
  return { R, appels, settings, config, toasts, liberer: () => liberer() };
}

async function ouvert(o: Options = {}) {
  const m = monter(o);
  await m.R.loadSettingsData();
  m.R.openMcpManager();
  await m.R.loadSharedMcpServers();
  return m;
}

describe("mcpTestSummary / mcpFormErrors", () => {
  const t = (e: Partial<McpTestState>): McpTestState => ({
    busy: false,
    ok: null,
    msg: "",
    tools: 0,
    ms: 0,
    ...e,
  });
  it("dit l'état du dernier test, court ou long", () => {
    expect(mcpTestSummary(undefined)).toEqual({ kind: "none", text: "Non testé" });
    expect(mcpTestSummary(t({ busy: true }))).toEqual({ kind: "busy", text: "Test…" });
    expect(mcpTestSummary(t({ ok: true, tools: 1, ms: 9 }))).toEqual({ kind: "ok", text: "1 outil" });
    expect(mcpTestSummary(t({ ok: true, tools: 14, ms: 62 }), true).text).toBe("14 outils · 62 ms");
    expect(mcpTestSummary(t({ ok: false, msg: "401" }))).toEqual({ kind: "err", text: "Échec" });
    expect(mcpTestSummary(t({ ok: false, msg: "401" }), true).text).toBe("Échec · 401");
  });
  it("exige nom et adresse, ou commande pour un serveur local", () => {
    const vide = {
      scope: "perso" as const,
      id: "",
      name: "",
      type: "http",
      url: "",
      command: "",
      auth_mode: "",
      auth_user: "",
      auth_secret: "",
      has_auth: false,
      headers: [],
      env: [],
      enabled: true,
    };
    expect(Object.keys(mcpFormErrors(vide))).toEqual(["name", "url"]);
    expect(Object.keys(mcpFormErrors({ ...vide, name: "x", type: "stdio" }))).toEqual(["command"]);
  });
});

describe("gestionnaire MCP à deux volets", () => {
  it("ouvre sur le premier serveur perso, formulaire propre", async () => {
    const { R } = await ouvert();
    expect(R.showMcpManagerModal.value).toBe(true);
    expect(R.mcpSel.value).toBe("p:server_1");
    expect(R.mcpForm.value).toMatchObject({
      scope: "perso",
      id: "server_1",
      name: "Git interne",
      has_auth: true,
      auth_secret: "",
    });
    expect(R.mcpDirty.value).toBe(false);
  });

  it("une saisie en cours retient le changement de serveur et la fermeture jusqu'à Abandonner", async () => {
    const { R } = await ouvert();
    if (R.mcpForm.value) R.mcpForm.value.url = "http://git.lan:4446/mcp";
    R.mcpSelect("p:server_2");
    expect(R.mcpGuard.value).toBe("p:server_2");
    expect(R.mcpSel.value).toBe("p:server_1");
    R.closeMcpManager();
    expect(R.mcpGuard.value).toBeNull();
    R.closeMcpManager();
    expect(R.mcpGuard.value).toBe("fermer");
    expect(R.showMcpManagerModal.value).toBe(true);
    R.mcpDiscard();
    expect(R.showMcpManagerModal.value).toBe(false);
  });

  it("Enregistrer depuis la garde enregistre puis passe au serveur demandé", async () => {
    const { R, appels } = await ouvert();
    if (R.mcpForm.value) R.mcpForm.value.name = "Git";
    R.mcpSelect("p:server_2");
    await R.mcpGuardSave();
    expect(appels.some((a) => a.methode === "PUT" && JSON.stringify(a.corps).includes('"name":"Git"'))).toBe(
      true,
    );
    expect(R.mcpSel.value).toBe("p:server_2");
  });

  it("un champ requis manquant reste sous le champ, rien ne part", async () => {
    const { R, appels } = await ouvert();
    R.mcpNew();
    expect(await R.mcpSave()).toBe(false);
    expect(R.mcpErrors.value).toMatchObject({ name: "Nom requis" });
    expect(appels.filter((a) => a.methode === "PUT")).toEqual([]);
    R.mcpClearError("name");
    expect(R.mcpErrors.value["name"]).toBeUndefined();
  });

  it("le test d'un nouveau serveur suit le serveur une fois ajouté ; l'échec garde son message", async () => {
    const { R, settings } = await ouvert();
    R.mcpNew();
    Object.assign(R.mcpForm.value ?? {}, { name: "Wiki", url: "http://wiki.lan/mcp" });
    await R.mcpRunTest();
    expect(R.mcpTests.value["nouveau"]).toMatchObject({ ok: true, tools: 2, ms: 42 });
    expect(await R.mcpSave()).toBe(true);
    const id = settings.value.mcp_servers?.at(-1)?.id ?? "";
    expect(R.mcpSel.value).toBe("p:" + id);
    expect(R.mcpTests.value[id]).toMatchObject({ ok: true, tools: 2 });
    expect(R.mcpFlash.value).toBe("Ajouté");
    if (R.mcpForm.value) R.mcpForm.value.url = "http://mauvais";
    await R.mcpRunTest();
    expect(R.mcpTests.value[id]).toMatchObject({ ok: false, msg: "401 Unauthorized" });
  });

  it("pas de serveur local ; portée Tous : publication POST avec « enabled », sélection du publié", async () => {
    const { R, appels } = await ouvert();
    R.mcpNew();
    R.mcpSetType("stdio");
    expect(R.mcpForm.value?.type).toBe("http");
    R.mcpSetScope("partage");
    R.mcpSetType("stdio");
    expect(R.mcpForm.value?.type).toBe("http");
    Object.assign(R.mcpForm.value ?? {}, { name: "Docs", url: "http://docs.lan/mcp" });
    expect(await R.mcpSave()).toBe(true);
    const post = appels.find((a) => a.url === "/api/mcp/shared-servers" && a.methode === "POST");
    expect(post?.corps).toMatchObject({ name: "Docs", type: "http", enabled: true });
    expect(R.mcpSel.value).toBe("s:shared:9");
    expect(R.mcpFlash.value).toBe("Publié");
  });

  it("épingler un serveur publié n'écrit que sa liste et ne salit pas le formulaire", async () => {
    const { R, settings, appels } = await ouvert();
    R.mcpSelect("s:shared:3");
    await R.mcpTogglePanel();
    expect(settings.value.shared_mcp_visible).toEqual(["shared:3"]);
    const put = appels.filter((a) => a.methode === "PUT").at(-1);
    expect(put?.corps).toEqual({ shared_mcp_visible: ["shared:3"] });
    expect(R.mcpIsPinned("partage", "shared:3")).toBe(true);
    expect(R.mcpDirty.value).toBe(false);
  });

  it("suppression en ligne : retire le serveur et son id actif, sélectionne le suivant", async () => {
    const { R, settings, config } = await ouvert();
    R.mcpRequestDelete();
    expect(R.mcpConfirming.value).toBe(true);
    R.closeMcpManager();
    expect(R.mcpConfirming.value).toBe(false);
    R.mcpRequestDelete();
    await R.mcpDelete();
    expect(settings.value.mcp_servers?.map((s) => s.id)).toEqual(["server_2"]);
    expect(config.value.active_mcp_ids).toEqual([]);
    expect(R.mcpSel.value).toBe("p:server_2");
  });

  it("un modèle ne s'applique qu'à un nouveau serveur", async () => {
    const { R } = await ouvert();
    R.mcpApplyTemplate("wikijs");
    expect(R.mcpForm.value?.name).toBe("Git interne");
    R.mcpNew();
    R.mcpApplyTemplate("wikijs");
    expect(R.mcpForm.value).toMatchObject({
      scope: "perso",
      name: "Wiki.js",
      type: "http",
      auth_mode: "bearer",
    });
    expect(R.mcpForm.value?.headers).toEqual([{ name: "X-API-Key", value: "", has_value: false }]);
  });

  it("test en vol puis Ajouter : le résultat atterrit sur le serveur ajouté, rien ne reste « Test… »", async () => {
    const { R, settings, liberer } = await ouvert({ retenirTest: true });
    R.mcpNew();
    Object.assign(R.mcpForm.value ?? {}, { name: "Wiki", url: "http://wiki.lan/mcp" });
    const enVol = R.mcpRunTest();
    expect(await R.mcpSave()).toBe(true);
    const id = settings.value.mcp_servers?.at(-1)?.id ?? "";
    liberer();
    await enVol;
    expect(R.mcpTests.value[id]).toMatchObject({ busy: false, ok: true, tools: 2 });
    expect(R.mcpTests.value["nouveau"]).toBeUndefined();
  });

  it("test en vol d'un nouveau serveur abandonné : sa réponse n'atterrit sur aucun autre formulaire", async () => {
    const { R, liberer } = await ouvert({ retenirTest: true });
    R.mcpNew();
    Object.assign(R.mcpForm.value ?? {}, { url: "http://wiki.lan/mcp" });
    const enVol = R.mcpRunTest();
    R.mcpDiscard();
    R.mcpSelect("p:server_2");
    R.mcpDiscard();
    liberer();
    await enVol;
    R.mcpNew();
    expect(R.mcpTests.value["nouveau"]).toBeUndefined();
  });

  it("enregistrer une autre adresse que celle testée périme le résultat", async () => {
    const { R } = await ouvert();
    await R.mcpRunTest();
    expect(R.mcpTests.value["server_1"]?.ok).toBe(true);
    if (R.mcpForm.value) R.mcpForm.value.name = "Git renommé";
    await R.mcpSave();
    expect(R.mcpTests.value["server_1"]?.ok).toBe(true);
    if (R.mcpForm.value) R.mcpForm.value.url = "http://ailleurs.lan/mcp";
    await R.mcpSave();
    expect(R.mcpTests.value["server_1"]).toBeUndefined();
  });

  it("pendant un enregistrement : ni changement de serveur ni fermeture", async () => {
    const { R } = await ouvert();
    if (R.mcpForm.value) R.mcpForm.value.name = "Git 2";
    const enCours = R.mcpSave();
    R.mcpSelect("p:server_2");
    R.closeMcpManager();
    expect(R.mcpGuard.value).toBeNull();
    expect(R.showMcpManagerModal.value).toBe(true);
    await enCours;
    expect(R.mcpSel.value).toBe("p:server_1");
  });

  it("publish and delete of a shared server: a server failure is unconfirmed, a refusal gives its detail", async () => {
    const UNCONFIRMED = "non confirmée : vérifiez la liste ou demandez à votre administrateur.";
    const broken = await ouvert({ failure: json({ detail: "trace" }, 500) });
    broken.R.mcpNew();
    broken.R.mcpSetScope("partage");
    Object.assign(broken.R.mcpForm.value ?? {}, { name: "Docs", url: "http://docs.lan/mcp" });
    expect(await broken.R.mcpSave()).toBe(false);
    expect(broken.R.mcpError.value).toBe("Publication " + UNCONFIRMED);
    const deleting = await ouvert({ failure: json({ detail: "trace" }, 500) });
    deleting.R.mcpSelect("s:shared:3");
    await deleting.R.mcpDelete();
    expect(deleting.toasts).toEqual(["Suppression " + UNCONFIRMED]);
    const refused = await ouvert({ failure: json({ detail: "Nom requis" }, 400) });
    refused.R.mcpSelect("s:shared:3");
    await refused.R.mcpDelete();
    expect(refused.toasts).toEqual(["Nom requis"]);
  });

  it("test of a server refused without a detail: no status code, the administrator is named", async () => {
    const { R } = await ouvert({ failure: new Response("", { status: 404 }) });
    await R.mcpRunTest();
    expect(R.mcpTests.value["server_1"]).toMatchObject({
      ok: false,
      msg: "Test refusé : demandez à votre administrateur.",
    });
  });

  it("publication : la réponse du core fait foi si la relecture de la bibliothèque échoue", async () => {
    const { R } = await ouvert({ bibliothequeKo: true });
    R.mcpNew();
    R.mcpSetScope("partage");
    Object.assign(R.mcpForm.value ?? {}, { name: "Docs", url: "http://docs.lan/mcp" });
    expect(await R.mcpSave()).toBe(true);
    expect(R.mcpSel.value).toBe("s:shared:9");
    expect(R.mcpForm.value).toMatchObject({ scope: "partage", id: "shared:9", name: "Docs" });
  });
});
