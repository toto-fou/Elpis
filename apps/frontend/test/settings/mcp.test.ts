// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/mcp.test.ts — two-pane MCP manager: selection and unsaved-entry guard, single form (personal, published), per-server test, inline deletion, templates. */
import { ref } from "vue";
import * as Vue from "vue";
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import {
  mcpFormErrors,
  mcpNameFromUrl,
  mcpTestSummary,
  mcpTypeFromUrl,
} from "../../src/features/settings/mcp";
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

const PERSONAL: McpServer[] = [
  {
    id: "server_1",
    name: "Internal Git",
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
const SHARED = {
  id: "shared:3",
  name: "Directory",
  type: "http",
  url: "http://directory.lan/mcp",
  enabled: true,
  has_auth: false,
  shared: true,
};

/** Fake core options: test held until `release()`, library reread failing. */
interface Options {
  holdTest?: boolean;
  libraryDown?: boolean;
  /** Fixed answer of the publish, delete and test routes of shared servers. */
  failure?: Response;
}

function mount(o: Options = {}) {
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
  let stored: Record<string, unknown>[] = JSON.parse(JSON.stringify(PERSONAL)) as Record<string, unknown>[];
  const published: Record<string, unknown>[] = [{ ...SHARED }];
  const route = (url: string, init?: RequestInit): Response => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ url, method, body });
    if (url === "/api/settings" && method === "PUT") {
      if (Array.isArray(body["mcp_servers"])) stored = body["mcp_servers"] as Record<string, unknown>[];
      return json({ ok: true });
    }
    if (url === "/api/settings") return json({ mcp_servers: stored });
    if (o.failure && method !== "GET" && url.startsWith("/api/mcp/")) return o.failure.clone();
    if (url === "/api/mcp/shared-servers" && method === "POST") {
      const s = { ...body, id: "shared:9", shared: true, has_auth: false };
      published.push(s);
      return json({ ok: true, server: s });
    }
    if (url === "/api/mcp/shared-servers")
      return o.libraryDown
        ? json({ detail: "no" }, 500)
        : json({ ok: true, servers: published, can_publish: true });
    if (url === "/api/mcp/test")
      return body["url"] === "http://bad"
        ? json({ ok: false, error: "401 Unauthorized" })
        : json({ ok: true, tools: ["a", "b"], ms: 42 });
    return json({});
  };
  const fakeFetch = (url: string, init?: RequestInit): Promise<Response> =>
    o.holdTest && url === "/api/mcp/test"
      ? held.then(() => route(url, init))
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
  const http = new HttpClient(new SessionManager(), fakeFetch);
  const toasts: string[] = [];
  const ctx: SettingsContext = {
    showToast: (message: string) => void toasts.push(message),
    http,
    openConfirm: () => Promise.resolve(true),
    openPrompt: () => Promise.resolve(null),
  };
  const R = setupSettings(Vue, refs, ctx, http);
  return { R, calls, settings, config, toasts, release: () => release() };
}

async function opened(o: Options = {}) {
  const m = mount(o);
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
    ms: 0,
    names: [],
    ...e,
  });
  it("reports the state of the last test, short or long", () => {
    expect(mcpTestSummary(undefined)).toEqual({ kind: "none", text: "Non testé" });
    expect(mcpTestSummary(t({ busy: true }))).toEqual({ kind: "busy", text: "Test…" });
    expect(mcpTestSummary(t({ ok: true, ms: 9, names: ["a"] }))).toEqual({ kind: "ok", text: "1 outil" });
    expect(
      mcpTestSummary(t({ ok: true, ms: 62, names: Array.from({ length: 14 }, (_, i) => `tool_${i}`) }), true)
        .text,
    ).toBe("14 outils · 62 ms");
    expect(mcpTestSummary(t({ ok: false, msg: "401" }))).toEqual({ kind: "err", text: "Échec" });
    expect(mcpTestSummary(t({ ok: false, msg: "401" }), true).text).toBe("Échec · 401");
  });
  it("requires a name and an address, or a command for a local server", () => {
    const empty = {
      scope: "personal" as const,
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
    expect(Object.keys(mcpFormErrors(empty))).toEqual(["name", "url"]);
    expect(Object.keys(mcpFormErrors({ ...empty, name: "x", type: "stdio" }))).toEqual(["command"]);
    const left = { ...empty, name: "x", url: "https://VOTRE-JENKINS/mcp-server/sse" };
    expect(mcpFormErrors(left, "VOTRE-JENKINS")["url"]).toBe(
      "Remplacez VOTRE-JENKINS par l'adresse de votre service.",
    );
    expect(mcpFormErrors({ ...left, url: "https://ci.lan/mcp-server/sse" }, "VOTRE-JENKINS")).toEqual({});
  });
});

describe("address-led filling", () => {
  it("the type follows the address: /sse is SSE, anything else HTTP", () => {
    expect(mcpTypeFromUrl("https://ci.lan/mcp-server/sse")).toBe("sse");
    expect(mcpTypeFromUrl(" https://ci.lan/sse/?token=1 ")).toBe("sse");
    expect(mcpTypeFromUrl("https://ci.lan/mcp")).toBe("http");
    expect(mcpTypeFromUrl("https://ci.lan/sse-tools/mcp")).toBe("http");
  });
  it("the name comes from the host, without mcp, www, api or a number", () => {
    expect(mcpNameFromUrl("https://mcp.gitea.example.com/mcp")).toBe("Gitea");
    expect(mcpNameFromUrl("http://wiki.lan:4445/mcp")).toBe("Wiki");
    expect(mcpNameFromUrl("http://10.0.0.5:8080/mcp")).toBe("");
    expect(mcpNameFromUrl("not an address")).toBe("");
  });
  it("a new server: name and type follow the address until the person sets them", async () => {
    const { R } = await opened();
    R.mcpNew();
    R.mcpSetUrl("https://mcp.grafana.example.com/mcp/sse");
    expect(R.mcpForm.value).toMatchObject({ name: "Grafana", type: "sse" });
    R.mcpSetName("Dashboards");
    R.mcpSetType("http");
    R.mcpSetUrl("https://mcp.other.example.com/sse");
    expect(R.mcpForm.value).toMatchObject({ name: "Dashboards", type: "http" });
  });
  it("a saved server keeps its name and type when its address changes", async () => {
    const { R } = await opened();
    R.mcpSetUrl("https://mcp.renamed.example.com/sse");
    expect(R.mcpForm.value).toMatchObject({ name: "Internal Git", type: "http" });
  });
  it("a template remembers its placeholder: the address must replace it before saving", async () => {
    const { R } = await opened();
    R.mcpNew();
    R.mcpApplyTemplate("jenkins");
    expect(R.mcpPlaceholder.value).toBe("VOTRE-JENKINS");
    expect(await R.mcpSave()).toBe(false);
    expect(R.mcpErrors.value["url"]).toContain("VOTRE-JENKINS");
    R.mcpSetUrl("https://ci.lan/mcp-server/sse");
    expect(R.mcpForm.value).toMatchObject({ name: "Jenkins", type: "sse" });
    expect(R.mcpErrors.value["url"]).toBeUndefined();
  });
});

describe("two-pane MCP manager", () => {
  it("opens on the first personal server with a clean form", async () => {
    const { R } = await opened();
    expect(R.showMcpManagerModal.value).toBe(true);
    expect(R.mcpSel.value).toBe("p:server_1");
    expect(R.mcpForm.value).toMatchObject({
      scope: "personal",
      id: "server_1",
      name: "Internal Git",
      has_auth: true,
      auth_secret: "",
    });
    expect(R.mcpDirty.value).toBe(false);
  });

  it("an entry in progress holds back server change and closing until Discard", async () => {
    const { R } = await opened();
    if (R.mcpForm.value) R.mcpForm.value.url = "http://git.lan:4446/mcp";
    R.mcpSelect("p:server_2");
    expect(R.mcpGuard.value).toBe("p:server_2");
    expect(R.mcpSel.value).toBe("p:server_1");
    R.closeMcpManager();
    expect(R.mcpGuard.value).toBeNull();
    R.closeMcpManager();
    expect(R.mcpGuard.value).toBe("close");
    expect(R.showMcpManagerModal.value).toBe(true);
    R.mcpDiscard();
    expect(R.showMcpManagerModal.value).toBe(false);
  });

  it("Save from the guard saves then moves to the requested server", async () => {
    const { R, calls } = await opened();
    if (R.mcpForm.value) R.mcpForm.value.name = "Git";
    R.mcpSelect("p:server_2");
    await R.mcpGuardSave();
    expect(calls.some((a) => a.method === "PUT" && JSON.stringify(a.body).includes('"name":"Git"'))).toBe(
      true,
    );
    expect(R.mcpSel.value).toBe("p:server_2");
  });

  it("a missing required field is reported under the field, nothing is sent", async () => {
    const { R, calls } = await opened();
    R.mcpNew();
    expect(await R.mcpSave()).toBe(false);
    expect(R.mcpErrors.value).toMatchObject({ name: "Nom requis" });
    expect(calls.filter((a) => a.method === "PUT")).toEqual([]);
    R.mcpSetName("Wiki");
    expect(R.mcpErrors.value["name"]).toBeUndefined();
  });

  it("the test of a new server follows it once added; a failure keeps its message", async () => {
    const { R, settings } = await opened();
    R.mcpNew();
    Object.assign(R.mcpForm.value ?? {}, { name: "Wiki", url: "http://wiki.lan/mcp" });
    await R.mcpRunTest();
    expect(R.mcpTests.value["new"]).toMatchObject({ ok: true, ms: 42, names: ["a", "b"] });
    expect(await R.mcpSave()).toBe(true);
    const id = settings.value.mcp_servers?.at(-1)?.id ?? "";
    expect(R.mcpSel.value).toBe("p:" + id);
    expect(R.mcpTests.value[id]).toMatchObject({ ok: true, names: ["a", "b"] });
    expect(R.mcpFlash.value).toBe("Ajouté");
    if (R.mcpForm.value) R.mcpForm.value.url = "http://bad";
    await R.mcpRunTest();
    expect(R.mcpTests.value[id]).toMatchObject({ ok: false, msg: "401 Unauthorized" });
  });

  it("no local server; shared scope: POST publication with `enabled`, published server selected", async () => {
    const { R, calls } = await opened();
    R.mcpNew();
    R.mcpSetType("stdio");
    expect(R.mcpForm.value?.type).toBe("http");
    R.mcpSetScope("shared");
    R.mcpSetType("stdio");
    expect(R.mcpForm.value?.type).toBe("http");
    Object.assign(R.mcpForm.value ?? {}, { name: "Docs", url: "http://docs.lan/mcp" });
    expect(await R.mcpSave()).toBe(true);
    const post = calls.find((a) => a.url === "/api/mcp/shared-servers" && a.method === "POST");
    expect(post?.body).toMatchObject({ name: "Docs", type: "http", enabled: true });
    expect(R.mcpSel.value).toBe("s:shared:9");
    expect(R.mcpFlash.value).toBe("Publié");
  });

  it("pinning a published server writes only its list and does not dirty the form", async () => {
    const { R, settings, calls } = await opened();
    R.mcpSelect("s:shared:3");
    await R.mcpTogglePanel();
    expect(settings.value.shared_mcp_visible).toEqual(["shared:3"]);
    const put = calls.filter((a) => a.method === "PUT").at(-1);
    expect(put?.body).toEqual({ shared_mcp_visible: ["shared:3"] });
    expect(R.mcpIsPinned("shared", "shared:3")).toBe(true);
    expect(R.mcpDirty.value).toBe(false);
  });

  it("inline deletion: removes the server and its active id, selects the next one", async () => {
    const { R, settings, config } = await opened();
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

  it("a template only applies to a new server", async () => {
    const { R } = await opened();
    R.mcpApplyTemplate("wikijs");
    expect(R.mcpForm.value?.name).toBe("Internal Git");
    R.mcpNew();
    R.mcpApplyTemplate("wikijs");
    expect(R.mcpForm.value).toMatchObject({
      scope: "personal",
      name: "Wiki.js",
      type: "http",
      auth_mode: "bearer",
    });
    expect(R.mcpForm.value?.headers).toEqual([{ name: "X-API-Key", value: "", has_value: false }]);
  });

  it("test in flight then Add: the result lands on the added server, nothing stays running", async () => {
    const { R, settings, release } = await opened({ holdTest: true });
    R.mcpNew();
    Object.assign(R.mcpForm.value ?? {}, { name: "Wiki", url: "http://wiki.lan/mcp" });
    const inFlight = R.mcpRunTest();
    expect(await R.mcpSave()).toBe(true);
    const id = settings.value.mcp_servers?.at(-1)?.id ?? "";
    release();
    await inFlight;
    expect(R.mcpTests.value[id]).toMatchObject({ busy: false, ok: true, names: ["a", "b"] });
    expect(R.mcpTests.value["new"]).toBeUndefined();
  });

  it("test in flight of a discarded new server: its response lands on no other form", async () => {
    const { R, release } = await opened({ holdTest: true });
    R.mcpNew();
    Object.assign(R.mcpForm.value ?? {}, { url: "http://wiki.lan/mcp" });
    const inFlight = R.mcpRunTest();
    R.mcpDiscard();
    R.mcpSelect("p:server_2");
    R.mcpDiscard();
    release();
    await inFlight;
    R.mcpNew();
    expect(R.mcpTests.value["new"]).toBeUndefined();
  });

  it("saving an address other than the tested one stales the result", async () => {
    const { R } = await opened();
    await R.mcpRunTest();
    expect(R.mcpTests.value["server_1"]?.ok).toBe(true);
    if (R.mcpForm.value) R.mcpForm.value.name = "Renamed Git";
    await R.mcpSave();
    expect(R.mcpTests.value["server_1"]?.ok).toBe(true);
    if (R.mcpForm.value) R.mcpForm.value.url = "http://elsewhere.lan/mcp";
    await R.mcpSave();
    expect(R.mcpTests.value["server_1"]).toBeUndefined();
  });

  it("while saving: neither server change nor closing", async () => {
    const { R } = await opened();
    if (R.mcpForm.value) R.mcpForm.value.name = "Git 2";
    const saving = R.mcpSave();
    R.mcpSelect("p:server_2");
    R.closeMcpManager();
    expect(R.mcpGuard.value).toBeNull();
    expect(R.showMcpManagerModal.value).toBe(true);
    await saving;
    expect(R.mcpSel.value).toBe("p:server_1");
  });

  it("publish and delete of a shared server: a server failure is unconfirmed, a refusal gives its detail", async () => {
    const UNCONFIRMED = "non confirmée : vérifiez la liste ou demandez à votre administrateur.";
    const broken = await opened({ failure: json({ detail: "trace" }, 500) });
    broken.R.mcpNew();
    broken.R.mcpSetScope("shared");
    Object.assign(broken.R.mcpForm.value ?? {}, { name: "Docs", url: "http://docs.lan/mcp" });
    expect(await broken.R.mcpSave()).toBe(false);
    expect(broken.R.mcpError.value).toBe("Publication " + UNCONFIRMED);
    const deleting = await opened({ failure: json({ detail: "trace" }, 500) });
    deleting.R.mcpSelect("s:shared:3");
    await deleting.R.mcpDelete();
    expect(deleting.toasts).toEqual(["Suppression " + UNCONFIRMED]);
    const refused = await opened({ failure: json({ detail: "Name required" }, 400) });
    refused.R.mcpSelect("s:shared:3");
    await refused.R.mcpDelete();
    expect(refused.toasts).toEqual(["Name required"]);
  });

  it("test of a server refused without a detail: no status code, the administrator is named", async () => {
    const { R } = await opened({ failure: new Response("", { status: 404 }) });
    await R.mcpRunTest();
    expect(R.mcpTests.value["server_1"]).toMatchObject({
      ok: false,
      msg: "Test refusé : demandez à votre administrateur.",
    });
  });

  it("publication: the core response is authoritative if rereading the library fails", async () => {
    const { R } = await opened({ libraryDown: true });
    R.mcpNew();
    R.mcpSetScope("shared");
    Object.assign(R.mcpForm.value ?? {}, { name: "Docs", url: "http://docs.lan/mcp" });
    expect(await R.mcpSave()).toBe(true);
    expect(R.mcpSel.value).toBe("s:shared:9");
    expect(R.mcpForm.value).toMatchObject({ scope: "shared", id: "shared:9", name: "Docs" });
  });
});
