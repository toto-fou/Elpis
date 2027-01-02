// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/mcp-servers.ts — console › MCP servers: those mcp.json declares and those shared with the accounts, the tools each one announces; one is added from its address alone. */
import {
  schemaReponseServeurPartage,
  schemaReponseServeursPartages,
  schemaReponseTestMcp,
} from "@elpis/contracts";
import type { ServeurPartage } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { asString, asStringArray } from "../../utils/json-read";
import { mcpNameFromUrl, mcpTypeFromUrl } from "../settings/mcp";
import { failureText } from "./failure";
import { createFormList, NEW_ROW } from "./form-list";
import { pageReader } from "./load-tracking";
import type { AdminMcp, ManifestServer } from "./mcp-tools";
import type { Field } from "./settings";
import type { Settings } from "./settings/values";
import { KEPT_KEY, probed } from "./state";
import type { BaseAdmin, Probe, ServerForm } from "./state";

const SHARED = "/api/mcp/shared-servers";
const SHARED_ID = "shared:";
export const FILE = "mcp.json";
/** Servers of mcp.json turned off here, by name. */
export const OFF: Field = "config:mcp.servers_off";

export const serverField = (id: string, key: keyof ServerForm): Field => `servers:${id}.${key}`;

/** A server that is not part of the application. */
export interface McpServer {
  readonly key: string;
  readonly name: string;
  readonly address: string;
  readonly on: boolean;
  /** Its address is not being changed. */
  readonly kept: boolean;
  readonly probe: Probe | undefined;
  /** What mcp.json says of it; a shared one is a row to edit. */
  readonly declared?: ManifestServer;
}

const SECRET_REASONS: Readonly<Record<string, TextKey>> = {
  key_unavailable: "admin:engines.key.vault_unavailable",
  undecryptable: "admin:engines.key.undecryptable",
  missing: "admin:engines.key.missing",
  not_migrated: "admin:engines.key.legacy_pending",
};

const formOf = (s: ServeurPartage): ServerForm => ({
  name: s.name,
  url: s.url ?? "",
  type: s.type,
  enabled: s.enabled,
  auth_mode: s.auth_mode ?? "",
  auth_user: s.auth_user ?? "",
  auth_secret: s.has_auth ? KEPT_KEY : "",
  headers: s.headers ?? [],
});
/** A row as the server reads it: named after its address when it has no name, an empty secret being the one kept. */
const bodyOf = ({ url = "", ...form }: Partial<ServerForm>): object => ({
  ...form,
  url: url.trim(),
  name: form.name?.trim() || mcpNameFromUrl(url),
  type: form.type || mcpTypeFromUrl(url),
  auth_secret: form.auth_secret === KEPT_KEY ? "" : form.auth_secret,
  headers: form.headers?.filter(({ name }) => name.trim()),
});

export function createMcpServers(
  b: BaseAdmin,
  { readField, writeField, savedValue, probes, probing }: Settings,
  { mcpManifest }: AdminMcp,
) {
  const { vue, ctx, e, http } = b;
  const { computed, ref } = vue;
  const { serverForms: forms } = e;
  const secretErrors = ref<Readonly<Record<string, string | undefined>>>({});
  /** What was found at the servers of mcp.json, by name. */
  const found = ref<Readonly<Record<string, Probe>>>({});

  /** Those of the application, however many entries mcp.json has for them. */
  const ownServers = computed(() => mcpManifest.value?.servers.filter((s) => s.role !== "external") ?? []);
  const ownTools = computed(() =>
    Object.values(mcpManifest.value?.live_categories ?? {}).reduce((sum, count) => sum + count, 0),
  );
  const serverName = (id: string): string =>
    forms.value[id]?.name?.trim() || mcpNameFromUrl(forms.value[id]?.url ?? "") || t("admin:mcp.new");
  /** In the order of the list: those of mcp.json, those shared, the one being added. */
  const mcpServers = computed<McpServer[]>(() => {
    const off = new Set(asStringArray(readField(OFF)));
    return [
      ...(mcpManifest.value?.servers ?? [])
        .filter((s) => s.role === "external")
        .map((s) => ({
          key: `${FILE}:${s.name}`,
          name: s.name,
          address: asString(s.url) || asString(s.command),
          on: s.enabled && !off.has(s.name),
          kept: true,
          probe: found.value[s.name],
          declared: s,
        })),
      ...Object.entries(forms.value).map(([id, form]) => ({
        key: id,
        name: serverName(id),
        address: form.url ?? "",
        on: form.enabled !== false,
        kept: form.url === savedValue(serverField(id, "url")),
        probe: probes.value[serverField(id, "url")],
      })),
    ];
  });
  function switchServer({ key, declared }: McpServer, on: boolean): void {
    if (!declared) {
      writeField(serverField(key, "enabled"), on);
      return;
    }
    const others = asStringArray(readField(OFF)).filter((name) => name !== declared.name);
    writeField(OFF, on ? others : [...others, declared.name].sort());
  }

  // ── Trying a server ──────────────────────────────────────────────────────
  type Tried = (typeof schemaReponseTestMcp)["_output"];
  async function ask(body: object, before?: Probe): Promise<{ probe?: Probe; reply?: Tried }> {
    const r = await http.post("/api/mcp/test", body, schemaReponseTestMcp);
    if (r.type !== "ok") {
      const refusal = failureText(r);
      return refusal === null ? { probe: before } : { probe: probed("down", refusal) };
    }
    const reply = r.value;
    if (!reply.ok) return { probe: probed("down", reply.error), reply };
    const { tools } = reply;
    return { probe: { ...probed("ok", t("admin:hosts.tools", { count: tools.length })), tools }, reply };
  }
  async function tryDeclared(name: string): Promise<void> {
    const before = found.value[name];
    const tell = (probe: Probe | undefined): void => {
      const { [name]: _former, ...others } = found.value;
      found.value = probe ? { ...others, [name]: probe } : others;
    };
    tell({ ...probed("busy"), tools: before?.tools });
    tell((await ask({ manifest: name }, before)).probe);
  }
  /** `detect`: its address was just typed, or "Test" pressed; where it answers and its name go in the form. */
  async function tryShared(id: string, detect: boolean): Promise<void> {
    const field = serverField(id, "url");
    const form = forms.value[id];
    const address = form?.url;
    if (!address?.trim()) return;
    const tell = probing(field);
    const before = probes.value[field];
    tell({ ...probed("busy"), tools: before?.tools });
    const own = id === NEW_ROW ? {} : { id: SHARED_ID + id };
    const { probe, reply } = await ask({ ...bodyOf(form!), ...own, shared: true, detect }, before);
    const current = readField(field) === address;
    if (detect && current) {
      if (reply?.url && reply.type) {
        writeField(field, reply.url);
        writeField(serverField(id, "type"), reply.type);
      }
      if (!form?.name) writeField(serverField(id, "name"), mcpNameFromUrl(address));
    }
    tell(probe);
    if (current) probing(field)(probe);
  }

  const trying = new Set<Promise<void>>();
  function tryServer({ key, declared }: McpServer, detect = false): Promise<void> {
    const attempt = (declared ? tryDeclared(declared.name) : tryShared(key, detect)).finally(() =>
      trying.delete(attempt),
    );
    trying.add(attempt);
    return attempt;
  }
  const serversTried = (): Promise<unknown> => Promise.all(trying);
  const serversInUse = computed(() => mcpServers.value.filter((s) => s.on && s.kept && s.address));
  const testServers = (): Promise<unknown> => Promise.all(serversInUse.value.map((s) => tryServer(s)));

  // ── List ─────────────────────────────────────────────────────────────────
  const list = createFormList(b, {
    block: "servers",
    forms,
    url: (id) => (id ? `${SHARED}/${SHARED_ID}${id}` : SHARED),
    added: schemaReponseServeurPartage.transform((reply) => (reply.server?.id ?? "").slice(SHARED_ID.length)),
    body: bodyOf,
    lacking: (id) =>
      forms.value[id]?.url?.trim() ? "" : t("admin:engines.no_address", { name: serverName(id) }),
    load: () => loadSharedServers(),
  });
  const loadSharedServers = pageReader(
    http,
    "loadSharedServers",
    SHARED,
    schemaReponseServeursPartages,
    ({ servers }) => {
      const rows = servers.map((s) => [s.id.slice(SHARED_ID.length), s] as const);
      secretErrors.value = Object.fromEntries(rows.map(([id, s]) => [id, s.secret_error]));
      list.take(Object.fromEntries(rows.map(([id, s]) => [id, formOf(s)])));
    },
  );
  /** Why the secret of a server is unusable, until another one is typed. */
  function serverSecretProblem(id: string): string {
    const reason = SECRET_REASONS[secretErrors.value[id] ?? ""];
    return reason && [KEPT_KEY, ""].includes(forms.value[id]?.auth_secret ?? "") ? t(reason) : "";
  }
  const removeServer = (id: string): Promise<void> =>
    list.remove(
      id,
      () =>
        ctx.openConfirm(
          t("admin:engines.remove_title", { name: serverName(id) }),
          t("admin:mcp.remove_body"),
          true,
          t("admin:engines.remove"),
        ),
      "admin:mcp.remove_failed",
    );

  return {
    ownServers,
    ownTools,
    mcpServers,
    serversInUse,
    serverName,
    switchServer,
    tryServer,
    testServers,
    serversTried,
    openedServer: list.opened,
    loadSharedServers,
    showServer: list.show,
    addServer: list.add,
    saveServers: list.save,
    removeServer,
    serverSecretProblem,
  };
}
