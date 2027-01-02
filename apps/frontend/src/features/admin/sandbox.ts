// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/sandbox.ts — console › Sandbox: limits and policy, network profiles and the groups they link (a destination tested by the host), account containers and cleanup. */
import {
  networkTestReplySchema,
  schemaReponseConteneurs,
  schemaReponseEtatExecuteurs,
  schemaReponseExecuteurs,
  schemaReponseExecuteursEcrits,
  schemaReponseNettoyageBacs,
  schemaReponseSanteDocker,
} from "@elpis/contracts";
import type { CompteProfilReseau, NetworkGroup, NetworkTestReply } from "@elpis/contracts";
import { shallowRef } from "vue";
import type { Ref } from "vue";

import { formatList } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { readableProfile, storedTexts } from "../../utils/network-profile";
import { saveBlock, send, whileBusy } from "./failure";
import { DEFAULT_DISK, DEFAULT_JOBS } from "./state";
import type { BaseAdmin, EditedExecConfig, Saved } from "./state";
import { isFallback, networkMode, ranges } from "./network-view";
import type { AddressRange, EditedNetworkProfile } from "./network-view";
import { loadFailed, loadSucceeded, pageReader } from "./load-tracking";

type SandboxContainer = (typeof schemaReponseConteneurs._output)["containers"][number];
type DockerHealth = typeof schemaReponseSanteDocker._output;
interface StaleContainer {
  container?: string;
  username?: string;
  user_id?: number | string;
  [key: string]: unknown;
}

/** What ends the sandbox of an account. */
const ENDS = {
  stop: {
    method: "POST",
    path: "/stop",
    title: "admin:containers.stop_title",
    body: "admin:containers.stop_body",
    act: "admin:containers.stop",
    done: "admin:containers.stop_done",
  },
  delete: {
    method: "DELETE",
    path: "",
    title: "admin:containers.delete_title",
    body: "admin:containers.delete_body",
    act: "common:actions.delete",
    done: "admin:containers.delete_done",
  },
} as const;

/** A profile as it is saved. */
function savedProfile({ _shown, ...stored }: EditedNetworkProfile): Record<string, unknown> {
  return { ...stored, ...storedTexts({ ...stored, _shown }), mode: networkMode(stored) };
}

/** Name of a new item: the first number that no other one carries. */
function numbered(key: TextKey, others: readonly { name: string }[]): string {
  for (let n = 1; ; n++) {
    const name = t(key, { n });
    if (others.every((o) => o.name !== name)) return name;
  }
}

/** Reports of a write already done: a missing or unexpected field does not undo it. */
const schemaWritten = schemaReponseExecuteursEcrits.partial().catch({});
const schemaCleanup = schemaReponseNettoyageBacs.partial().catch({});

export function createSandboxAdmin(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { ref } = vue;
  const { showToast, openConfirm } = ctx;
  const { execConfig } = e;
  const execHealthcheck: Ref<DockerHealth | null> = ref(null);
  /** `null`: the list could not be read. */
  const sandboxContainers: Ref<SandboxContainer[] | null> = ref(null);
  const staleNetContainers: Ref<StaleContainer[]> = ref([]);
  const staleNetBusy = ref(false);
  /** Accounts by the effective profile of their sandbox; `null` until the state is read. */
  const networkAccounts: Ref<ReadonlyMap<string, CompteProfilReseau[]> | null> = ref(null);
  /** Addresses of the machine hosting Elpis; empty until the state is read. */
  const machineRanges = shallowRef<readonly AddressRange[]>([]);
  /** `/api/admin/executors/status`, or its reading of the machine, failed. */
  const networkStateFailed = ref(false);
  /** Declared remote tool hosts: their sandboxes follow their host's addresses, not those read here. */
  const remoteHosts = ref(false);
  /** Saves made since loading: a state requested before the last one is ignored. */
  let stateGeneration = 0;
  /** Settings as they were read or saved, in the shape they are edited in. */
  let savedExec = JSON.stringify(execConfig.value);

  function execConfigPayload(): Record<string, unknown> {
    const c = execConfig.value;
    return { ...c, network_profiles: c.network_profiles.map(savedProfile) };
  }

  // Ids of their own: under that of a deleted item, its accounts or its links would come back.
  const newId = (kind: string): string => `${kind}_${Date.now().toString(36)}`;
  /** Links a group to a profile, or takes the link off; in the order of the groups, so that the way back changes nothing. */
  function linkGroup(prof: EditedNetworkProfile, id: string, linked: boolean): void {
    const wanted = new Set([...prof.groups.filter((g) => g !== id), ...(linked ? [id] : [])]);
    prof.groups = execConfig.value.network_groups.map((g) => g.id).filter((g) => wanted.has(g));
  }
  /** New group, linked at once to the profile on screen when it can be. */
  function addNetworkGroup(prof: EditedNetworkProfile, addresses: string[]): NetworkGroup {
    const list = execConfig.value.network_groups;
    const group = { id: newId("group"), name: numbered("admin:network.groups.numbered", list), addresses };
    list.push(group);
    if (!isFallback(prof)) linkGroup(prof, group.id, true);
    return group;
  }
  function addNetworkProfile(): EditedNetworkProfile {
    const list = execConfig.value.network_profiles;
    const profile = {
      id: newId("profile"),
      name: numbered("admin:network.profiles.numbered", list),
      description: "",
      mode: "none",
      groups: [],
      ports: [],
      dns: [],
      git_access: "all",
      git_servers: [],
      block_metadata: true,
      block_lan: true,
      block_host: true,
    };
    list.push(profile);
    return profile;
  }
  /** Takes a profile out; the function puts it back in its place. */
  function removeNetworkProfile(prof: EditedNetworkProfile): () => void {
    const list = execConfig.value.network_profiles;
    const at = list.indexOf(prof);
    list.splice(at, 1);
    return () => void list.splice(at, 0, prof);
  }
  /** Takes a group out with its links; the function puts them back. */
  function removeNetworkGroup(group: NetworkGroup): () => void {
    const list = execConfig.value.network_groups;
    const at = list.indexOf(group);
    const links = execConfig.value.network_profiles.filter((p) => p.groups.includes(group.id));
    list.splice(at, 1);
    for (const p of links) linkGroup(p, group.id, false);
    return () => {
      list.splice(at, 0, group);
      for (const p of links) linkGroup(p, group.id, true);
    };
  }
  /** What is asked to the host for a destination, under a profile and groups being edited. */
  const networkTestBody = (prof: EditedNetworkProfile, destination: string): Record<string, unknown> => ({
    destination,
    profile: savedProfile(prof),
    groups: execConfig.value.network_groups,
  });
  /** What the host would answer on it, nothing being saved nor joined; or why there is no answer. */
  async function testNetwork(body: Record<string, unknown>): Promise<NetworkTestReply | string> {
    const r = await http.post("/api/admin/executors/network-test", body, networkTestReplySchema);
    if (r.type === "ok") return r.value;
    return t(r.type === "rejected" ? "admin:network.test.unreadable" : "admin:network.test.failed");
  }
  /** Values that a list refused, still in its field when it goes off the screen. */
  function networkValuesLeft(values: string, problem: string): void {
    showToast(t("admin:network.values.left", { values, problem }), "warning");
  }

  async function recreateStaleNetContainers(): Promise<void> {
    const targets = staleNetContainers.value;
    if (!targets.length || staleNetBusy.value) return;
    const names = formatList(targets.map((c) => c.username || `#${c.user_id}`));
    const ok = await openConfirm(
      t("admin:sandbox.alerts.recreate_title", { count: targets.length }),
      t("admin:sandbox.alerts.recreate_text", { names }),
      true,
      t("admin:sandbox.alerts.recreate"),
    );
    if (!ok) return;
    await whileBusy(staleNetBusy, async () => {
      const left: StaleContainer[] = [];
      for (const c of targets) {
        const r = await http.delete(`/api/admin/sandbox/containers/${c.user_id}`);
        if (r.type !== "ok") left.push(c);
      }
      const count = targets.length - left.length;
      if (left.length)
        showToast(t("admin:sandbox.containers_partial", { done: count, total: targets.length }), "error");
      else showToast(t("admin:sandbox.containers_recreated", { count }), "success");
      staleNetContainers.value = left;
      await loadSandboxContainers();
    });
  }

  /** Goes back to the settings as they were read or saved. */
  function restoreExecConfig(): void {
    execConfig.value = JSON.parse(savedExec) as EditedExecConfig;
    links.markAdminStoreClean("exec");
  }
  async function loadExecConfig(): Promise<void> {
    try {
      const r = await http.get("/api/admin/executors", schemaReponseExecuteurs);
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
        idle_kill_hours: cfg.idle_kill_hours ?? 24,
        network_groups: cfg.network_groups,
        network_profiles: cfg.network_profiles.map((p) => ({
          git_access: "all",
          git_servers: [],
          ...readableProfile(p),
          block_metadata: p.mode !== "bridge" || p.block_metadata === true,
          block_lan: p.mode !== "bridge" || p.block_lan === true,
          block_host: p.mode !== "bridge" || p.block_host === true,
          // The link to a group that is no more opens nothing: it is not kept.
          groups: p.groups.filter((id) => cfg.network_groups.some((g) => g.id === id)),
          ports: p.ports as (string | number)[],
        })),
        exec_user: cfg.exec_user || "10001:10001",
        runtime: cfg.runtime || "",
        extra_run_args: cfg.extra_run_args || [],
        allow_sudo: cfg.allow_sudo !== false,
        jobs: { ...DEFAULT_JOBS, ...cfg.jobs },
        disk: { ...DEFAULT_DISK, ...cfg.disk },
      };
      // What is being edited is not lost to an answer that comes late.
      const kept = e.adminPristine.value.exec;
      if (kept === null || kept === links.storeSnapshot("exec")) {
        execConfig.value = next;
        links.markAdminStoreClean("exec");
        savedExec = JSON.stringify(next);
      }
      loadSucceeded("loadExecConfig");
      void loadExecStatus();
      await loadExecHealthcheck();
    } catch (err) {
      loadFailed("loadExecConfig", err instanceof Error ? err.message : String(err), () => loadExecConfig());
    }
  }
  /** Containers to recreate, accounts and machine reading, in the background: a slow answer does not hold the page; a failure is shown by the view. */
  async function loadExecStatus(): Promise<void> {
    const generation = stateGeneration;
    const r = await http.get("/api/admin/executors/status", schemaReponseEtatExecuteurs);
    if (generation !== stateGeneration) return;
    networkStateFailed.value = r.type !== "ok" || r.value.machine === null;
    if (r.type !== "ok") return;
    const d = r.value;
    networkAccounts.value = Map.groupBy(d.accounts, (c) => c.profile_id);
    machineRanges.value = ranges(d.machine?.addresses ?? []);
    remoteHosts.value = d.remote_toolhosts;
    if (d.stale_containers.length) staleNetContainers.value = d.stale_containers as StaleContainer[];
  }
  /** Accounts whose sandbox follows this profile. */
  function profileAccounts(prof: EditedNetworkProfile): CompteProfilReseau[] {
    return networkAccounts.value?.get(prof.id) ?? [];
  }
  async function loadExecHealthcheck(): Promise<void> {
    const r = await http.get("/api/admin/executors/healthcheck", schemaReponseSanteDocker);
    execHealthcheck.value = r.type === "ok" ? r.value : null;
  }
  function saveExecConfig(): Promise<Saved> {
    const sent = JSON.stringify(execConfig.value);
    return saveBlock(
      b,
      "exec",
      { url: "/api/admin/executors", json: { executors: execConfigPayload() }, schema: schemaWritten },
      ({ warnings = [], stale_containers = [] }) => {
        stateGeneration++;
        savedExec = sent;
        for (const w of warnings) showToast(w, "warning");
        staleNetContainers.value = stale_containers as typeof staleNetContainers.value;
        void loadExecHealthcheck();
        void loadExecStatus();
      },
    );
  }

  const loadSandboxContainers = pageReader(
    http,
    "loadSandboxContainers",
    "/api/admin/sandbox/containers",
    schemaReponseConteneurs,
    (reply) => (sandboxContainers.value = reply.containers),
  );
  /** Stops the sandbox of an account, or deletes it, once confirmed. */
  async function endSandbox({ user_id, username }: SandboxContainer, how: keyof typeof ENDS): Promise<void> {
    const { method, path, title, body, act, done } = ENDS[how];
    const name = username || `#${user_id}`;
    const grave = how === "delete";
    if (!(await openConfirm(t(title, { name }), t(body), grave, t(act)))) return;
    const url = `/api/admin/sandbox/containers/${user_id}${path}`;
    if (!(await send(b, method, url, "admin:containers.failed", { detail: true }))) return;
    showToast(t(done, { name }), "success");
    await loadSandboxContainers();
  }
  async function stopIdleSandboxes(): Promise<void> {
    const title = t("admin:containers.stop_idle_title");
    if (!(await openConfirm(title, t(ENDS.stop.body), false, t("admin:containers.stop")))) return;
    const r = await send(b, "POST", "/api/admin/sandbox/gc", "admin:containers.failed", {
      schema: schemaCleanup,
      detail: true,
    });
    if (!r) return;
    const count = (r.value.stopped ?? []).length;
    showToast(
      count ? t("admin:containers.idle_stopped", { count }) : t("admin:containers.no_idle"),
      "success",
    );
    await loadSandboxContainers();
  }

  return {
    execConfig,
    execHealthcheck,
    sandboxContainers,
    staleNetContainers,
    staleNetBusy,
    recreateStaleNetContainers,
    networkAccounts,
    networkStateFailed,
    machineRanges,
    remoteHosts,
    profileAccounts,
    addNetworkProfile,
    removeNetworkProfile,
    addNetworkGroup,
    removeNetworkGroup,
    linkGroup,
    networkTestBody,
    testNetwork,
    networkValuesLeft,
    loadExecConfig,
    loadExecHealthcheck,
    saveExecConfig,
    restoreExecConfig,
    loadSandboxContainers,
    endSandbox,
    stopIdleSandboxes,
    execConfigPayload,
  };
}
