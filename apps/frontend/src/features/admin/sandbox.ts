// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/sandbox.ts — console › Sandbox: limits and policy, network profiles (collapsible cards, chips validated on entry, what their sandboxes see), account containers and cleanup. */
import {
  schemaReponseConteneurs,
  schemaReponseEtatExecuteurs,
  schemaReponseExecuteurs,
  schemaReponseExecuteursEcrits,
  schemaReponseNettoyageBacs,
  schemaReponseSanteDocker,
} from "@elpis/contracts";
import type { CompteProfilReseau, MachineReseau } from "@elpis/contracts";
import type { Ref } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { copyText } from "../../utils/dom";
import { readableProfile, storedTexts } from "../../utils/network-profile";
import { reportFailure, reportReadFailure } from "./failure";
import { DEFAULT_DISK, DEFAULT_JOBS } from "./state";
import type { BaseAdmin, EditedExecConfig, EditedNetworkProfile } from "./state";
import { domainsWithoutAddress, IPV4, isHardenedProfile, appliedRules } from "./network-view";
import { rulesText } from "./network-labels";
import type { ViewContext, ServerState } from "./network-view";
import { loadFailed, loadSucceeded } from "./load-tracking";
import { trimEndChars } from "@elpis/common/text-slicing";

type SandboxContainer = (typeof schemaReponseConteneurs._output)["containers"][number];
interface DockerHealth {
  daemon_ok: boolean;
  error?: string;
  hint?: string;
  server_version?: unknown;
  image?: string;
  image_loaded?: boolean;
  image_hint?: string;
  archive_available?: boolean;
  archive_path?: string | null;
  [key: string]: unknown;
}
interface StaleContainer {
  container?: string;
  username?: string;
  user_id?: number | string;
  [key: string]: unknown;
}
type ListKey = "ips" | "domains" | "ports" | "dns";
type ProtectionKey = "block_metadata" | "block_lan" | "block_host";

/** Protections of an open profile: when ticked, its sandboxes run without sudo. */
export const NETWORK_PROTECTIONS: readonly { key: ProtectionKey; label: TextKey; title: TextKey }[] =
  Object.freeze([
    {
      key: "block_metadata",
      label: "admin:sandbox.protections.metadata.label",
      title: "admin:sandbox.protections.metadata.title",
    },
    {
      key: "block_lan",
      label: "admin:sandbox.protections.lan.label",
      title: "admin:sandbox.protections.lan.title",
    },
    {
      key: "block_host",
      label: "admin:sandbox.protections.host.label",
      title: "admin:sandbox.protections.host.title",
    },
  ]);

interface NetField {
  key: ListKey;
  label: TextKey;
  ph: TextKey;
  /** Help shown under the field; `title` keeps the detail. */
  help: TextKey;
  title: TextKey;
  quick?: { label: TextKey; values: number[] }[];
}

const NET_FIELDS: readonly NetField[] = Object.freeze([
  {
    key: "ips",
    label: "admin:sandbox.fields.ips.label",
    ph: "admin:sandbox.fields.ips.placeholder",
    help: "admin:sandbox.fields.ips.help",
    title: "admin:sandbox.fields.ips.title",
  },
  {
    key: "domains",
    label: "admin:sandbox.fields.domains.label",
    ph: "admin:sandbox.fields.domains.placeholder",
    help: "admin:sandbox.fields.domains.help",
    title: "admin:sandbox.fields.domains.title",
  },
  {
    key: "ports",
    label: "admin:sandbox.fields.ports.label",
    ph: "admin:sandbox.fields.ports.placeholder",
    help: "admin:sandbox.fields.ports.help",
    title: "admin:sandbox.fields.ports.title",
    quick: [
      { label: "admin:sandbox.fields.quick_web", values: [80, 443] },
      { label: "admin:sandbox.fields.quick_ssh", values: [22] },
    ],
  },
  {
    key: "dns",
    label: "admin:sandbox.fields.dns.label",
    ph: "admin:sandbox.fields.dns.placeholder",
    help: "admin:sandbox.fields.dns.help",
    title: "admin:sandbox.fields.dns.title",
  },
]);

/** Git rule of a profile: what the Git relay attaches to its sandboxes, whatever the network mode. */
export const GIT_ACCESS: readonly { key: string; label: TextKey; title: TextKey; help: TextKey }[] =
  Object.freeze([
    {
      key: "all",
      label: "admin:sandbox.git.all.label",
      title: "admin:sandbox.git.all.title",
      help: "admin:sandbox.git.all.help",
    },
    {
      key: "servers",
      label: "admin:sandbox.git.servers.label",
      title: "admin:sandbox.git.servers.title",
      help: "admin:sandbox.git.servers.title",
    },
    {
      key: "accounts",
      label: "admin:sandbox.git.accounts.label",
      title: "admin:sandbox.git.accounts.title",
      help: "admin:sandbox.git.accounts.help",
    },
  ]);

/** Help shown for a profile's network mode. */
const MODE_HELP: Readonly<Record<string, TextKey>> = {
  none: "admin:sandbox.mode.none",
  allowlist_ip: "admin:sandbox.mode.allowlist",
  bridge: "admin:sandbox.mode.bridge",
};
/** Tabs of the "What the sandboxes see" panel. */
export const NETWORK_VIEWS = ["graphe", "tableau", "regles"] as const;
export type NetworkView = (typeof NETWORK_VIEWS)[number];
const GIT_SERVER =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[1-9][0-9]{0,4})?(?:\/[A-Za-z0-9._~-]+)*$/;

/** Git server entered, normalized (`https://` and `.git` removed, host lowercased, path as is); `null` if it cannot be read. */
function gitServerEntered(raw: string): string | null {
  let s = trimEndChars(raw.trim().replace(/^https?:\/\//i, ""), "/");
  if (s.toLowerCase().endsWith(".git")) s = s.slice(0, -4);
  const slash = s.indexOf("/");
  s = slash < 0 ? s.toLowerCase() : s.slice(0, slash).toLowerCase() + s.slice(slash);
  const port = /^[^/]*:([0-9]+)(?:\/|$)/.exec(s)?.[1];
  if (port !== undefined && Number(port) > 65535) return null;
  return GIT_SERVER.test(s) && !s.split("/").some((x) => x === "." || x === "..") ? s : null;
}

const DOMAIN = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/** The server re-validates everything; here a typo is only found at the save's 400. */
function normalizeValue(key: ListKey, raw: unknown): { value: string | number | null } | { error: string } {
  const s = String(raw || "").trim();
  if (!s) return { value: null };
  if (key === "ports") {
    if (!/^\d{1,5}$/.test(s)) return { error: t("admin:sandbox.errors.not_port", { s }) };
    const n = parseInt(s, 10);
    if (n < 1 || n > 65535) return { error: t("admin:sandbox.errors.port_range", { s }) };
    return { value: n };
  }
  if (key === "dns") {
    if (!IPV4.test(s)) return { error: t("admin:sandbox.errors.dns_ipv4", { s }) };
    return { value: s };
  }
  if (key === "domains") {
    let d = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split("/")[0] ?? "";
    d = (d.split("?")[0] ?? "").split("@").pop() ?? "";
    d = d.replace(/:\d+$/, "").toLowerCase().replace(/\.$/, "");
    if (!DOMAIN.test(d)) return { error: t("admin:sandbox.errors.not_domain", { s }) };
    return { value: d };
  }
  const [addr = "", prefix, ...extra] = s.split("/");
  if (extra.length || !IPV4.test(addr)) return { error: t("admin:sandbox.errors.not_ip_or_network", { s }) };
  if (prefix !== undefined && (!/^\d{1,2}$/.test(prefix) || parseInt(prefix, 10) > 32))
    return { error: t("admin:sandbox.errors.bad_prefix", { s }) };
  return { value: s };
}

export function netModeKey(prof: Pick<EditedNetworkProfile, "mode">): string {
  return prof.mode === "bridge" ? "open" : prof.mode === "allowlist_ip" ? "filter" : "block";
}
export function netModeLabel(prof: Pick<EditedNetworkProfile, "mode">): string {
  return prof.mode === "bridge"
    ? t("admin:sandbox.mode_label.open")
    : prof.mode === "allowlist_ip"
      ? t("admin:sandbox.mode_label.list")
      : t("admin:sandbox.mode_label.blocked");
}
export function netModeIcon(prof: Pick<EditedNetworkProfile, "mode">): string {
  return prof.mode === "bridge"
    ? "ph-globe-hemisphere-west"
    : prof.mode === "allowlist_ip"
      ? "ph-funnel"
      : "ph-prohibit";
}
export function netPortsMode(prof: EditedNetworkProfile): string {
  return prof._portsMode || ((prof.ports || []).length ? "list" : "all");
}

/** Reports of a write already done: a missing or unexpected field does not undo it. */
const schemaWritten = schemaReponseExecuteursEcrits.partial().catch({});
const schemaCleanup = schemaReponseNettoyageBacs.partial().catch({});

export function createSandboxAdmin(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { computed, ref } = vue;
  const { showToast, openConfirm } = ctx;
  const { execConfig } = e;
  const execLoading = ref(false);
  const execLoaded = ref(false);
  const execHealthcheck: Ref<DockerHealth | null> = ref(null);
  const sandboxContainers: Ref<SandboxContainer[]> = ref([]);
  const staleNetContainers: Ref<StaleContainer[]> = ref([]);
  const staleNetBusy = ref(false);
  /** Resolution state of filtered profiles' domains: per profile then per domain (`[]` unresolvable, `null` no answer). */
  const domainStates: Ref<Record<string, Record<string, string[] | null>>> = ref({});
  /** Accounts and effective profile of their sandbox; `null` until the state is read. */
  const networkAccounts: Ref<CompteProfilReseau[] | null> = ref(null);
  /** Machine reading, what the "host" protection refuses; `null` if missing. */
  const netMachine: Ref<MachineReseau | null> = ref(null);
  /** State of `/api/admin/executors/status`: awaiting, failed or received. */
  const netState: Ref<ServerState> = ref("pending");
  /** Declared remote tool hosts: their sandboxes receive their host's addresses, not those read here. */
  const remoteHosts = ref(false);
  /** What a profile's view knows beyond the edited profile: sudo, machine, domain addresses by name, server state. */
  const networkContext = computed<ViewContext>(() => ({
    sudo: execConfig.value.allow_sudo,
    machine: netMachine.value,
    domains: Object.assign({}, ...Object.values(domainStates.value)) as Record<string, string[] | null>,
    state: netState.value,
  }));
  let profileCounter = 0;
  /** Saves started since loading: a state requested before the last one is ignored. */
  let stateGeneration = 0;

  /** Textarea "one flag per line" ↔ `extra_run_args` list. */
  const execExtraArgsText = computed({
    get: () => (execConfig.value.extra_run_args || []).join("\n"),
    set: (v: string) => {
      execConfig.value.extra_run_args = String(v || "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    },
  });

  /** UI fields of a profile (drafts, errors, stable key): prefixed "_" and removed from the saved record. */
  function decorateProfile(
    p: Partial<EditedNetworkProfile> & { id: string; name: string; mode: string },
  ): EditedNetworkProfile {
    return {
      domains: [],
      ports: [],
      dns: [],
      ips: [],
      ...p,
      _uid: `np${++profileCounter}`,
      _loadedId: p.id,
      _open: false,
      _tab: "graphe",
      _portsMode: (p.ports || []).length ? "list" : "all",
      _draft: { ips: "", domains: "", ports: "", dns: "", git_servers: (p.git_servers || []).join("\n") },
      _err: { ips: "", domains: "", ports: "", dns: "", git_servers: "" },
    };
  }

  /** Readable summary of the rules, shown on the folded card. */
  function netProfileSummary(prof: EditedNetworkProfile): string {
    if (prof.mode === "none") return t("admin:sandbox.summary.none");
    if (prof.mode === "bridge") {
      const refused = NETWORK_PROTECTIONS.filter((x) => prof[x.key] === true).map((x) =>
        t(x.label).toLowerCase(),
      );
      return refused.length
        ? t("admin:sandbox.summary.internet_except", { list: refused.join(", ") })
        : t("admin:sandbox.summary.everything");
    }
    const n = (a: unknown[] | undefined): number => (a || []).length;
    const parts: string[] = [];
    if (n(prof.ips)) parts.push(t("admin:sandbox.summary.networks", { count: n(prof.ips) }));
    if (n(prof.domains)) parts.push(t("admin:sandbox.summary.domains", { count: n(prof.domains) }));
    parts.push(
      netPortsMode(prof) === "list" && n(prof.ports)
        ? t("admin:sandbox.summary.ports", { ports: prof.ports.join(", ") })
        : t("admin:sandbox.summary.all_ports"),
    );
    if (n(prof.dns)) parts.push(t("admin:sandbox.summary.dns", { value: n(prof.dns) }));
    return parts.join(" · ");
  }
  /** Refusal reason from the server, visible on the folded card (otherwise found at the 400, after folding everything). */
  function netProfileIssue(prof: EditedNetworkProfile): string {
    if (!prof.name || !String(prof.name).trim()) return t("admin:sandbox.issues.no_name");
    if (!/^[a-z0-9_-]+$/.test(String(prof.id || ""))) return t("admin:sandbox.issues.invalid_id");
    if (prof.mode === "allowlist_ip" && !(prof.ips || []).length && !(prof.domains || []).length) {
      return t("admin:sandbox.issues.empty");
    }
    return "";
  }
  /** When a card closes, drafts still being typed are validated (they would be lost). */
  function toggleProfile(prof: EditedNetworkProfile): void {
    if (prof._open) {
      for (const f of NET_FIELDS) commitNetValue(prof, f.key);
      if (prof.git_access === "servers") commitGitServers(prof);
    }
    prof._open = !prof._open;
  }

  function execConfigPayload(): Record<string, unknown> {
    const c = execConfig.value;
    return {
      ...c,
      network_profiles: (c.network_profiles || []).map((p) => {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(p)) if (k.charAt(0) !== "_") out[k] = p[k];
        Object.assign(out, storedTexts(p));
        // "All" forces the list empty: a hidden leftover list must not be sent silently.
        out["ports"] = netPortsMode(p) === "list" ? p.ports || [] : [];
        return out;
      }),
    };
  }
  function setPortsMode(prof: EditedNetworkProfile, mode: string): void {
    prof._portsMode = mode;
    if (mode === "all") {
      prof.ports = [];
      prof._err["ports"] = "";
      prof._draft["ports"] = "";
    }
  }
  function setProfileMode(prof: EditedNetworkProfile, mode: string): void {
    if (prof.id === "isolated") return;
    prof.mode = mode;
  }

  /** Adds the field's draft to the list, several values at once; refused values stay in the field with the reason. */
  function commitNetValue(prof: EditedNetworkProfile, key: ListKey): void {
    const draft = String(prof._draft[key] || "").trim();
    prof._err[key] = "";
    if (!draft) return;
    const list = prof[key];
    const refusedList: string[] = [];
    let firstError = "";
    for (const part of draft.split(/[\s,;]+/).filter(Boolean)) {
      const res = normalizeValue(key, part);
      if ("error" in res) {
        refusedList.push(part);
        if (!firstError) firstError = res.error;
        continue;
      }
      if (res.value === null) continue;
      if (!list.some((x) => String(x) === String(res.value))) list.push(res.value);
    }
    prof._draft[key] = refusedList.join(" ");
    prof._err[key] = refusedList.length ? firstError : "";
  }
  /** Git servers of the draft, one per line: unreadable ones stay in the field with the reason. */
  function commitGitServers(prof: EditedNetworkProfile): void {
    const kept: string[] = [];
    const refused: string[] = [];
    for (const part of String(prof._draft["git_servers"] || "")
      .split(/[\s,;]+/)
      .filter(Boolean)) {
      const v = gitServerEntered(part);
      if (v === null) refused.push(part);
      else if (!kept.includes(v)) kept.push(v);
    }
    prof.git_servers = kept;
    prof._draft["git_servers"] = [...kept, ...refused].join("\n");
    prof._err["git_servers"] = refused.length
      ? t("admin:sandbox.git_server_unreadable", { server: refused.join(", ") })
      : "";
  }
  function removeNetValue(prof: EditedNetworkProfile, key: ListKey, index: number): void {
    prof[key].splice(index, 1);
    prof._err[key] = "";
  }
  function addNetPreset(
    prof: EditedNetworkProfile,
    key: ListKey,
    values: readonly (string | number)[],
  ): void {
    for (const v of values) if (!prof[key].some((x) => String(x) === String(v))) prof[key].push(v);
    prof._err[key] = "";
  }
  function addNetworkProfile(): void {
    const index = execConfig.value.network_profiles.length;
    const p = decorateProfile({
      id: `profil_${index}`,
      name: t("admin:sandbox.profile_name", { name: index + 1 }),
      mode: "allowlist_ip",
      description: "",
      block_metadata: true,
      block_lan: false,
      block_host: true,
    });
    p._open = true;
    execConfig.value.network_profiles.push(p);
  }
  /** Git rule of the fallback profile, as edited: the delete message names it. */
  function isolatedGitRule(): string {
    const isolated = execConfig.value.network_profiles.find((q) => q.id === "isolated");
    const access = GIT_ACCESS.find((x) => x.key === (isolated?.git_access || "all"));
    return t(access?.label ?? "admin:sandbox.git.all.label").toLowerCase();
  }

  async function removeNetworkProfile(index: number): Promise<void> {
    const p = execConfig.value.network_profiles[index];
    if (p && p.id === "isolated") {
      showToast(t("admin:sandbox.isolated_protected"), "warning");
      return;
    }
    const ok = await openConfirm(
      t("admin:sandbox.remove_title"),
      t("admin:sandbox.remove_body", { name: p?.name, git: isolatedGitRule() }),
      true,
      t("common:actions.delete"),
    );
    if (!ok) return;
    execConfig.value.network_profiles.splice(index, 1);
  }

  async function recreateStaleNetContainers(): Promise<void> {
    if (!staleNetContainers.value.length || staleNetBusy.value) return;
    staleNetBusy.value = true;
    let succeeded = 0;
    try {
      for (const c of staleNetContainers.value) {
        const r = await http.request(`/api/admin/sandbox/containers/${c.user_id}`, { method: "DELETE" });
        if (r.type === "ok") succeeded++;
      }
      showToast(
        succeeded === staleNetContainers.value.length
          ? t("admin:sandbox.containers_recreated", { done: succeeded })
          : t("admin:sandbox.containers_partial", {
              done: succeeded,
              total: staleNetContainers.value.length,
            }),
        succeeded ? "success" : "error",
      );
      staleNetContainers.value = [];
      await loadSandboxContainers();
    } finally {
      staleNetBusy.value = false;
    }
  }

  async function loadExecConfig(): Promise<void> {
    execLoading.value = true;
    try {
      const r = await http.request("/api/admin/executors", {}, { schema: schemaReponseExecuteurs });
      if (r.type !== "ok") {
        loadFailed(
          "loadExecConfig",
          r.type === "network" ? t("admin:fields.network_error") : t("admin:sandbox.exec_unavailable"),
          () => loadExecConfig(),
        );
        return;
      }
      const data = r.value;
      const cfg = data.config;
      const limits = Object.keys(cfg.limits || {}).length
        ? cfg.limits
        : { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 };
      const next: EditedExecConfig = {
        // The image lives at the root of the response; it is read-only (config.json is authoritative).
        image: data.image || "",
        limits: limits,
        force_user_docker: !!cfg.force_user_docker,
        idle_kill_hours: cfg.idle_kill_hours || 24,
        network_profiles: (cfg.network_profiles || []).map((p) =>
          decorateProfile({ ...readableProfile(p), ports: p.ports as (string | number)[] }),
        ),
        exec_user: cfg.exec_user || "10001:10001",
        runtime: cfg.runtime || "",
        extra_run_args: cfg.extra_run_args || [],
        allow_sudo: cfg.allow_sudo !== false,
        jobs: { ...DEFAULT_JOBS, ...cfg.jobs },
        disk: { ...DEFAULT_DISK, ...cfg.disk },
      };
      execConfig.value = next;
      links.markAdminStoreClean("exec");
      execLoaded.value = true;
      loadSucceeded("loadExecConfig");
      await loadExecHealthcheck();
      await loadSandboxContainers();
      void loadExecStatus();
    } catch (err) {
      loadFailed("loadExecConfig", err instanceof Error ? err.message : String(err), () => loadExecConfig());
    } finally {
      execLoading.value = false;
    }
  }
  /** Resolved domains, containers to recreate, accounts and machine reading, in the background: a slow resolution does not hold the page; a failure is shown by the view. */
  async function loadExecStatus(): Promise<void> {
    const generation = stateGeneration;
    const r = await http.request("/api/admin/executors/status", {}, { schema: schemaReponseEtatExecuteurs });
    if (generation !== stateGeneration) return;
    if (r.type !== "ok") {
      netState.value = "failed";
      return;
    }
    const d = r.value;
    domainStates.value = d.domains_status;
    networkAccounts.value = d.accounts;
    netMachine.value = d.machine;
    remoteHosts.value = d.remote_toolhosts;
    netState.value = "loaded";
    if (d.stale_containers.length) staleNetContainers.value = d.stale_containers as StaleContainer[];
  }
  /** A profile's domains without an address right now (unresolved, or no answer in time). */
  function unresolvedDomains(prof: EditedNetworkProfile): string[] {
    return domainsWithoutAddress(prof, networkContext.value);
  }
  /** Accounts whose sandbox follows this profile, linked by its saved id. */
  function profileAccounts(prof: EditedNetworkProfile): CompteProfilReseau[] {
    return (networkAccounts.value ?? []).filter((c) => c.profile_id === prof._loadedId);
  }
  /** Id changed while accounts follow the profile: on save, they go back to the isolated profile; `""` otherwise. */
  function idWarning(prof: EditedNetworkProfile): string {
    const n = prof.id === prof._loadedId ? 0 : profileAccounts(prof).length;
    if (n === 0) return "";
    return t("admin:sandbox.id_changed", { count: n, id: prof._loadedId });
  }
  /** Hardened profile sandboxes: without sudo, read-only system. */
  function withoutSudo(prof: EditedNetworkProfile): boolean {
    return isHardenedProfile(prof, execConfig.value.allow_sudo);
  }
  function modeHelp(prof: EditedNetworkProfile): string {
    return (
      (prof.id === "isolated" ? t("admin:sandbox.fallback_help") + " " : "") +
      (MODE_HELP[prof.mode] ? t(MODE_HELP[prof.mode]!) : "")
    );
  }
  function gitAccessHelp(prof: EditedNetworkProfile): string {
    const help = GIT_ACCESS.find((g) => g.key === (prof.git_access || "all"))?.help;
    return help ? t(help) : "";
  }
  function chooseNetworkView(prof: EditedNetworkProfile, view: NetworkView): void {
    prof._tab = view;
  }
  /** Copies the rules a profile's sandbox would now receive. */
  async function copyNetworkRules(prof: EditedNetworkProfile): Promise<void> {
    const r = appliedRules(prof, networkContext.value);
    if (r.kind !== "rules") return;
    try {
      await copyText(rulesText(r));
      showToast(t("admin:sandbox.rules_copied"), "success");
    } catch {
      showToast(t("admin:sandbox.copy_failed"), "error");
    }
  }
  async function loadExecHealthcheck(): Promise<void> {
    const r = await http.request(
      "/api/admin/executors/healthcheck",
      {},
      { schema: schemaReponseSanteDocker },
    );
    execHealthcheck.value = r.type === "ok" ? r.value : null;
  }
  /** The detail of a server refusal (profile validation rules) keeps its own toast; the summary is the page's. */
  async function saveExecConfig(): Promise<boolean> {
    execLoading.value = true;
    stateGeneration++;
    try {
      // A draft still in a field would be lost: validated first, as if the operator had pressed Enter.
      for (const p of execConfig.value.network_profiles || []) {
        if (p._draft && p.git_access === "servers") commitGitServers(p);
        if (p.mode !== "allowlist_ip" || !p._draft) continue;
        for (const f of NET_FIELDS) commitNetValue(p, f.key);
      }
      const r = await http.request(
        "/api/admin/executors",
        { method: "POST" },
        { json: { executors: execConfigPayload() }, schema: schemaWritten },
      );
      if (r.type !== "ok") {
        const detail =
          r.type === "rejected" || r.type === "forbidden" || r.type === "conflict" ? r.error.detail : null;
        if (detail !== null) showToast(t("admin:sandbox.save_refused", { detail }), "error");
        else
          reportFailure(ctx, r, t("admin:sandbox.save_failed"), {
            ambigu: t("admin:sandbox.save_unconfirmed"),
          });
        return false;
      }
      const d = r.value;
      for (const p of execConfig.value.network_profiles) p._loadedId = p.id;
      for (const w of d.warnings ?? []) showToast(w, "warning");
      staleNetContainers.value = (d.stale_containers ?? []) as typeof staleNetContainers.value;
      await loadExecHealthcheck();
      void loadExecStatus();
      return true;
    } finally {
      execLoading.value = false;
    }
  }

  async function loadSandboxContainers(): Promise<void> {
    const r = await http.request("/api/admin/sandbox/containers", {}, { schema: schemaReponseConteneurs });
    if (r.type === "ok") sandboxContainers.value = r.value.containers;
    else {
      reportReadFailure(ctx, r, t("admin:sandbox.containers.unavailable"));
      sandboxContainers.value = [];
    }
  }
  async function adminStopUserSandbox(userId: number | string | null): Promise<void> {
    const ok = await openConfirm(
      t("admin:sandbox.containers.stop_title"),
      t("admin:sandbox.containers.stop_body", { userId }),
      false,
      t("admin:sandbox.containers.stop"),
    );
    if (!ok) return;
    const r = await http.request(`/api/admin/sandbox/containers/${userId}/stop`, { method: "POST" });
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:sandbox.containers.failed"), { detail: true });
      return;
    }
    showToast(t("admin:sandbox.containers.stopped"), "success");
    await loadSandboxContainers();
  }
  async function adminDestroyUserSandbox(userId: number | string | null): Promise<void> {
    const ok = await openConfirm(
      t("admin:sandbox.containers.destroy_title"),
      t("admin:sandbox.containers.destroy_body", { userId }),
      true,
      t("admin:sandbox.containers.destroy"),
    );
    if (!ok) return;
    const r = await http.request(`/api/admin/sandbox/containers/${userId}`, { method: "DELETE" });
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:sandbox.containers.failed"), { detail: true });
      return;
    }
    showToast(t("admin:sandbox.containers.destroyed"), "success");
    await loadSandboxContainers();
  }
  async function triggerSandboxGc(): Promise<void> {
    const ok = await openConfirm(
      t("admin:sandbox.gc.title"),
      t("admin:sandbox.gc.body"),
      false,
      t("admin:sandbox.gc.run"),
    );
    if (!ok) return;
    const r = await http.request("/api/admin/sandbox/gc", { method: "POST" }, { schema: schemaCleanup });
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:sandbox.gc.failed"), { detail: true });
      return;
    }
    showToast(t("admin:sandbox.gc.done", { value: (r.value.stopped ?? []).length }), "success");
    await loadSandboxContainers();
  }

  return {
    execLoading,
    execLoaded,
    execConfig,
    execHealthcheck,
    execExtraArgsText,
    sandboxContainers,
    staleNetContainers,
    staleNetBusy,
    recreateStaleNetContainers,
    domainStates,
    unresolvedDomains,
    networkAccounts,
    networkContext,
    remoteHosts,
    profileAccounts,
    idWarning,
    withoutSudo,
    modeHelp,
    gitAccessHelp,
    chooseNetworkView,
    copyNetworkRules,
    netProtections: NETWORK_PROTECTIONS,
    gitAccess: GIT_ACCESS,
    commitGitServers,
    addNetworkProfile,
    removeNetworkProfile,
    netFields: NET_FIELDS,
    netPortsMode,
    setPortsMode,
    setProfileMode,
    commitNetValue,
    removeNetValue,
    addNetPreset,
    toggleProfile,
    netModeKey,
    netModeLabel,
    netModeIcon,
    netProfileSummary,
    netProfileIssue,
    loadExecConfig,
    loadExecHealthcheck,
    saveExecConfig,
    loadSandboxContainers,
    adminStopUserSandbox,
    adminDestroyUserSandbox,
    triggerSandboxGc,
    execConfigPayload,
  };
}
