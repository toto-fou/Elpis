// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/git-connectors.ts — Settings › Secrets › Git accounts: the account's accounts (`/api/git/connectors*`), each for a host, an organization or a repository, write-only token. */
import {
  forgeApi,
  forgeOfHost,
  pathForType,
  readRepoUrl,
  readScope,
  webAddress,
} from "@elpis/common/repo-url";
import { schemaReponseConnecteursGit, schemaReponseEssaiGit } from "@elpis/contracts";
import type { ConnecteurGit } from "@elpis/contracts";
import { ref } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { valueOrNull } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { accountTarget, scopeLevels } from "../../utils/git-scope";

/** Display name of a Git server type. */
const TYPE_NAMES: Readonly<Record<string, string>> = {
  github: "GitHub",
  gitlab: "GitLab",
  "bitbucket-cloud": "Bitbucket Cloud",
  "bitbucket-server": "Bitbucket Server",
  gitea: "Gitea / Forgejo",
};

export function gitTypeName(type: string): string {
  return type === "generic" ? t("settings:git.generic") : (TYPE_NAMES[type] ?? type);
}

interface GitForm {
  id?: ConnecteurGit["id"];
  provider_type: string;
  /** « URL » field: the server, organization or repository URL. */
  repo_url: string;
  /** « Use this account for »: `host`, `host/organization` or `host/organization/repository`; empty for an account without scope. */
  scope: string;
  /** Scope when a change opens: unchanged, neither host nor path is sent; `null`: creation. */
  initialScope: string | null;
  /** Server of the URL last read. */
  host: string;
  /** Scopes offered from the URL, from the whole server to the repository. */
  levels: string[];
  /** API address typed by the user; empty: the usual one of the server. */
  api_base: string;
  label: string;
  username: string;
  token: string;
}

interface GitConnectorsContext {
  showToast?(message: string, type?: string): void;
  openConfirm?(title: string, message: string, danger: boolean): Promise<boolean>;
}

/** `afterChange`: notice that an account (and its vault secret) was created, changed or deleted. */
export function setupGitConnectors(
  ctx: GitConnectorsContext | null | undefined,
  http: HttpClient,
  afterChange: () => void = () => undefined,
) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  const gitConnectors: Ref<ConnecteurGit[]> = ref([]);
  const gitConnTypes: Ref<string[]> = ref([]);
  const gitConnForm: Ref<GitForm | null> = ref(null);
  const gitConnBusy = ref(false);
  const gitConnTest: Ref<Record<string, Record<string, unknown>>> = ref({});
  const gitConnAdvanced = ref(false);
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  async function loadGitConnectors(): Promise<void> {
    const d = valueOrNull(
      await http.request("/api/git/connectors", {}, { schema: schemaReponseConnecteursGit }),
    );
    if (!d) return;
    gitConnectors.value = d.connectors;
    gitConnTypes.value = d.provider_types;
  }

  function newGitConnector(): void {
    gitConnForm.value = {
      provider_type: "github",
      repo_url: "",
      scope: "",
      initialScope: null,
      host: "",
      levels: [],
      api_base: "",
      label: "",
      username: "",
      token: "",
    };
    gitConnAdvanced.value = false;
  }

  /** Scopes a URL allows, from the whole server to the repository, in the server type's case; none if it cannot be read. */
  function levelsOfUrl(url: string, type: string): string[] {
    const read = readScope(url);
    if (!read) return [];
    return scopeLevels(pathForType(read.path, type) || null).map((n) =>
      accountTarget({ host: read.host, path: n }),
    );
  }

  /** Usual address of the API at the URL typed; empty when the URL gives no scheme (the server then decides). */
  function usualGitApi(f: GitForm | null = gitConnForm.value): string {
    const server = readRepoUrl(webAddress(f?.repo_url ?? ""));
    return f && server ? forgeApi(f.provider_type, server) : "";
  }

  /** URL being typed: a new account takes the type its server tells; its levels are offered; the choice stays if the URL still allows it; otherwise, creation: the whole server; change: the same extent as before (server, organization, repository), and nothing while nothing was chosen. */
  function readGitConnUrl(): void {
    const f = gitConnForm.value;
    if (!f) return;
    const host = readScope(f.repo_url)?.host ?? "";
    if (!f.id && host !== f.host) f.provider_type = forgeOfHost(host) ?? f.provider_type;
    f.host = host;
    const rank = f.levels.indexOf(f.scope);
    f.levels = levelsOfUrl(f.repo_url, f.provider_type);
    if (f.levels.includes(f.scope)) return;
    if (!f.id) f.scope = f.levels[0] ?? "";
    else f.scope = rank < 0 ? "" : (f.levels[Math.min(rank, f.levels.length - 1)] ?? "");
  }

  /** Server type changed: same levels in the new type's case, the choice keeps its rank; an intact scope stays (the server resets it in that case itself). */
  function retypeGitConn(): void {
    const f = gitConnForm.value;
    if (!f) return;
    const rank = f.levels.indexOf(f.scope);
    const untouched = f.initialScope !== null && f.scope === f.initialScope;
    f.levels = levelsOfUrl(f.repo_url, f.provider_type);
    f.scope = rank < 0 ? "" : (f.levels[rank] ?? "");
    if (untouched) f.initialScope = f.scope;
  }

  function editGitConnector(c: ConnecteurGit): void {
    const scope = c.path === null ? "" : accountTarget(c);
    const api = readRepoUrl(c.api_base);
    const scheme = api === null ? "" : `${api.host === c.host ? api.scheme : "https"}://`;
    const form: GitForm = {
      id: c.id,
      provider_type: c.provider_type,
      repo_url: scheme + (scope || c.host),
      scope,
      initialScope: scope,
      host: c.host,
      levels: levelsOfUrl(scope || c.host, c.provider_type),
      api_base: "",
      label: c.label || "",
      username: c.username || "",
      token: "",
    };
    if (c.api_base !== usualGitApi(form)) form.api_base = c.api_base;
    gitConnForm.value = form;
    gitConnAdvanced.value = false;
  }

  const cancelGitConnector = (): void => {
    gitConnForm.value = null;
  };

  async function saveGitConnector(): Promise<void> {
    const f = gitConnForm.value;
    if (!f) return;
    const editing = !!f.id;
    // Scope left as is: nothing is sent for it (an account without scope keeps it, another keeps its own).
    const unchanged = editing && (f.scope || "").trim() === (f.initialScope ?? "");
    let scope: { host: string; path: string } | null = null;
    if (!unchanged) {
      // Save without the field having been re-read (typed then immediate click).
      if (!(f.scope || "").trim()) readGitConnUrl();
      scope = readScope(f.scope || "");
      if (scope === null) {
        toast(
          (f.repo_url || "").trim()
            ? t("settings:git.errors.url_unrecognized")
            : t("settings:git.errors.url_required"),
          "error",
        );
        return;
      }
    }
    if (!f.id && !(f.token || "").trim()) {
      toast(t("settings:git.errors.token_required"), "error");
      return;
    }
    gitConnBusy.value = true;
    try {
      const body: Record<string, string> = {
        provider_type: f.provider_type,
        ...(scope === null ? {} : { host: scope.host, path: scope.path }),
        api_base: (f.api_base || "").trim() || usualGitApi(f),
        label: (f.label || "").trim(),
        username: (f.username || "").trim(),
      };
      if ((f.token || "").trim()) body.token = f.token.trim();
      const r = await http.request(
        editing ? `/api/git/connectors/${f.id}` : "/api/git/connectors",
        json(editing ? "PUT" : "POST", body),
      );
      if (r.type === "ok") {
        gitConnForm.value = null;
        await loadGitConnectors();
        afterChange();
        toast(editing ? t("settings:git.updated") : t("settings:git.added"), "success");
      } else {
        const detail =
          r.type === "rejected" || r.type === "forbidden" || r.type === "server" || r.type === "conflict"
            ? r.error.detail
            : null;
        toast(detail || t("settings:git.errors.save_failed"), "error");
      }
    } finally {
      gitConnBusy.value = false;
    }
  }

  async function deleteGitConnector(c: ConnecteurGit): Promise<void> {
    const ok = await ctx?.openConfirm?.(
      t("settings:git.delete_title"),
      gitTypeName(c.provider_type) + " · " + accountTarget(c) + (c.label ? " · " + c.label : ""),
      true,
    );
    if (!ok) return;
    const r = await http.request(`/api/git/connectors/${c.id}`, { method: "DELETE" });
    if (r.type === "ok") {
      await loadGitConnectors();
      afterChange();
      toast(t("settings:git.deleted"), "success");
    }
  }

  async function testGitConnector(c: ConnecteurGit): Promise<void> {
    const setTest = (result: Record<string, unknown>): void => {
      gitConnTest.value = { ...gitConnTest.value, [c.id]: result };
    };
    setTest({ testing: true });
    const r = await http.request(
      `/api/git/connectors/${c.id}/test`,
      { method: "POST" },
      { schema: schemaReponseEssaiGit },
    );
    if (r.type === "ok") setTest(r.value);
    else if (r.type === "invalid") setTest({ ok: false, error: "parse" });
    else if (
      r.type === "rejected" ||
      r.type === "forbidden" ||
      r.type === "server" ||
      r.type === "conflict"
    ) {
      setTest(
        r.error.raw && typeof r.error.raw === "object"
          ? (r.error.raw as Record<string, unknown>)
          : { ok: false, error: "parse" },
      );
    } else setTest({ ok: false, error: "network" });
  }

  return {
    gitConnectors,
    gitConnTypes,
    gitConnForm,
    gitConnBusy,
    gitConnTest,
    gitConnAdvanced,
    loadGitConnectors,
    newGitConnector,
    editGitConnector,
    cancelGitConnector,
    saveGitConnector,
    deleteGitConnector,
    testGitConnector,
    usualGitApi,
    readGitConnUrl,
    retypeGitConn,
  };
}
