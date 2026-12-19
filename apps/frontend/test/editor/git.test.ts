// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/git.test.ts — Git de l'éditeur : réponse périmée d'un autre dépôt, authentification du push, onglets rechargés, diff d'un commit écrit par opérations d'édition. */
import { describe, expect, it } from "vitest";
import { ref } from "vue";

import { replaceContent } from "../../src/features/editor/model-writing";
import type { Tab } from "../../src/features/editor/files";
import { setupEditorGit } from "../../src/features/editor/git";
import type { GitCallbacks } from "../../src/features/editor/git";
import { FakeModel } from "./fake-model";
import { clientSurFetch } from "../aides";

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
