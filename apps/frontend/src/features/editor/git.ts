// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/git.ts — sandbox Git for the editor: repos, status, commit, push/pull, branches, merge, log, diff, restore. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, ref, shallowRef, watch } from "vue";
import type { Ref } from "vue";
import type { z } from "zod";

import { shareTree } from "./tree";
import { isAccessRefusal, refusingServer, repoOrigin } from "./cloning";
import { replaceContent } from "./model-writing";
import type { EditableModel } from "./model-writing";
import type { Tab } from "./files";
import {
  decodeJson,
  completionSchema,
  gitMergePreviewSchema,
  gitTreeSchema,
  gitBranchesSchema,
  gitRepoCreatedSchema,
  gitReposSchema,
  gitConnectorReposSchema,
  gitDiffSchema,
  gitCommitDiffSchema,
  gitFileSchema,
  gitFetchSchema,
  gitMergeSchema,
  gitConflictsSchema,
  gitRestoredSchema,
  gitLogSchema,
  gitResolutionSchema,
  gitStatusSchema,
} from "./sandbox-schemas";
import type { GitCommit, TreeNode } from "./sandbox-schemas";
import { captureSession } from "../auth/session-guard";
import type { SessionManager } from "../auth/session";
import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { withAdvice } from "./failure";

interface GitContext {
  session?: SessionManager | undefined;
  showToast(message: string, type?: string): void;
  http: HttpClient;
  openPrompt(title: string, value: string, hint?: string): Promise<string | null | undefined>;
  openConfirm(title: string, text: string, danger?: boolean, ok?: string): Promise<boolean>;
  readonly availableModels?: Ref<string[]> | null | undefined;
  readonly activeModelIds?: Ref<string[]> | null | undefined;
}

interface RefsGit {
  openTabs: Ref<Tab[]>;
  models: Record<string, EditableModel | undefined>;
  originalFileContent?: Record<string, string | undefined>;
  readOnlyTabs?: Ref<Set<string>>;
}

export interface GitCallbacks {
  openFile?: (path: string, force?: boolean) => Promise<unknown> | unknown;
  reloadTab?: (path: string) => Promise<unknown> | unknown;
  checkDisk?: () => void;
  loadSandboxFiles?: () => Promise<unknown> | unknown;
  _modelOk?: (path: string) => boolean;
  _tabIsDirty?: (path: string) => boolean;
  showDiffForMessage?: (path: string, before: string) => void;
  applyActiveReadOnly?: () => void;
  isViewerPath?: (path: string) => boolean;
}

type Status = z.infer<typeof gitStatusSchema>;
type Branches = z.infer<typeof gitBranchesSchema>;
type MergePreview = z.infer<typeof gitMergePreviewSchema> & { conflicts?: string[] | null };
type CommitFiles = Pick<GitCommit, "hash" | "message"> & z.infer<typeof gitCommitDiffSchema>;
interface ConnectedRepo {
  full_name?: string;
  description?: string;
  clone_url?: string;
  [key: string]: unknown;
}

/** Credentials typed in the clone window: block open, scope chosen to save them (`null`: the proposed one), last clone refused for lack of access. */
interface CloneCreds {
  open: boolean;
  user: string;
  token: string;
  scope: string | null;
  refused: boolean;
}
const emptyCloneCreds = (): CloneCreds => ({
  open: false,
  user: "",
  token: "",
  scope: null,
  refused: false,
});

const POST = { method: "POST" } as const;
const EMPTY_BRANCHES: Branches = { current: "", local: [], remote: [] };

/** Editor Git: status, branches, commits, remote, merge, tree badges. */
export function setupEditorGit(refs: RefsGit, ctx: GitContext, callbacks: GitCallbacks = {}) {
  const { openTabs, models, originalFileContent, readOnlyTabs } = refs;
  const { showToast, http, openPrompt, openConfirm } = ctx;
  const openFile = callbacks.openFile ?? (() => undefined);
  const reloadTab = callbacks.reloadTab ?? (() => Promise.resolve(false));
  const checkDisk = callbacks.checkDisk ?? (() => undefined);
  const loadSandboxFiles = (): void => {
    const r = callbacks.loadSandboxFiles?.();
    if (r instanceof Promise) r.catch((err: unknown) => log.warn("[editor] file tree reload failed:", err));
  };
  const modelOk = callbacks._modelOk ?? (() => false);
  const tabIsDirty = callbacks._tabIsDirty ?? (() => false);
  const showDiffForMessage = callbacks.showDiffForMessage ?? (() => undefined);
  const applyActiveReadOnly = callbacks.applyActiveReadOnly ?? (() => undefined);
  const isViewerPath = callbacks.isViewerPath ?? (() => false);

  const explorerTab = ref("files");
  const gitRepos: Ref<z.infer<typeof gitReposSchema>["repos"]> = ref([]);
  const gitCurrentRepo = ref("");
  const gitStatus: Ref<Status | null> = ref(null);
  const gitBranches: Ref<Branches> = ref({ ...EMPTY_BRANCHES });
  const gitCommitMsg = ref("");
  const gitLoading = ref(false);
  const showGitCloneModal = ref(false);
  const gitCloneForm = ref({ url: "", dir: "" });
  const gitCloneCreds = ref(emptyCloneCreds());
  const gitCloneConnectorId = ref("");
  const gitCloneRepos: Ref<ConnectedRepo[]> = ref([]);
  const gitCloneReposLoading = ref(false);
  const gitCloneReposError = ref("");
  const gitCloneRepoFilter = ref("");
  const showGitBranchMenu = ref(false);
  const showGitRemoteModal = ref(false);
  const gitRemoteForm = ref({ url: "" });
  /** New repo: its folder only; commit identity is set automatically (account for yours, "account (Elpis agent)" for the assistant's). */
  const gitInitForm = ref({ dir: "" });
  const showGitMoreMenu = ref(false);
  const gitError = ref("");
  const showGitRepoMenu = ref(false);
  const showExplorerMenu = ref(false);
  const showGitMergeModal = ref(false);
  const gitMergePreview: Ref<MergePreview | null> = ref(null);
  const gitMergeBranch = ref("");
  const showGitAuth = ref(false);
  const gitCredShowPwd = ref(false);
  /** Operation refused for lack of access, run again once the credentials are typed. */
  let afterAuth: () => Promise<void> = () => Promise.resolve();
  const gitTree: Ref<TreeNode[]> = shallowRef([]);
  const gitLog: Ref<GitCommit[]> = ref([]);
  const gitDiffData: Ref<CommitFiles | null> = ref(null);
  const gitCredUser = ref("");
  const gitCredToken = ref("");
  /** Server (`scheme://host[:port]`) of these credentials, the one of the shown repo until another one asks for them: they go to no other. */
  const gitCredOrigin = ref("");
  const gitSectionOpen = ref({ changes: true, tree: false, log: false, creds: false });

  // Nothing of a repo stays on screen under the name of the next one, at once: an action would reach that one.
  watch(
    gitCurrentRepo,
    () => {
      gitStatus.value = null;
      gitBranches.value = { ...EMPTY_BRANCHES };
      gitTree.value = [];
      gitLog.value = [];
      gitDiffData.value = null;
      gitRemoteForm.value = { url: "" };
    },
    { flush: "sync" },
  );

  /** Session end (shared machine): Git state purged, credentials above all. */
  function resetOnLogout(): void {
    askCredentials("");
    gitCloneCreds.value = emptyCloneCreds();
    gitInitForm.value = { dir: "" };
    showGitCloneModal.value = false;
    showGitRemoteModal.value = false;
    gitCredShowPwd.value = false;
    showGitAuth.value = false;
    showGitMergeModal.value = false;
    gitRepos.value = [];
    gitCurrentRepo.value = "";
    gitCommitMsg.value = "";
    gitError.value = "";
    explorerTab.value = "files";
    clearTimeout(refreshTimer);
  }

  const gq = (): string => (gitCurrentRepo.value ? "?repo=" + encodeURIComponent(gitCurrentRepo.value) : "");
  const gqEt = (rest: string): string => {
    const qp = gq();
    return qp + (qp ? "&" : "?") + rest;
  };
  function gb(o: Record<string, unknown> = {}): Record<string, unknown> {
    if (gitCurrentRepo.value) o["repo"] = gitCurrentRepo.value;
    return o;
  }
  function gcreds(o: Record<string, unknown>): Record<string, unknown> {
    if (gitCredUser.value && gitCredToken.value) {
      o["cred_user"] = gitCredUser.value;
      o["cred_token"] = gitCredToken.value;
      o["cred_origin"] = gitCredOrigin.value;
    }
    return o;
  }
  /** Credentials to type for a server; those of another one are forgotten. */
  function askCredentials(origin: string): void {
    if (origin !== gitCredOrigin.value) gitCredUser.value = gitCredToken.value = "";
    gitCredOrigin.value = origin;
  }
  watch(
    () => gitStatus.value && repoOrigin(gitStatus.value.remote_url ?? ""),
    (origin) => origin !== null && !showGitAuth.value && askCredentials(origin),
  );
  const repoPrefix = (): string =>
    gitCurrentRepo.value && gitCurrentRepo.value !== "." ? gitCurrentRepo.value + "/" : "";
  const post = (url: string, body: Record<string, unknown>): Promise<ApiResult<undefined>> =>
    http.request(url, POST, { json: body });
  /** Repo creation: the body (chosen repo, message) must never make a created repo look like a failure. */
  const postText = (url: string, body: Record<string, unknown>): Promise<ApiResult<string>> =>
    http.text(url, POST, { json: body });

  /** Git's text of an access refusal, `null` for another outcome; a 409 is a relay refusal (asking for credentials again would loop). */
  function accessRefusal(r: ApiResult<unknown>): string | null {
    if (r.type !== "rejected" && r.type !== "forbidden" && r.type !== "conflict" && r.type !== "server")
      return null;
    const detail = r.error.detail ?? "";
    return isAccessRefusal(r.status, detail) ? detail : null;
  }

  /** Failure of an operation with a remote (connector credentials are tried first, server-side): after an access refusal, the typed ones are asked for and `retry` runs, unless another repo is shown since. */
  function remoteFailure(fallback: string, retry: () => Promise<void>): (r: ApiResult<unknown>) => void {
    const repo = gitCurrentRepo.value;
    return (r) => {
      const refusal = repo === gitCurrentRepo.value && accessRefusal(r);
      const origin = refusal && (refusingServer(refusal) || repoOrigin(gitStatus.value?.remote_url ?? ""));
      if (!origin) {
        showFailure(r, fallback);
        return;
      }
      askCredentials(origin);
      afterAuth = retry;
      showGitAuth.value = true;
      showToast(t("editor:git.auth_required"), "error");
    };
  }

  /** Text of a failed operation: a timeout, the Git or relay text of a refusal, else the fallback; `null` after a session end. */
  function failureText(r: ApiResult<unknown>, fallback: string): string | null {
    if (r.type === "server" && r.status === 504) return t("editor:git.timed_out");
    return failureMessage(r, withAdvice(fallback), { detail: true });
  }

  function showFailure(r: ApiResult<unknown>, fallback: string): void {
    const message = failureText(r, fallback);
    if (message !== null) showToast(message, "error");
  }

  const failure =
    (fallback: string) =>
    (r: ApiResult<unknown>): void =>
      showFailure(r, fallback);

  let running = 0;
  /** Operation holding `gitLoading`, until the last one ends; a local exception is logged and shown. */
  async function runBusy(fn: () => Promise<void>): Promise<void> {
    gitLoading.value = ++running > 0;
    try {
      await fn();
    } catch (err) {
      log.warn("[editor] git operation failed:", err);
      showToast(withAdvice(t("editor:git.operation_failed")), "error");
    } finally {
      gitLoading.value = --running > 0;
    }
  }

  const failingLoads = new Set<string>();
  /** Shows a failed load once per streak and per list; 4xx refusals and dead sessions only log. */
  function signalLoadFailure(key: string, label: string, r: ApiResult<unknown>, alive: () => boolean): void {
    log.warnThrottled("editor:git " + key + " failed", "[editor] git " + key + " failed:", r.type);
    if (
      !alive() ||
      failingLoads.has(key) ||
      !(r.type === "server" || r.type === "network" || r.type === "invalid")
    )
      return;
    failingLoads.add(key);
    showToast(withAdvice(label), "error");
  }

  async function gitLoadRepos(): Promise<void> {
    const alive = captureSession(ctx.session);
    const r = await http.request("/api/sandbox/git/repos", {}, { schema: gitReposSchema });
    if (r.type !== "ok") {
      signalLoadFailure("repos", t("editor:git.repos_not_refreshed"), r, alive);
      return;
    }
    failingLoads.delete("repos");
    gitRepos.value = r.value.repos ?? [];
    const first = gitRepos.value[0];
    if (first && !gitRepos.value.find((x) => x.path === gitCurrentRepo.value))
      gitCurrentRepo.value = first.path;
    else if (gitRepos.value.length === 0) gitCurrentRepo.value = "";
  }

  // Freshness token: each read captures its repo and drops the reply if the selection changed.
  async function gitRefresh(): Promise<void> {
    const repo = gitCurrentRepo.value;
    if (!repo) return;
    const alive = captureSession(ctx.session);
    const r = await http.request("/api/sandbox/git/status" + gq(), {}, { schema: gitStatusSchema });
    if (repo !== gitCurrentRepo.value) return;
    if (r.type !== "ok") {
      signalLoadFailure("status", t("editor:git.status_not_refreshed"), r, alive);
      return;
    }
    failingLoads.delete("status");
    gitStatus.value = r.value;
  }

  async function gitLoadBranches(): Promise<void> {
    const repo = gitCurrentRepo.value;
    if (!repo) return;
    const r = await http.request("/api/sandbox/git/branches" + gq(), {}, { schema: gitBranchesSchema });
    if (repo !== gitCurrentRepo.value) return;
    // Silent refresh: the client logs a refusal or an unreadable reply.
    if (r.type === "ok") gitBranches.value = r.value;
    else if (r.type === "network")
      log.warnThrottled("editor:branches refresh failed", "[editor] branches refresh failed:", r.reason);
  }

  async function gitOpenTab(): Promise<void> {
    explorerTab.value = "git";
    await gitLoadRepos();
    await Promise.all([gitRefresh(), gitLoadBranches(), gitLoadTree()]);
  }

  function gitSelectRepo(p: string): void {
    gitCurrentRepo.value = p;
    showGitRepoMenu.value = false;
    void gitRefresh();
    void gitLoadBranches();
    void gitLoadTree();
    if (gitSectionOpen.value.log) void gitLoadLog();
  }

  async function afterCreate(d: z.infer<typeof gitRepoCreatedSchema> | null): Promise<void> {
    await gitLoadRepos();
    gitSelectRepo(d?.repo ?? gitCurrentRepo.value);
    loadSandboxFiles();
  }

  async function gitInit(): Promise<void> {
    if (gitLoading.value) return;
    gitError.value = "";
    await runBusy(async () => {
      const r = await postText("/api/sandbox/git/init", gitInitForm.value);
      if (r.type === "ok") {
        showToast(t("editor:git.initialized"));
        showGitCloneModal.value = false;
        await afterCreate(decodeJson(r.value, gitRepoCreatedSchema));
      } else showFailure(r, t("editor:git.init_failed"));
    });
  }

  /** Clones the typed URL; typed credentials authenticate it and, if it succeeds, are saved for `scope` (absent: chosen by the server); an access refusal opens their entry; true if they were saved. */
  async function gitClone(scope?: string): Promise<boolean> {
    if (!gitCloneForm.value.url || gitLoading.value) return false;
    gitError.value = "";
    const entered = gitCloneCreds.value;
    entered.refused = false;
    const token = entered.open ? entered.token.trim() : "";
    const body: Record<string, unknown> = { ...gitCloneForm.value };
    if (token) {
      body["cred_user"] = entered.user.trim();
      body["cred_token"] = token;
      body["cred_origin"] = repoOrigin(gitCloneForm.value.url);
      if (scope !== undefined) body["cred_scope"] = scope;
    }
    let saved = false;
    await runBusy(async () => {
      const r = await postText("/api/sandbox/git/clone", body);
      if (r.type === "ok") {
        showGitCloneModal.value = false;
        const d = decodeJson(r.value, gitRepoCreatedSchema);
        saved = !!d && "credentials_saved" in d && d.credentials_saved === true;
        const rest = saved
          ? t("editor:git.credentials_saved")
          : token
            ? t("editor:git.credentials_not_saved")
            : "";
        const done = d?.repo ? t("editor:git.cloned_into", { dir: d.repo }) : t("editor:git.cloned");
        showToast([done, rest].filter(Boolean).join(" "));
        gitCloneForm.value = { url: "", dir: "" };
        gitCloneCreds.value = emptyCloneCreds();
        await afterCreate(d);
      } else {
        const message = failureText(r, t("editor:git.clone_failed"));
        if (message === null) return;
        gitError.value = message;
        if (accessRefusal(r) !== null) Object.assign(gitCloneCreds.value, { open: true, refused: true });
        showToast(message, "error");
      }
    });
    return saved;
  }

  const gitFilteredCloneRepos = computed(() => {
    const q = (gitCloneRepoFilter.value || "").trim().toLowerCase();
    if (!q) return gitCloneRepos.value;
    return gitCloneRepos.value.filter((r) =>
      ((r.full_name || "") + " " + (r.description || "")).toLowerCase().includes(q),
    );
  });

  function gitOpenCloneModal(): void {
    gitCloneConnectorId.value = "";
    gitCloneRepos.value = [];
    gitCloneReposError.value = "";
    gitCloneRepoFilter.value = "";
    gitError.value = "";
    gitCloneForm.value = { url: "", dir: "" };
    gitCloneCreds.value = emptyCloneCreds();
    showGitCloneModal.value = true;
  }

  async function gitLoadConnectorRepos(connectorId: string): Promise<void> {
    gitCloneRepoFilter.value = "";
    gitCloneReposError.value = "";
    gitCloneRepos.value = [];
    if (!connectorId) return;
    gitCloneReposLoading.value = true;
    try {
      const r = await http.request(
        "/api/git/connectors/" + encodeURIComponent(connectorId) + "/repos",
        {},
        { schema: gitConnectorReposSchema },
      );
      if (connectorId !== gitCloneConnectorId.value) return;
      if (r.type === "ok" && r.value.ok) {
        gitCloneRepos.value = (r.value.repos ?? []) as ConnectedRepo[];
        if (r.value.error) showToast(t("editor:git.listing_partial", { error: r.value.error }), "info");
        if (!gitCloneRepos.value.length) gitCloneReposError.value = t("editor:git.no_accessible_repo");
      } else if (r.type === "ok") {
        const err = r.value.error || t("editor:git.error");
        gitCloneReposError.value =
          err === "no_api" ? t("editor:git.no_listing") : t("editor:git.listing_failed", { error: err });
      } else {
        gitCloneReposError.value =
          failureMessage(r, withAdvice(t("editor:git.repo_list_unavailable")), { detail: true }) ?? "";
      }
    } finally {
      if (connectorId === gitCloneConnectorId.value) gitCloneReposLoading.value = false;
    }
  }

  function gitPickRepo(repo: ConnectedRepo | null | undefined): void {
    if (!repo || !repo.clone_url) return;
    gitCloneForm.value.url = repo.clone_url;
    gitError.value = "";
  }

  function afterDiskChange(): void {
    void gitLoadTree();
    loadSandboxFiles();
    _gitReloadOpenTabs();
  }

  async function operation(
    url: string,
    body: Record<string, unknown>,
    fallback: string,
    onSuccess: () => Promise<void> | void,
  ): Promise<void> {
    await runBusy(async () => {
      const r = await post(url, body);
      if (r.type === "ok") await onSuccess();
      else {
        showFailure(r, fallback);
        await gitRefresh();
      }
    });
  }

  function showConflicts(files: readonly string[]): void {
    showToast(t("editor:git_modal.conflicts_detected", { count: files.length }), "error");
  }

  /** Operation that can stop on conflicts (pull, rebase, stash, continue): the panel then lists the files to resolve. */
  async function replay(
    url: string,
    body: Record<string, unknown>,
    done: string,
    failed: (r: ApiResult<unknown>) => void,
  ): Promise<void> {
    await runBusy(async () => {
      const r = await postText(url, body);
      if (r.type === "ok") {
        const stopped = decodeJson(r.value, gitConflictsSchema);
        if (stopped) showConflicts(stopped.conflicted_files);
        else showToast(done);
      } else failed(r);
      await gitRefresh();
      // After a failure too: a stash can be applied in part.
      afterDiskChange();
    });
  }

  const gitStage = (paths?: string[]): Promise<void> =>
    operation("/api/sandbox/git/stage", gb({ paths: paths || [] }), t("editor:git.stage_failed"), gitRefresh);
  const gitUnstage = (paths?: string[]): Promise<void> =>
    operation(
      "/api/sandbox/git/unstage",
      gb({ paths: paths || [] }),
      t("editor:git.unstage_failed"),
      gitRefresh,
    );

  async function gitDiscard(paths: string[]): Promise<void> {
    const body = gb({ paths });
    const msg =
      paths.length > 5
        ? t("editor:git.discard_all")
        : t("editor:git.discard_paths", { paths: paths.join(", ") });
    if (
      !(await openConfirm(
        t("editor:git.discard_title"),
        t("editor:git.irreversible", { message: msg }),
        true,
        t("editor:git.discard_confirm"),
      ))
    )
      return;
    await operation("/api/sandbox/git/discard", body, t("editor:git.discard_failed"), async () => {
      await gitRefresh();
      afterDiskChange();
      showToast(t("editor:git.discarded"));
    });
  }

  async function gitCommit(): Promise<void> {
    if (!gitCommitMsg.value.trim()) return;
    await operation(
      "/api/sandbox/git/commit",
      gb({ message: gitCommitMsg.value }),
      t("editor:git.commit_failed"),
      async () => {
        showToast(t("editor:git.committed"));
        gitCommitMsg.value = "";
        await gitRefresh();
      },
    );
  }

  async function gitPush(force?: boolean): Promise<void> {
    const failed = remoteFailure(t("editor:git.push_failed"), () => gitPush(force));
    await runBusy(async () => {
      const r = await post("/api/sandbox/git/push", gcreds(gb({ force: !!force })));
      if (r.type !== "ok") {
        failed(r);
        return;
      }
      showToast(t("editor:git.pushed"));
      await gitRefresh();
    });
  }

  async function gitAfterAuth(): Promise<void> {
    showGitAuth.value = false;
    if (gitCredUser.value && gitCredToken.value) await afterAuth();
    else showToast(t("editor:git.credentials_required"), "error");
  }

  const gitPull = (rebase?: boolean): Promise<void> =>
    replay(
      "/api/sandbox/git/pull",
      gcreds(gb({ rebase: !!rebase })),
      t("editor:git.pulled"),
      remoteFailure(t("editor:git.pull_failed"), () => gitPull(rebase)),
    );

  /** Why a remote was left out of a fetch: a reason known here, else the text of its failure. */
  function skipReason(reason: string): string {
    if (reason === "scheme") return t("editor:git.skip_scheme");
    return reason === "urls" ? t("editor:git.skip_urls") : reason;
  }

  async function gitFetch(): Promise<void> {
    const failed = remoteFailure(t("editor:git.fetch_failed"), gitFetch);
    await runBusy(async () => {
      const r = await http.request("/api/sandbox/git/fetch", POST, {
        json: gcreds(gb()),
        schema: gitFetchSchema,
      });
      if (r.type !== "ok") {
        failed(r);
        return;
      }
      const skipped = r.value.skipped.map(({ remote, reason }) =>
        t("editor:git.fetch_skipped", { remote, reason: skipReason(reason) }),
      );
      showToast([t("editor:git.fetched"), ...skipped].join(". "), skipped.length ? "info" : "success");
      await Promise.all([gitRefresh(), gitLoadBranches()]);
    });
  }

  /** Switches branch: `create` makes a new one, `track` takes a remote one through the local branch that follows it. */
  async function gitCheckout(branch: string, o: { create?: boolean; track?: boolean } = {}): Promise<void> {
    showGitBranchMenu.value = false;
    await operation(
      "/api/sandbox/git/checkout",
      gb({ branch, ...o }),
      t("editor:git.checkout_failed"),
      async () => {
        await Promise.all([gitRefresh(), gitLoadBranches()]);
        showToast(t("editor:git.branch_toast", { branch: gitStatus.value?.branch ?? branch }));
        afterDiskChange();
      },
    );
  }

  async function gitCreateBranch(): Promise<void> {
    showGitBranchMenu.value = false;
    const name = await openPrompt(
      t("editor:git_panel.new_branch"),
      "",
      t("editor:git.branch_name_placeholder"),
    );
    if (name && name.trim()) void gitCheckout(name.trim(), { create: true });
  }

  async function gitRebase(branch: string): Promise<void> {
    if (!branch) return;
    await replay(
      "/api/sandbox/git/rebase",
      gb({ branch }),
      t("editor:git.rebased"),
      failure(t("editor:git.rebase_failed")),
    );
  }

  async function gitPromptMerge(): Promise<void> {
    showGitMoreMenu.value = false;
    await gitLoadBranches();
    gitMergeBranch.value = "";
    gitMergePreview.value = null;
    showGitMergeModal.value = true;
  }

  async function gitPromptRebase(): Promise<void> {
    showGitMoreMenu.value = false;
    const branch = await openPrompt(t("editor:git.rebase_onto"), "", t("editor:git.branch_name_placeholder"));
    if (branch && branch.trim()) void gitRebase(branch.trim());
  }

  async function gitStash(action: "push" | "pop"): Promise<void> {
    const body = gb({ action });
    const pop = action === "pop";
    const done = pop ? t("editor:git.stash_applied") : t("editor:git.stash_created");
    await replay("/api/sandbox/git/stash", body, done, failure(t("editor:git.stash_failed")));
  }

  async function gitSetRemote(): Promise<void> {
    if (!gitRemoteForm.value.url) return;
    let set = false;
    await operation(
      "/api/sandbox/git/remote",
      gb({ url: gitRemoteForm.value.url }),
      t("editor:git.remote_failed"),
      async () => {
        set = true;
        showToast(t("editor:git.remote_set"));
        showGitRemoteModal.value = false;
        await gitRefresh();
      },
    );
    // Its branches are then in the menu.
    if (set) await gitFetch();
  }

  async function gitLoadMergePreview(branch: string): Promise<void> {
    if (!branch) {
      gitMergePreview.value = null;
      return;
    }
    gitMergeBranch.value = branch;
    await runBusy(async () => {
      const r = await http.request(
        "/api/sandbox/git/merge-preview" + gqEt("branch=" + encodeURIComponent(branch)),
        {},
        { schema: gitMergePreviewSchema },
      );
      if (branch !== gitMergeBranch.value) return;
      gitMergePreview.value = r.type === "ok" ? r.value : null;
      if (r.type !== "ok") showFailure(r, t("editor:git.merge_preview_failed"));
    });
  }

  async function gitExecuteMerge(strategy?: string): Promise<void> {
    if (!gitMergeBranch.value) return;
    await runBusy(async () => {
      const r = await http.request("/api/sandbox/git/merge", POST, {
        json: gb({ branch: gitMergeBranch.value, strategy: strategy || "" }),
        schema: gitMergeSchema,
      });
      if (r.type !== "ok") {
        // Unreadable reply: the merge may have happened; the status tells where the repo stands.
        if (r.type === "invalid") showToast(t("editor:git.merge_unconfirmed"), "error");
        else showFailure(r, t("editor:git.merge_failed"));
        await gitRefresh();
        return;
      }
      const d = r.value;
      if (d.conflicts) {
        // Conflict markers written to disk: clean tabs reloaded to show them.
        loadSandboxFiles();
        _gitReloadOpenTabs();
        gitMergePreview.value = {
          branch: gitMergeBranch.value,
          commits: [],
          files: [],
          total_add: 0,
          total_del: 0,
          ...gitMergePreview.value,
          conflicts: d.conflicted_files,
        };
        showConflicts(d.conflicted_files);
        await gitRefresh();
      } else {
        showToast(t("editor:git.merged"));
        showGitMergeModal.value = false;
        await gitRefresh();
        afterDiskChange();
      }
    });
  }

  /** Gives up the operation the repo is stopped in. */
  async function gitAbort(): Promise<void> {
    const body = gb({});
    const ok = await openConfirm(
      t("editor:git.abort_title"),
      t("editor:git.abort_text"),
      true,
      t("editor:git_panel.abort"),
    );
    if (!ok) return;
    await replay(
      "/api/sandbox/git/abort",
      body,
      t("editor:git.aborted"),
      failure(t("editor:git.abort_failed")),
    );
    if (gitMergePreview.value && !gitStatus.value?.operation) gitMergePreview.value.conflicts = null;
  }

  const gitContinue = (): Promise<void> =>
    replay(
      "/api/sandbox/git/continue",
      gb({}),
      t("editor:git.continued"),
      failure(t("editor:git.continue_failed")),
    );

  async function gitMergeResolve(strategy: "current" | "incoming", files: string[] = []): Promise<void> {
    const stash = gitStatus.value?.operation === "stash";
    await runBusy(async () => {
      const r = await http.request("/api/sandbox/git/merge-resolve", POST, {
        json: gb({ strategy, files }),
        schema: gitResolutionSchema,
      });
      if (r.type !== "ok") {
        if (r.type === "invalid") showToast(t("editor:git.resolve_unconfirmed"), "error");
        else showFailure(r, t("editor:git.resolve_failed"));
        await gitRefresh();
        return;
      }
      const d = r.value;
      if (!d.all_resolved) showToast(t("editor:git.files_resolved", { count: d.resolved }));
      else if (stash) showToast(t("editor:git.conflicts_resolved_stash"));
      else showToast(t("editor:git.conflicts_resolved"));
      if (d.all_resolved) showGitMergeModal.value = false;
      // The window keeps only the files still in conflict.
      if (gitMergePreview.value)
        gitMergePreview.value = {
          ...gitMergePreview.value,
          conflicts: d.all_resolved ? null : d.conflicted_files,
        };
      await gitRefresh();
      afterDiskChange();
    });
  }

  /** Files of the repo, read only while their section is open; opening it reads them. */
  async function gitLoadTree(): Promise<void> {
    const repo = gitCurrentRepo.value;
    if (!repo || !gitSectionOpen.value.tree) {
      gitTree.value = [];
      return;
    }
    const alive = captureSession(ctx.session);
    const r = await http.request("/api/sandbox/git/tree" + gq(), {}, { schema: gitTreeSchema });
    if (repo !== gitCurrentRepo.value) return;
    if (r.type !== "ok") {
      signalLoadFailure("tree", t("editor:git.tree_not_refreshed"), r, alive);
      return;
    }
    const items = r.value.items ?? [];
    const prefix = repo && repo !== "." ? repo + "/" : "";
    if (prefix) {
      const prefixer = (nodes: TreeNode[]): void => {
        for (const n of nodes) {
          n.path = prefix + n.path;
          if (n.children) prefixer(n.children);
        }
      };
      prefixer(items);
    }
    failingLoads.delete("tree");
    gitTree.value = shareTree(gitTree.value, items);
  }

  async function gitLoadLog(): Promise<void> {
    const repo = gitCurrentRepo.value;
    if (!repo) {
      gitLog.value = [];
      return;
    }
    const alive = captureSession(ctx.session);
    const r = await http.request("/api/sandbox/git/log" + gqEt("n=40"), {}, { schema: gitLogSchema });
    if (repo !== gitCurrentRepo.value) return;
    if (r.type !== "ok") {
      signalLoadFailure("log", t("editor:git.log_not_refreshed"), r, alive);
      return;
    }
    failingLoads.delete("log");
    gitLog.value = r.value.commits ?? [];
  }

  function gitOpenRepoFile(relPath: string): void {
    const r = openFile(repoPrefix() + relPath);
    if (r instanceof Promise) r.catch((err: unknown) => log.warn("[editor] repo file open failed:", err));
  }

  async function gitViewCommitDiff({ hash, message }: GitCommit): Promise<void> {
    const repo = gitCurrentRepo.value;
    await runBusy(async () => {
      const r = await http.request(
        "/api/sandbox/git/commit-diff" + gqEt("hash=" + encodeURIComponent(hash)),
        {},
        { schema: gitCommitDiffSchema },
      );
      if (repo !== gitCurrentRepo.value) return;
      if (r.type === "ok") gitDiffData.value = { hash, message, files: r.value.files };
      else showFailure(r, t("editor:git.commit_diff_unavailable"));
    });
  }

  /** Text of a file in a commit, empty when that commit does not have it. */
  async function readVersion(hash: string, filePath: string): Promise<string> {
    const r = await http.request(
      "/api/sandbox/git/show-file" +
        gqEt("hash=" + encodeURIComponent(hash) + "&path=" + encodeURIComponent(filePath)),
      {},
      { schema: gitFileSchema },
    );
    if (r.type === "ok") return r.value.content || "";
    if (r.type === "rejected" && r.status === 404) return "";
    throw new Error(`file version not read: ${r.type}`);
  }

  /** Side-by-side diff of a file between `hash~1` and `hash`; the tab turns read-only (view). */
  async function gitShowFileDiff(hash: string, filePath: string): Promise<void> {
    const tabPath = repoPrefix() + filePath;
    if (isViewerPath(tabPath)) {
      showToast(t("editor:git.diff_unavailable_type"), "info");
      return;
    }
    const refuse = (): void =>
      showToast(t("editor:git.save_first", { name: tabPath.split("/").pop() ?? tabPath }), "warning");
    // The live model content is replaced: a modified tab would lose its work.
    if (tabIsDirty(tabPath)) {
      refuse();
      return;
    }
    try {
      const [before, after] = await Promise.all([
        readVersion(hash + "~1", filePath),
        readVersion(hash, filePath),
      ]);
      await openFile(tabPath, false);
      if (tabIsDirty(tabPath)) {
        refuse();
        return;
      }
      const model = models[tabPath];
      if (modelOk(tabPath) && model) {
        // Read-only (Ctrl+S and auto-save refused) and reference content = displayed content.
        readOnlyTabs?.value.add(tabPath);
        replaceContent(model, after);
        if (originalFileContent) originalFileContent[tabPath] = after;
        applyActiveReadOnly();
      }
      showDiffForMessage(tabPath, before);
    } catch {
      showToast(t("editor:git.diff_load_error"), "error");
    }
  }

  /** Restores a commit; true when uncommitted changes stand in the way (`force` saves them under a tag first). */
  async function restoreCommit(commit: object, force: boolean): Promise<boolean> {
    let blocked = false;
    await runBusy(async () => {
      const r = await postText("/api/sandbox/git/restore-commit", { ...commit, force });
      if (r.type !== "ok") {
        blocked = r.type === "conflict" && !force;
        if (!blocked) showFailure(r, t("editor:history.restore_failed"));
        return;
      }
      const tag = decodeJson(r.value, gitRestoredSchema)?.backup_ref;
      showToast(tag ? t("editor:git.restored_backup", { tag }) : t("editor:git.restored"));
      await Promise.all([gitRefresh(), gitLoadLog()]);
      afterDiskChange();
    });
    return blocked;
  }

  async function gitRestoreCommit(hash: string): Promise<void> {
    const commit = gb({ hash });
    const ok = await openConfirm(
      t("editor:git.restore_title"),
      t("editor:git.restore_text", { hash: hash.substring(0, 8) }),
      false,
      t("editor:banners.restore"),
    );
    if (!ok || !(await restoreCommit(commit, false))) return;
    const save = await openConfirm(
      t("editor:git.restore_dirty_title"),
      t("editor:git.restore_dirty_text"),
      false,
      t("editor:git.restore_dirty_confirm"),
    );
    if (save) await restoreCommit(commit, true);
  }

  async function gitRevertLast(): Promise<void> {
    const body = gb({});
    const ok = await openConfirm(
      t("editor:git.revert_title"),
      t("editor:git.revert_text"),
      false,
      t("editor:git.revert_confirm"),
    );
    if (!ok) return;
    await operation("/api/sandbox/git/revert-last", body, t("editor:git.revert_failed"), async () => {
      showToast(t("editor:git.reverted"));
      await Promise.all([gitRefresh(), gitLoadLog()]);
      afterDiskChange();
    });
  }

  // Commit message suggested by the AI from the staged diff (same engine as the editor AI actions).
  const gitCommitSuggesting = ref(false);
  async function gitSuggestCommitMessage(): Promise<void> {
    if (gitCommitSuggesting.value) return;
    if (!gitStatus.value?.staged?.length) {
      showToast(t("editor:git.stage_first"), "info");
      return;
    }
    const available = ctx.availableModels?.value ?? [];
    const loaded = ctx.activeModelIds?.value ?? [];
    const modelId = loaded.find((id) => available.includes(id)) || available[0] || null;
    if (!modelId) {
      showToast(t("editor:git.no_model"), "warning");
      return;
    }
    const repo = gitCurrentRepo.value;
    gitCommitSuggesting.value = true;
    try {
      const diffRes = await http.request(
        "/api/sandbox/git/diff" + gqEt("staged=1"),
        {},
        { schema: gitDiffSchema },
      );
      if (diffRes.type !== "ok") {
        showFailure(diffRes, t("editor:git.diff_unavailable"));
        return;
      }
      const diff = (diffRes.value.diff || "").slice(0, 8000);
      if (!diff.trim()) {
        showToast(t("editor:git.nothing_staged"), "info");
        return;
      }
      const prefix =
        "Diff of the staged changes:\n\n" +
        diff +
        "\n\nMatching Git commit message, a single line, in the imperative mood, " +
        "72 characters at most, without quotes:\n";
      const r = await http.request("/api/llm/infill", POST, {
        json: { input_prefix: prefix, input_suffix: "\n", model: modelId },
        schema: completionSchema,
      });
      if (repo !== gitCurrentRepo.value) return;
      if (r.type !== "ok") {
        showFailure(r, t("editor:git.suggestion_failed"));
        return;
      }
      const content = r.value.content;
      let line =
        String(content ?? "")
          .split("\n")
          .map((l) => l.trim())
          .find((l) => l && !/^```/.test(l)) || "";
      line = line.replace(/^["'`«\s]+|["'`»\s]+$/g, "").slice(0, 100);
      if (!line) {
        showToast(t("editor:git.no_suggestion"), "warning");
        return;
      }
      gitCommitMsg.value = line;
    } finally {
      gitCommitSuggesting.value = false;
    }
  }

  /** Background status: tree badges, status-bar branch, code margin. */
  async function gitBackgroundInit(): Promise<void> {
    await gitLoadRepos();
    await gitRefresh();
  }

  // After save, rename or delete: status (debounced 600 ms), repo tree if the Git view is open.
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  function _gitAutoRefresh(): void {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (!gitRepos.value.length) {
        void gitBackgroundInit();
        return;
      }
      void gitRefresh();
      if (explorerTab.value === "git") void gitLoadTree();
    }, 600);
  }

  /** After a branch change, pull, merge or restore: clean repo tabs reloaded, modified tabs kept. */
  function _gitReloadOpenTabs(): void {
    const prefix = repoPrefix();
    let guarded = 0;
    for (const tab of openTabs.value) {
      if (prefix && !tab.path.startsWith(prefix)) continue;
      if (tabIsDirty(tab.path)) {
        guarded++;
        continue;
      }
      Promise.resolve(reloadTab(tab.path)).catch((err: unknown) =>
        log.warn("[editor] tab reload failed:", err),
      );
    }
    // Modified tabs: only the fingerprint check reports those whose file really changed.
    if (guarded) checkDisk();
  }

  return {
    explorerTab,
    gitRepos,
    gitCurrentRepo,
    gitStatus,
    gitBranches,
    gitCommitMsg,
    gitLoading,
    gitError,
    showGitCloneModal,
    gitCloneForm,
    gitCloneCreds,
    showGitBranchMenu,
    gitCloneConnectorId,
    gitCloneRepos,
    gitCloneReposLoading,
    gitCloneReposError,
    gitCloneRepoFilter,
    gitFilteredCloneRepos,
    showGitRemoteModal,
    gitRemoteForm,
    gitInitForm,
    showGitMoreMenu,
    showGitRepoMenu,
    showExplorerMenu,
    showGitMergeModal,
    gitMergePreview,
    gitMergeBranch,
    showGitAuth,
    gitCredShowPwd,
    gitTree,
    gitLog,
    gitDiffData,
    gitCredUser,
    gitCredToken,
    gitCredOrigin,
    gitSectionOpen,
    gitOpenTab,
    gitSelectRepo,
    gitLoadRepos,
    gitRefresh,
    gitLoadBranches,
    gitInit,
    gitClone,
    gitOpenCloneModal,
    gitLoadConnectorRepos,
    gitPickRepo,
    gitStage,
    gitUnstage,
    gitDiscard,
    gitCommit,
    gitPush,
    gitAfterAuth,
    gitPull,
    gitFetch,
    gitCheckout,
    gitCreateBranch,
    gitRebase,
    gitPromptMerge,
    gitPromptRebase,
    gitStash,
    gitSetRemote,
    gitLoadMergePreview,
    gitExecuteMerge,
    gitAbort,
    gitContinue,
    gitMergeResolve,
    gitLoadTree,
    gitLoadLog,
    gitOpenRepoFile,
    gitViewCommitDiff,
    gitShowFileDiff,
    gitRestoreCommit,
    gitRevertLast,
    gitBackgroundInit,
    gitSuggestCommitMessage,
    gitCommitSuggesting,
    _gitAutoRefresh,
    resetOnLogout,
  };
}
