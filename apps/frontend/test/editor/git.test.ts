// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/git.test.ts — Git de l'éditeur : réponse périmée d'un autre dépôt, authentification du push, onglets rechargés, diff d'un commit écrit par opérations d'édition. */
import { describe, expect, it } from "vitest";
import { ref } from "vue";

import { replaceContent } from "../../src/features/editor/model-writing";
import type { Tab } from "../../src/features/editor/files";
import { setupEditorGit } from "../../src/features/editor/git";
import type { GitCallbacks } from "../../src/features/editor/git";
import { FakeModel } from "./fake-model";
import { clientSurFetch, vider } from "../aides";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function mount(
  respond: (url: string, init?: RequestInit) => Promise<Response | null>,
  callbacks: GitCallbacks = {},
  openConfirm: (title: string) => Promise<boolean> = () => Promise.resolve(true),
) {
  const toasts: string[] = [];
  const openTabs = ref<Tab[]>([]);
  const models: Record<string, FakeModel | undefined> = {};
  const originalFileContent: Record<string, string | undefined> = {};
  const readOnlyTabs = ref(new Set<string>());
  const api = setupEditorGit(
    { openTabs, models, originalFileContent, readOnlyTabs },
    {
      showToast: (m) => toasts.push(m),
      http: clientSurFetch(respond),
      openPrompt: () => Promise.resolve(""),
      openConfirm,
    },
    callbacks,
  );
  return { api, toasts, openTabs, models, originalFileContent, readOnlyTabs };
}

describe("Git de l'éditeur", () => {
  it("le statut d'un dépôt quitté pendant la requête est jeté", async () => {
    let release: (r: Response) => void = () => undefined;
    const v = mount((url) =>
      url.includes("repo=a")
        ? new Promise<Response>((r) => {
            release = r;
          })
        : Promise.resolve(
            json({
              is_repo: true,
              repo: "b",
              branch: "b",
              ahead: 0,
              behind: 0,
              remote_url: "",
              staged: [],
              modified: [],
              untracked: [],
              conflicted: [],
              operation: null,
              truncated: false,
            }),
          ),
    );
    v.api.gitCurrentRepo.value = "a";
    const slow = v.api.gitRefresh();
    v.api.gitCurrentRepo.value = "b";
    await v.api.gitRefresh();
    release(
      json({
        is_repo: true,
        repo: "a",
        branch: "a",
        ahead: 0,
        behind: 0,
        remote_url: "",
        staged: [],
        modified: [],
        untracked: [],
        conflicted: [],
        operation: null,
        truncated: false,
      }),
    );
    await slow;
    expect(v.api.gitStatus.value?.["branch"]).toBe("b");
  });

  it("push refusé pour authentification : fenêtre d'identifiants ; 409 du relais : simple erreur", async () => {
    let status = 400;
    const v = mount((url) =>
      Promise.resolve(
        url.includes("push")
          ? json({ detail: "fatal: Authentication failed for 'https://h/o/r.git/'" }, status)
          : json({}),
      ),
    );
    await v.api.gitPush(true);
    expect(v.api.showGitAuth.value).toBe(true);
    expect(v.toasts).toContain("Authentification requise");
    v.api.showGitAuth.value = false;
    status = 409;
    await v.api.gitPush();
    expect(v.api.showGitAuth.value).toBe(false);
    expect(v.toasts).toContain("fatal: Authentication failed for 'https://h/o/r.git/'");
    expect(v.api.gitLoading.value).toBe(false);
    // Ce que git dit vraiment dans le bac (il ne peut pas demander d'identifiants) ouvre aussi la fenêtre ; une sortie de progression avec « 403 » non.
    const sandbox = mount((url) =>
      Promise.resolve(
        url.includes("push")
          ? json({ detail: "fatal: could not read Username for 'https://h': terminal prompts disabled" }, 400)
          : json({}),
      ),
    );
    await sandbox.api.gitPush();
    expect(sandbox.api.showGitAuth.value).toBe(true);
    const progression = mount((url) =>
      Promise.resolve(
        url.includes("push")
          ? json({ detail: "remote: Counting objects: 403, done.\nerror: failed to push some refs" }, 400)
          : json({}),
      ),
    );
    await progression.api.gitPush();
    expect(progression.api.showGitAuth.value).toBe(false);
  });

  it("typed credentials are for the server of the shown repo, then for the one that asks; never for another", async () => {
    const sent: Record<string, unknown>[] = [];
    let remote = "https://forge.lan/o/r.git";
    let refusal = "";
    const v = mount((url, init) => {
      if (url.includes("/status"))
        return Promise.resolve(
          json({
            is_repo: true,
            repo: "a",
            branch: "main",
            ahead: 0,
            behind: 0,
            remote_url: remote,
            staged: [],
            modified: [],
            untracked: [],
            conflicted: [],
            operation: null,
            truncated: false,
          }),
        );
      if (!url.includes("/push")) return Promise.resolve(json({}));
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Promise.resolve(refusal ? json({ detail: refusal }, 400) : json({ ok: true, message: "" }));
    });
    const type = (): void => {
      v.api.gitCredUser.value = "u";
      v.api.gitCredToken.value = "tok";
    };
    v.api.gitCurrentRepo.value = "a";
    await v.api.gitRefresh();
    type();
    await v.api.gitPush();
    expect(sent.at(-1)).toMatchObject({ cred_token: "tok", cred_origin: "https://forge.lan" });
    // Another server refuses the push: what was typed for the first one is forgotten.
    refusal = "fatal: could not read Username for 'https://mirror.lan:8443': terminal prompts disabled";
    await v.api.gitPush();
    expect([v.api.gitCredOrigin.value, v.api.gitCredToken.value]).toEqual(["https://mirror.lan:8443", ""]);
    refusal = "";
    type();
    await v.api.gitAfterAuth();
    expect(sent.at(-1)).toMatchObject({ cred_token: "tok", cred_origin: "https://mirror.lan:8443" });
    // The same repo read again keeps them; a repo on another server does not.
    await v.api.gitRefresh();
    expect(v.api.gitCredToken.value).toBe("tok");
    remote = "https://elsewhere.lan/o/r.git";
    await v.api.gitRefresh();
    await v.api.gitPush();
    expect(sent.at(-1)).not.toHaveProperty("cred_token");
  });

  it("onglets du dépôt rechargés après un pull, onglets modifiés gardés puis vérifiés", async () => {
    const reread: string[] = [];
    let checked = 0;
    const v = mount(() => Promise.resolve(json({})), {
      _tabIsDirty: (p) => p === "d/b.py",
      reloadTab: (p) => {
        reread.push(p);
        return Promise.resolve(true);
      },
      checkDisk: () => checked++,
    });
    v.openTabs.value = [
      { path: "d/a.py", name: "a.py" },
      { path: "d/b.py", name: "b.py" },
      { path: "autre/c.py", name: "c.py" },
    ];
    v.api.gitCurrentRepo.value = "d";
    await v.api.gitPull();
    expect(reread).toEqual(["d/a.py"]);
    expect(checked).toBe(1);
    expect(v.toasts).toContain("Pull réussi");
  });

  it("diff d'un commit : contenu historique écrit par opérations d'édition (jamais setValue), onglet en lecture seule", async () => {
    const model = new FakeModel("ligne 1\nactuelle\nligne 3");
    let diffBefore: string | null = null;
    const v = mount(
      (url) =>
        Promise.resolve(
          json({
            content: url.includes(encodeURIComponent("h~1")) ? "avant" : "ligne 1\nhistorique\nligne 3",
          }),
        ),
      {
        _modelOk: () => true,
        showDiffForMessage: (_p, before) => {
          diffBefore = before;
        },
      },
    );
    v.models["f.py"] = model;
    await v.api.gitShowFileDiff("h", "f.py");
    expect(model.getValue()).toBe("ligne 1\nhistorique\nligne 3");
    expect(model.setValues).toBe(0);
    expect(model.operations).toBe(1);
    expect(v.readOnlyTabs.value.has("f.py")).toBe(true);
    expect(v.originalFileContent["f.py"]).toBe("ligne 1\nhistorique\nligne 3");
    expect(diffBefore).toBe("avant");
  });

  it("diff refusé sur un onglet modifié", async () => {
    const v = mount(() => Promise.resolve(json({})), { _tabIsDirty: () => true });
    await v.api.gitShowFileDiff("h", "f.py");
    expect(v.toasts[0]).toMatch(/Enregistrez d’abord f\.py/);
  });
});

describe("remplacerContenu", () => {
  it("édition minimale ; modèle libéré refusé ; texte identique sans opération", () => {
    const m = new FakeModel("a\nb\nc\n");
    expect(replaceContent(m, "a\nB\nc\nd\n")).toBe(true);
    expect(m.getValue()).toBe("a\nB\nc\nd\n");
    expect(m.setValues).toBe(0);
    const n = m.operations;
    expect(replaceContent(m, "a\nB\nc\nd\n")).toBe(true);
    expect(m.operations).toBe(n);
    m.released = true;
    expect(replaceContent(m, "x")).toBe(false);
  });
});

describe("a repo stopped in a Git operation", () => {
  const status = (over: object = {}) => ({
    is_repo: true,
    repo: "r",
    branch: "main",
    ahead: 0,
    behind: 0,
    remote_url: "",
    staged: [],
    modified: [],
    untracked: [],
    conflicted: [],
    operation: null,
    truncated: false,
    ...over,
  });
  const stopped = {
    ok: false,
    conflicts: true,
    conflicted_files: ["f.txt"],
    message: "1 file(s) in conflict",
  };

  /** The panel on a fake server: the replies of one action in order, the status read afterwards, the answers given to the confirmation windows. */
  function panel(action: string, replies: Response[], after: object, answers: boolean[] = []) {
    const sent: unknown[] = [];
    const asked: string[] = [];
    const v = mount(
      (url, init) => {
        if (new RegExp(`/git/${action}(\\?|$)`, "u").test(url)) {
          sent.push(JSON.parse(String(init?.body)));
          return Promise.resolve(replies.shift() ?? null);
        }
        const reads: Record<string, object> = {
          status: status(after),
          tree: { items: [], truncated: false },
          log: { commits: [] },
        };
        return Promise.resolve(json(reads[/\/git\/(\w+)/u.exec(url)?.[1] ?? ""] ?? {}));
      },
      {},
      (title) => {
        asked.push(title);
        return Promise.resolve(answers.shift() ?? false);
      },
    );
    v.api.gitCurrentRepo.value = "r";
    return { ...v, sent, asked };
  }

  it.each([
    ["pull", "rebase", (api: ReturnType<typeof mount>["api"]) => api.gitPull(true)],
    ["rebase", "rebase", (api: ReturnType<typeof mount>["api"]) => api.gitRebase("dev")],
    ["stash", "stash", (api: ReturnType<typeof mount>["api"]) => api.gitStash("pop")],
    ["continue", "rebase", (api: ReturnType<typeof mount>["api"]) => api.gitContinue()],
  ] as const)(
    "%s stopped on conflicts: said, and the state is read again",
    async (action, operation, run) => {
      const v = panel(action, [json(stopped)], { operation, conflicted: [{ path: "f.txt", status: "UU" }] });
      await run(v.api);
      expect(v.toasts).toEqual(["1 conflit détecté"]);
      expect(v.api.gitStatus.value).toMatchObject({ operation, conflicted: [{ path: "f.txt" }] });
    },
  );

  it("a refused action still reads the state again", async () => {
    const v = panel("rebase", [json({ detail: "fatal: no" }, 400)], { operation: "rebase" });
    await v.api.gitRebase("dev");
    expect(v.toasts).toEqual(["fatal: no"]);
    expect(v.api.gitStatus.value?.operation).toBe("rebase");
  });

  it("aborting asks first: refused, nothing is sent; accepted, the state follows", async () => {
    const v = panel("abort", [json({ ok: true })], {}, [false, true]);
    await v.api.gitAbort();
    expect(v.sent).toEqual([]);
    await v.api.gitAbort();
    expect([v.sent, v.asked.length, v.toasts]).toEqual([[{ repo: "r" }], 2, ["Opération abandonnée"]]);
    expect(v.api.gitStatus.value?.operation).toBeNull();
  });

  it("resolving sends the side and the file; a kept stash is said", async () => {
    const done = { ok: true, resolved: 1, all_resolved: true, conflicted_files: [] };
    const v = panel("merge-resolve", [json(done), json(done)], { operation: "stash" });
    await v.api.gitMergeResolve("incoming", ["f.txt"]);
    await v.api.gitMergeResolve("current", ["f.txt"]);
    expect(v.sent).toEqual([
      { repo: "r", strategy: "incoming", files: ["f.txt"] },
      { repo: "r", strategy: "current", files: ["f.txt"] },
    ]);
    expect(v.toasts).toEqual(["Conflits résolus", "Conflits résolus, stash conservé"]);
  });

  it("the merge window keeps the files still in conflict, those of the next commit included", async () => {
    const left = { ok: true, resolved: 1, all_resolved: false, conflicted_files: ["g.txt"] };
    const v = panel("merge-resolve", [json(left)], { operation: "merge" });
    v.api.gitMergePreview.value = {
      branch: "dev",
      commits: [],
      files: [],
      total_add: 0,
      total_del: 0,
      conflicts: ["f.txt", "g.txt"],
    };
    await v.api.gitMergeResolve("current", ["f.txt"]);
    expect(v.api.gitMergePreview.value?.conflicts).toEqual(["g.txt"]);
    expect(v.toasts).toEqual(["1 fichier résolu"]);
  });

  it("restoring over uncommitted changes: a second question, then the forced restore names its backup", async () => {
    const restored = { ok: true, message: "", previous_head: "c", backup_ref: "restore-backup-1" };
    const v = panel(
      "restore-commit",
      [json({ detail: "dirty" }, 409), json({ detail: "dirty" }, 409), json(restored)],
      {},
      [true, false, true, true],
    );
    await v.api.gitRestoreCommit("abcdef1234");
    expect([v.sent, v.toasts]).toEqual([[{ repo: "r", hash: "abcdef1234", force: false }], []]);
    await v.api.gitRestoreCommit("abcdef1234");
    expect(v.sent.slice(1)).toEqual([
      { repo: "r", hash: "abcdef1234", force: false },
      { repo: "r", hash: "abcdef1234", force: true },
    ]);
    expect(v.toasts).toEqual(["Restauré, sauvegarde : restore-backup-1"]);
    expect(v.asked).toHaveLength(4);
  });

  it("restoring refused for another reason: the server's text, no second question", async () => {
    const v = panel("restore-commit", [json({ detail: "A merge is in progress" }, 400)], {}, [true]);
    await v.api.gitRestoreCommit("abcdef1234");
    expect([v.toasts, v.asked.length]).toEqual([["A merge is in progress"], 1]);
  });

  it("a remote branch: sent whole, the local one that follows it is named", async () => {
    const v = panel("checkout", [json({ ok: true, message: "" })], { branch: "feat/x" });
    await v.api.gitCheckout("origin/feat/x", { track: true });
    expect(v.sent).toEqual([{ repo: "r", branch: "origin/feat/x", track: true }]);
    expect(v.toasts).toEqual(["Branche : feat/x"]);
  });

  it.each([
    [200, 1],
    [400, 0],
  ])("a remote answered %i: its branches fetched %i time(s)", async (code, times) => {
    const v = panel("(remote|fetch)", [json({ ok: true, detail: "no" }, code), json({ ok: true })], {});
    v.api.gitRemoteForm.value.url = "https://h/o/r.git";
    await v.api.gitSetRemote();
    expect(v.sent).toHaveLength(1 + times);
  });
});

describe("the repo shown changes while something is under way", () => {
  const status = (repo: string, over: object = {}): Response =>
    json({
      ...{ is_repo: true, repo, branch: "main", ahead: 0, behind: 0 },
      remote_url: `https://forge.lan/o/${repo}.git`,
      ...{ staged: [], modified: [], untracked: [], conflicted: [], operation: null, truncated: false },
      ...over,
    });
  const repoOf = (url: string): string => new URL(url, "http://x").searchParams.get("repo") ?? "";
  const usual = (url: string): Response => {
    const repo = repoOf(url);
    const commit = { hash: repo.repeat(40), short: repo, author: "x", message: `commit of ${repo}` };
    if (url.includes("/status")) return status(repo);
    if (url.includes("/branches")) return json({ current: "main", local: ["main", repo], remote: [] });
    return json(url.includes("/log") ? { commits: [commit] } : { ok: true, message: "" });
  };

  /** The panel on two repos, `a` shown; a request whose address holds `held` waits for `release`. */
  async function panel(
    held: string,
    answer: (url: string) => Response | null = () => null,
    confirm?: () => Promise<boolean>,
  ) {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    const waiting: ((r: Response) => void)[] = [];
    const v = mount(
      (url, init) => {
        if (init?.body) sent.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
        if (held && url.includes(held)) return new Promise<Response>((r) => waiting.push(r));
        return Promise.resolve(answer(url) ?? usual(url));
      },
      {},
      confirm,
    );
    v.api.gitSectionOpen.value.log = true;
    v.api.gitSelectRepo("a");
    await vider();
    const release = (body: unknown, code = 200): void => waiting.shift()?.(json(body, code));
    return {
      ...v,
      sent,
      release,
      bodies: (route: string) => sent.filter((s) => s.url.endsWith(route)).map((s) => s.body),
    };
  }

  it("nothing of the former one stays on screen, not even until the new one is read", async () => {
    const v = await panel("");
    const { api } = v;
    await api.gitViewCommitDiff({ hash: "a".repeat(40), short: "a", author: "x", message: "m" });
    api.gitRemoteForm.value.url = "https://forge.lan/o/a.git";
    expect([api.gitStatus.value?.repo, api.gitBranches.value.local, api.gitLog.value.length]).toEqual([
      "a",
      ["main", "a"],
      1,
    ]);
    api.gitSelectRepo("b");
    expect([
      api.gitStatus.value,
      api.gitBranches.value.local,
      api.gitLog.value,
      api.gitDiffData.value,
    ]).toEqual([null, [], [], null]);
    expect(api.gitRemoteForm.value.url).toBe("");
    await vider();
    expect(api.gitLog.value.map((c) => c.message)).toEqual(["commit of b"]);
  });

  it("a commit opened, or a branch compared, that answers too late is not shown", async () => {
    const opened = await panel("/commit-diff");
    const commit = { hash: "a".repeat(40), short: "a", author: "x", message: "of a" };
    const reading = opened.api.gitViewCommitDiff(commit);
    opened.api.gitSelectRepo("b");
    opened.release({ files: [{ status: "M", path: "x" }] });
    await reading;
    expect(opened.api.gitDiffData.value).toBeNull();
    const compared = await panel("/merge-preview");
    const replies = ["big", "small"].map((branch) => compared.api.gitLoadMergePreview(branch));
    const preview = (branch: string) => ({ branch, commits: [], files: [], total_add: 0, total_del: 0 });
    compared.release(preview("big"));
    await replies[0];
    expect(compared.api.gitMergePreview.value).toBeNull();
    compared.release(preview("small"));
    await replies[1];
    expect(compared.api.gitMergePreview.value?.branch).toBe("small");
  });

  it("an operation goes to the repo it was asked for, and its refusal asks nothing for another one", async () => {
    const v = await panel("/push", undefined, () => {
      v.api.gitCurrentRepo.value = "b";
      return Promise.resolve(true);
    });
    const push = v.api.gitPush(true);
    await vider();
    const confirmed = {
      "/discard": () => v.api.gitDiscard(["f.txt"]),
      "/abort": () => v.api.gitAbort(),
      "/revert-last": () => v.api.gitRevertLast(),
      "/restore-commit": () => v.api.gitRestoreCommit("abc"),
    };
    for (const [route, run] of Object.entries(confirmed)) {
      v.api.gitCurrentRepo.value = "a";
      await run();
      expect(v.bodies(route), route).toMatchObject([{ repo: "a" }]);
    }
    v.release(
      { detail: "fatal: could not read Username for 'https://forge.lan': terminal prompts disabled" },
      400,
    );
    await push;
    expect([v.api.showGitAuth.value, v.bodies("/push")]).toEqual([false, [{ force: true, repo: "a" }]]);
  });

  it("busy until the last operation ends", async () => {
    const v = await panel("/pull");
    const pull = v.api.gitPull();
    await vider();
    await v.api.gitStage(["x"]);
    expect(v.api.gitLoading.value).toBe(true);
    v.release({ ok: true, message: "" });
    await pull;
    expect(v.api.gitLoading.value).toBe(false);
  });

  it("a state that cannot be read keeps the last one; an operation out of time is told as such", async () => {
    let broken = false;
    const v = await panel("", (url) =>
      broken && /\/(?:status|stash)/u.test(url) ? json({ detail: "git stash: timed out" }, 504) : null,
    );
    broken = true;
    await v.api.gitStash("pop");
    expect(v.api.gitStatus.value?.repo).toBe("a");
    expect(v.toasts[0]).toContain("Temps dépassé");
  });

  it("a created repo is shown with its own history; a logout closes its windows and empties their fields", async () => {
    const repos = ["a", "new"].map((name) => ({ path: name, name, branch: "main" }));
    const v = await panel("", (url) =>
      url.endsWith("/clone")
        ? json({ ok: true, repo: "new", message: "", credentials_saved: false })
        : url.endsWith("/repos")
          ? json({ repos })
          : null,
    );
    v.api.gitCloneForm.value = { url: "https://forge.lan/o/new.git", dir: "" };
    await v.api.gitClone();
    await vider();
    expect([v.api.gitCurrentRepo.value, v.api.gitLog.value.map((c) => c.message)]).toEqual([
      "new",
      ["commit of new"],
    ]);
    v.api.gitInitForm.value.dir = "mine";
    v.api.gitRemoteForm.value.url = "https://private.lan/x.git";
    v.api.showGitRemoteModal.value = true;
    v.api.resetOnLogout();
    expect([
      v.api.gitInitForm.value.dir,
      v.api.gitRemoteForm.value.url,
      v.api.showGitRemoteModal.value,
    ]).toEqual(["", "", false]);
  });

  it("the repos of the account chosen last; those a service could not give are said", async () => {
    const v = await panel("/connectors/");
    const repo = (full_name: string) => ({
      ok: true,
      repos: [{ full_name, clone_url: `https://h/${full_name}` }],
    });
    const lists = ["1", "2"].map((id) => {
      v.api.gitCloneConnectorId.value = id;
      return v.api.gitLoadConnectorRepos(id);
    });
    v.release(repo("first/a"));
    await lists[0];
    expect([v.api.gitCloneRepos.value, v.api.gitCloneReposLoading.value]).toEqual([[], true]);
    v.release({ ...repo("second/b"), error: "w1: HTTP 403: Forbidden" });
    await lists[1];
    expect(v.api.gitCloneRepos.value.map((r) => r.full_name)).toEqual(["second/b"]);
    expect([v.api.gitCloneReposLoading.value, v.toasts]).toEqual([
      false,
      ["Liste incomplète : w1: HTTP 403: Forbidden"],
    ]);
  });

  it("a version that cannot be read is an error, never an empty file; one the commit does not have is empty", async () => {
    const shown: string[] = [];
    let code = 504;
    const v = mount(
      (url) =>
        Promise.resolve(
          url.includes(encodeURIComponent("h~1")) ? json({ detail: "x" }, code) : json({ content: "now" }),
        ),
      { _modelOk: () => true, showDiffForMessage: (_p, before) => shown.push(before) },
    );
    v.models["f.py"] = new FakeModel("live");
    await v.api.gitShowFileDiff("h", "f.py");
    expect([shown, v.models["f.py"]?.getValue(), v.toasts.length]).toEqual([[], "live", 1]);
    code = 404;
    await v.api.gitShowFileDiff("h", "f.py");
    expect([shown, v.models["f.py"]?.getValue()]).toEqual([[""], "now"]);
  });
});
