// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/git-connectors.ts — Settings › Secrets › Git accounts: the account's accounts (`/api/git/connectors*`), each for a host, an organization or a repository, write-only token. */
import {
  schemaReponseAnalyseUrlGit,
  schemaReponseConnecteursGit,
  schemaReponseEssaiGit,
} from "@elpis/contracts";
import type { ConnecteurGit } from "@elpis/contracts";
import { ref } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { valueOrNull } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { pathForType, accountTarget, parseScope, scopeLevels } from "../../utils/git-scope";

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
  /** « URL » field: the server, organization or repository URL (no scheme for a changed account). */
  repo_url: string;
  /** « Use this account for »: `host`, `host/organization` or `host/organization/repository`; empty for an account without scope. */
  scope: string;
  /** Scope when a change opens: unchanged, neither host nor path is sent; `null`: creation. */
  initialScope: string | null;
  /** Host of the changed account. */
  host: string;
  /** Scopes offered from the URL, from the whole server to the repository. */
  levels: string[];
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
    const read = parseScope(url);
    if (!read) return [];
    return scopeLevels(pathForType(read.path, type) || null).map((n) =>
      accountTarget({ host: read.host, path: n }),
    );
  }

  /** URL being typed: its levels are offered; the choice stays if the URL still allows it; otherwise, creation: the whole server; change: the same extent as before (server, organization, repository), and nothing while nothing was chosen. */
  function readGitConnUrl(): void {
    const f = gitConnForm.value;
    if (!f) return;
    const rank = f.levels.indexOf(f.scope);
    f.levels = levelsOfUrl(f.repo_url, f.provider_type);
    if (f.levels.includes(f.scope)) return;
    if (!f.id) f.scope = f.levels[0] ?? "";
    else f.scope = rank < 0 ? "" : (f.levels[Math.min(rank, f.levels.length - 1)] ?? "");
  }

  /** Server type changed: same levels in the new type's case, the choice keeps its rank; an intact scope stays (the server resets it in that case itself). */
  function levelsOfType(f: GitForm): void {
    const rank = f.levels.indexOf(f.scope);
    const untouched = f.initialScope !== null && f.scope === f.initialScope;
    f.levels = levelsOfUrl(f.repo_url, f.provider_type);
    f.scope = rank < 0 ? "" : (f.levels[rank] ?? "");
    if (untouched) f.initialScope = f.scope;
  }

  function retypeGitConn(): void {
    const f = gitConnForm.value;
    if (!f) return;
    levelsOfType(f);
    void parseGitRepoUrl();
  }

  function editGitConnector(c: ConnecteurGit): void {
    const scope = c.path === null ? "" : accountTarget(c);
    gitConnForm.value = {
      id: c.id,
      provider_type: c.provider_type,
      repo_url: scope || c.host,
      scope,
      initialScope: scope,
      host: c.host,
      levels: levelsOfUrl(scope || c.host, c.provider_type),
      api_base: c.api_base || "",
      label: c.label || "",
      username: c.username || "",
      token: "",
    };
    gitConnAdvanced.value = false;
  }

  const cancelGitConnector = (): void => {
    gitConnForm.value = null;
  };

  /** The server recognises the type and the API from the URL (creation only: a changed account keeps its own) and reads the forms that typing does not read (SSH); the levels of a readable URL stay those typed. */
  async function parseGitRepoUrl(): Promise<void> {
    const f = gitConnForm.value;
    const url = (f?.repo_url || "").trim();
    if (!f || !url) return;
    const readable = levelsOfUrl(url, f.provider_type).length > 0;
    if (f.id && readable) return;
    const type = f.provider_type;
    const d = valueOrNull(
      await http.request("/api/git/connectors/parse", json("POST", { url, provider_type: type }), {
        schema: schemaReponseAnalyseUrlGit,
      }),
    );
    // Late response: the form, the URL or the type has changed since, so it no longer holds.
    if (gitConnForm.value !== f || f.repo_url.trim() !== url || f.provider_type !== type || !d?.ok) return;
    if (!f.id) {
      if (d.api_base) f.api_base = d.api_base;
      if (
        d.detected_provider_type &&
        d.detected_provider_type !== "generic" &&
        d.detected_provider_type !== type
      ) {
        f.provider_type = d.detected_provider_type;
        if (readable) levelsOfType(f);
      }
    }
    if (!d.host || readable) return;
    f.levels = scopeLevels(d.path || null).map((n) => accountTarget({ host: d.host, path: n }));
    if (!f.levels.includes(f.scope)) f.scope = f.id ? "" : d.host;
  }

  async function saveGitConnector(): Promise<void> {
    const f = gitConnForm.value;
    if (!f) return;
    const editing = !!f.id;
    // Scope left as is: nothing is sent for it (an account without scope keeps it, another keeps its own).
    const unchanged = editing && (f.scope || "").trim() === (f.initialScope ?? "");
    let scope: { host: string; path: string } | null = null;
    if (!unchanged) {
      // Save without the field having been re-read (typed then immediate click); a URL only the server analysis can read (SSH) is awaited.
      if (!(f.scope || "").trim()) readGitConnUrl();
      if (!(f.scope || "").trim()) await parseGitRepoUrl();
      scope = parseScope(f.scope || "");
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
        api_base: (f.api_base || "").trim(),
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
    parseGitRepoUrl,
    readGitConnUrl,
    retypeGitConn,
  };
}
