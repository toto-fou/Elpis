// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-tools.test.ts — git family of the host: golden definitions, tools against the real Python agent and the relay (no container), PRs and credentials through the core callback, token never sent outside the exact host. */
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { AgentClient, arreterRelais, fileEntry } from "../src/files";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import type { Golden } from "@elpis/mcp-tools";
import goldenGit from "../src/mcp/git/git.golden.json" with { type: "json" };
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "./files/aides";
import { BASIC, demarrerAmont, git, JETON } from "./files/amont-git";
import type { Amont } from "./files/amont-git";
import { brancherRappelProfil, Espace, installerFabriqueEspace } from "../src/mcp/espace";
import { gitError, validIntent, intentSlug } from "../src/mcp/git/common";
import { familleGit } from "../src/mcp/git/famille";
import { DIFF_PREVIEW } from "../src/mcp/git/query";
import type { RappelGit } from "../src/mcp/git/famille";
import type { PrOutcome } from "../src/mcp/git/work";

/** First non-loopback IPv4: the upstream is not critical there (the relay's `critical_only` guard refuses loopback). */
const LAN =
  Object.values(networkInterfaces())
    .flat()
    .find((i) => i?.family === "IPv4" && !i.internal)?.address ?? null;

const META = { username: "alice", user_id: "7" };

let root = "";
let cleanup: () => void = () => undefined;
let sandbox: BacTest;
let upstream: Amont | null = null;

beforeEach(() => {
  [root, cleanup] = dossierTemporaire("elpis-git-famille-");
  sandbox = new BacTest(root, "alice");
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(root, "fh"));
  vi.stubEnv("FSTOOLS_FLOCK", "0");
  installerFabriqueEspace(async () => new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox)));
});

afterEach(async () => {
  installerFabriqueEspace(null);
  brancherRappelProfil(null);
  vi.unstubAllEnvs();
  await upstream?.fermer();
  upstream = null;
  await sandbox.arreter();
  await arreterRelais();
  cleanup();
});

interface Fake {
  readonly callback: RappelGit;
  readonly prs: unknown[];
  readonly recorded: unknown[];
  /** Presence checks done without reading the token (tool messages). */
  readonly presenceChecks: unknown[];
  issue: PrOutcome | null | undefined;
}

/** Simulated core: alice's identity, the git account token for the upstream host only (signed account recorded), PRs recorded. */
function fake(
  o: {
    token?: boolean;
    issue?: PrOutcome | null;
  } = {},
): Fake {
  const prs: unknown[] = [];
  const recorded: unknown[] = [];
  const presenceChecks: unknown[] = [];
  const f = { prs, recorded, presenceChecks, issue: o.issue } as Fake;
  const host = (url: string): string => url.replace(/^https?:\/\//u, "").split("/")[0] ?? "";
  const callback: RappelGit = {
    actif: true,
    identityForUsername: (u) =>
      Promise.resolve(u === "alice" ? { user_id: 7, network_profile_id: "isolated" } : null),
    gitCredential: (account, url) => {
      recorded.push([account, url]);
      return Promise.resolve(
        o.token && upstream && host(url) === host(upstream.url)
          ? { username: "u", token: JETON, host: host(upstream.url) }
          : null,
      );
    },
    identifiantGitDisponible: (account, url) => {
      presenceChecks.push([account, url]);
      return Promise.resolve(Boolean(o.token && upstream && host(url) === host(upstream.url)));
    },
    connectorScopes: () => Promise.resolve([]),
    ouvrirPr: (account, d) => {
      prs.push([account, d]);
      return Promise.resolve(
        f.issue === undefined
          ? {
              outcome: "opened",
              provider_type: "gitea",
              pr_url: "http://forge/o/r/pulls/1",
              pr_number: 1,
              already_open: false,
              draft: d.draft,
            }
          : f.issue,
      );
    },
  };
  return Object.assign(f, { callback });
}

async function client(callback: RappelGit | null): Promise<{ c: Client; close: () => Promise<void> }> {
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  const family = familleGit({ rappel: callback });
  server.enregistrerFamille(family.famille, family.outils);
  const conn = await ouvrirEnMemoire(server, { famille: "git" });
  const c = new Client({ name: "test", version: "1" });
  await c.connect(conn.transport);
  return { c, close: () => conn.fermer() };
}

async function callTool(c: Client, tool: string, args: Dict): Promise<Dict> {
  const reply = (await c.callTool({ name: tool, arguments: args, _meta: META })) as Dict;
  const structured = reply["structuredContent"] as Dict | undefined;
  const text = ((reply["content"] as Dict[])[0]?.["text"] as string | undefined) ?? "{}";
  return (structured?.["result"] as Dict | undefined) ?? (JSON.parse(text) as Dict);
}

const workPath = (rel: string): string => path.join(sandbox.sandboxPath, rel);

describe("git family: definition", () => {
  it("tools/list returns the golden definitions, identical and in order", () => {
    const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
    const family = familleGit({});
    server.enregistrerFamille(family.famille, family.outils);
    expect(family.famille).toBe("git");
    expect(server.lister({ jeton: null, famille: "git" }).tools).toEqual((goldenGit as Golden).outils);
  });
});

describe("no git tool receives a credential", () => {
  it("git_set_credential no longer exists; git_clone refuses username and token (closed schema)", async () => {
    const f = fake();
    const { c, close } = await client(f.callback);
    try {
      const names = (await c.listTools()).tools.map((o) => o.name);
      expect(names).not.toContain("git_set_credential");
      expect(names).toHaveLength(10);
      const clone = (await c.listTools()).tools.find((o) => o.name === "git_clone");
      expect(Object.keys((clone?.inputSchema.properties ?? {}) as Dict)).toEqual([
        "url",
        "into_path",
        "branch",
      ]);
      expect(String(clone?.description)).toContain("Settings \u203a Secrets \u203a Git accounts");
      const r = (await c.callTool({
        name: "git_clone",
        arguments: { url: "https://forge.lan/o/r.git", token: "pat-secret" },
        _meta: META,
      })) as Dict;
      expect(r["isError"]).toBe(true);
      expect(f.recorded).toEqual([]);
      expect(f.presenceChecks).toEqual([]);
    } finally {
      await close();
    }
  });
});

describe.skipIf(!PYTHON)("local repo through the sandbox agent", () => {
  it("init, write tracked in the history, agent branch, commit, inspection, abandon", async () => {
    const { c, close } = await client(fake().callback);
    try {
      expect(await callTool(c, "git_query", { repo: "", action: "repos" })).toEqual({
        ok: true,
        repos: [],
        count: 0,
        sandbox_root: "/work",
      });
      expect(await callTool(c, "git_action", { repo: "proj", action: "init" })).toMatchObject({ ok: true });
      const w = await callTool(c, "git_write", {
        repo: "proj",
        action: "write",
        path: "src/a.py",
        content: "x = 1\n",
      });
      expect(w).toMatchObject({ ok: true, path: "src/a.py", bytes: 6, action: "overwrite" });
      expect(readFileSync(workPath("proj/src/a.py"), "utf-8")).toBe("x = 1\n");
      expect(((await fileEntry(7, "proj/src/a.py")) as Dict | null)?.["versions"]).toHaveLength(1);
      const sw = await callTool(c, "git_start_work", { repo: "proj", branch_intent: "add-a" });
      expect(sw["ok"]).toBe(true);
      const br = String(sw["branch"]);
      expect(br).toMatch(/^agent\/add-a-[0-9a-f]{8}$/u);
      expect(await callTool(c, "git_commit", { repo: "proj", message: "feat: a" })).toMatchObject({
        ok: true,
        branch: br,
      });
      expect(await callTool(c, "git_inspect", { repo: "proj" })).toMatchObject({ ok: true, branch: br });
      expect(String((await callTool(c, "git_query", { repo: "proj", action: "log" }))["stdout"])).toContain(
        "feat: a",
      );
      expect(await callTool(c, "git_abandon", { repo: "proj" })).toMatchObject({
        ok: true,
        deleted_branch: br,
      });
      expect(await callTool(c, "git_submit", { repo: "proj", title: "x" })).toMatchObject({
        ok: false,
        error: "protected_branch",
      });
    } finally {
      await close();
    }
  });
});

describe("stable error codes (harness B-07)", () => {
  it("the code is the head of the message, without its data; the message keeps the detail", () => {
    for (const [message, code] of [
      ['Invalid branch_intent "probe change" — must be lowercase', "invalid_branch_intent"],
      ['Invalid branch_intent "autre chose" — must be lowercase', "invalid_branch_intent"],
      ["bad_regex: missing ), unterminated subpattern at position 0", "bad_regex"],
      ['Invalid path: "/etc/passwd". Use a path RELATIVE to the repo root', "invalid_path"],
      ["Repo not found: projet. Use git_query(action='repos')", "repo_not_found"],
      ["too_large: 123456B", "too_large"],
      ["unexpected: 'int' object has no attribute 'get'", "unexpected"],
      ['repo must be a RELATIVE path, not absolute. Got: "/x".', "repo_not_relative"],
      ["repo path may not contain '..' (path traversal). Got: \"a/..\".", "repo_traversal"],
      ["target required (ref to pick)", "target_required"],
      ["lone surrogate '\\ud800' at position 3, not encodable as UTF-8", "invalid_text"],
      ["clone_url_blocked: repository refused (SSRF protection): credentials_in_url", "clone_url_blocked"],
      ["protected_branch", "protected_branch"],
      ["", "git_error"],
    ] as const)
      expect([message, gitError(message)]).toEqual([message, { ok: false, error: code, message }]);
  });
});

describe.skipIf(!PYTHON)("stable codes end to end (harness B-07)", () => {
  it("a repo name or a base that reads as a git option is refused, and nothing runs", async () => {
    const { c, close } = await client(fake().callback);
    try {
      for (const action of ["init", "clone"]) {
        const r = await callTool(c, "git_action", { repo: "--bare", action, target: "https://h/o/r.git" });
        expect(r["ok"], action).toBe(false);
        expect(String(r["message"]), action).toContain("invalid repo name");
      }
      expect(readdirSync(sandbox.sandboxPath)).toEqual([]);
      const made = await callTool(c, "git_action", { repo: "proj", action: "init" });
      expect(made["ok"], JSON.stringify(made)).toBe(true);
      // The policy file is the repository's: it can hold any name.
      writeFileSync(
        path.join(workPath("proj"), ".git-tool-policy.json"),
        JSON.stringify({ protected_branches: ["main", "-Cmain"] }),
      );
      const head = git(workPath("proj"), "rev-parse", "main");
      const r = await callTool(c, "git_start_work", { repo: "proj", branch_intent: "x-y", base: "-Cmain" });
      expect([r["ok"], String(r["message"])]).toEqual([false, 'Invalid branch name: "-Cmain"']);
      expect([
        git(workPath("proj"), "rev-parse", "main"),
        git(workPath("proj"), "branch", "--show-current"),
      ]).toEqual([head, "main\n"]);
    } finally {
      await close();
    }
  });

  it("stable codes end to end: intent, regex, missing repo", async () => {
    const { c, close } = await client(fake().callback);
    try {
      expect(await callTool(c, "git_action", { repo: "proj", action: "init" })).toMatchObject({ ok: true });
      expect(await callTool(c, "git_start_work", { repo: "proj", branch_intent: "?!" })).toMatchObject({
        ok: false,
        error: "invalid_branch_intent",
      });
      await callTool(c, "git_write", { repo: "proj", action: "write", path: "a.txt", content: "a\n" });
      expect(
        await callTool(c, "git_write", {
          repo: "proj",
          action: "replace",
          path: "a.txt",
          find: "(",
          regex: true,
        }),
      ).toMatchObject({ ok: false, error: "bad_regex" });
      expect(await callTool(c, "git_query", { repo: "absent", action: "status" })).toMatchObject({
        ok: false,
        error: "repo_not_found",
      });
    } finally {
      await close();
    }
  });
});

describe("branch_intent slugged before validation (harness B-17)", () => {
  it("lowercase, accents removed, blanks and _ turned into -, the rest dropped; refused only if the slug stays invalid", () => {
    for (const [raw, slug] of [
      ["probe change", "probe-change"],
      ["  Fix_Login  Validation ", "fix-login-validation"],
      ["Corriger l'été", "corriger-lete"],
      ["add/csv:export!", "addcsvexport"],
      ["--déjà--fait--", "deja-fait"],
    ] as const)
      expect([raw, intentSlug(raw), validIntent(raw)]).toEqual([raw, slug, slug]);
    const long = "a".repeat(30) + " " + "b".repeat(30);
    expect(() => validIntent(long)).toThrow(`Try branch_intent="${"a".repeat(30)}-${"b".repeat(10)}".`);
    for (const raw of ["?!", "é", "ab"]) {
      expect(() => validIntent(raw)).toThrow(/^Invalid branch_intent .* Examples:/u);
      expect(() => validIntent(raw)).not.toThrow(/Try branch_intent/u);
    }
    expect(() => validIntent("   ")).toThrow(/^branch_intent required/u);
  });
});

describe.skipIf(!PYTHON)("git_start_work accepts an intent to normalize (harness B-17)", () => {
  it("'Probe change' gives the branch agent/probe-change-<hex>", async () => {
    const { c, close } = await client(fake().callback);
    try {
      expect(await callTool(c, "git_action", { repo: "proj", action: "init" })).toMatchObject({ ok: true });
      const sw = await callTool(c, "git_start_work", { repo: "proj", branch_intent: "Probe change" });
      expect(sw).toMatchObject({ ok: true });
      expect(String(sw["branch"])).toMatch(/^agent\/probe-change-[0-9a-f]{8}$/u);
    } finally {
      await close();
    }
  });
});

describe.skipIf(!PYTHON)("git_commit refuses a staged secret (harness B-06)", () => {
  it("token and .env: secrets_detected refusal, findings masked, nothing committed; allow_secrets=true forces it", async () => {
    const token = ["gh", "p_", "Zq8Rt3Lm2Kp9Xv4Nb7Wc1Hy6Jd3Fs5Ga0Qe8"].join("");
    const password = ["s3cr", "et-Pa", "ss!"].join("");
    const { c, close } = await client(fake().callback);
    try {
      expect(await callTool(c, "git_action", { repo: "proj", action: "init" })).toMatchObject({ ok: true });
      await callTool(c, "git_write", {
        repo: "proj",
        action: "write",
        path: "a.py",
        content: `k = "${token}"\n`,
      });
      await callTool(c, "git_write", {
        repo: "proj",
        action: "write",
        path: ".env",
        content: `DEBUG=1\nDB_PASSWORD=${password}\n`,
      });
      const r = await callTool(c, "git_commit", { repo: "proj", message: "feat: a" });
      expect(r).toMatchObject({ ok: false, error: "secrets_detected", findings_total: 2 });
      expect(r["findings"]).toEqual([
        { file: ".env", line: 2, kind: "env_secret", preview: "DB_PASSWORD=****(12 chars)" },
        { file: "a.py", line: 1, kind: "github_token", preview: "ghp_****(40 chars)" },
      ]);
      expect(JSON.stringify(r)).not.toContain(token.slice(4));
      expect(JSON.stringify(r)).not.toContain(password);
      expect(
        String((await callTool(c, "git_query", { repo: "proj", action: "log" }))["stdout"]),
      ).not.toContain("feat: a");
      expect(
        await callTool(c, "git_commit", { repo: "proj", message: "feat: a", allow_secrets: true }),
      ).toMatchObject({ ok: true });
      const sw = await callTool(c, "git_start_work", { repo: "proj", branch_intent: "sans-secret" });
      expect(sw).toMatchObject({ ok: true });
      await callTool(c, "git_write", { repo: "proj", action: "write", path: "b.py", content: "x = 1\n" });
      const clean = await callTool(c, "git_commit", { repo: "proj", message: "feat: b" });
      expect(clean).toMatchObject({ ok: true });
      expect(Object.hasOwn(clean, "warning")).toBe(false);
    } finally {
      await close();
    }
  });
});

describe.skipIf(!PYTHON)("git_write never touches a git folder (harness B-05)", () => {
  it("direct path, case, sub-repo, links to .git (relative, absolute, other repo): refused; neighbouring files written", async () => {
    const { c, close } = await client(fake().callback);
    try {
      for (const repo of ["proj", "autre"])
        expect(await callTool(c, "git_action", { repo, action: "init" })).toMatchObject({ ok: true });
      const config = readFileSync(workPath("proj/.git/config"), "utf-8");
      mkdirSync(workPath("proj/sous/.git"), { recursive: true });
      symlinkSync(".git/config", workPath("proj/lien-config"));
      symlinkSync(".git", workPath("proj/lien-dossier"));
      symlinkSync(workPath("autre/.git"), workPath("proj/lien-autre"));
      const refusals = [
        { action: "write", path: ".git/hooks/pre-commit", content: "x" },
        { action: "write", path: "./.git/config", content: "x" },
        { action: "write", path: ".GIT/config", content: "x" },
        { action: "write", path: "sous/.git/config", content: "x" },
        { action: "write", path: "lien-config", content: "x" },
        { action: "write", path: "lien-dossier/hooks/pre-commit", content: "x" },
        { action: "write", path: "lien-autre/config", content: "x" },
        { action: "write", path: ".git/config", content: "x", dry_run: true },
        { action: "write", path: ".git/config", content: "x", mode: "append" },
        { action: "replace", path: ".git/config", find: "[core]", replace: "[x]" },
      ];
      for (const args of refusals)
        expect([args, await callTool(c, "git_write", { repo: "proj", ...args })]).toMatchObject([
          args,
          { ok: false, error: "path_in_git_dir", path: args.path },
        ]);
      expect(readFileSync(workPath("proj/.git/config"), "utf-8")).toBe(config);
      expect(existsSync(workPath("proj/.git/hooks/pre-commit"))).toBe(false);
      expect(existsSync(workPath("proj/.GIT"))).toBe(false);
      expect(existsSync(workPath("autre/.git/config.lock"))).toBe(false);
      expect(readFileSync(workPath("autre/.git/config"), "utf-8")).not.toContain("x");
      for (const path of [".gitignore", ".github/workflows/ci.yml", "src/.gitkeep", "git/config"])
        expect(
          await callTool(c, "git_write", { repo: "proj", action: "write", path, content: "ok\n" }),
        ).toMatchObject({
          ok: true,
          path,
        });
    } finally {
      await close();
    }
  });
});

/** Repo `proj`: first commit on main, an agent branch with a commit, main advanced beside it (as by a human); HEAD on the agent branch. */
async function makeDivergent(c: Client): Promise<string> {
  await callTool(c, "git_action", { repo: "proj", action: "init" });
  await callTool(c, "git_write", { repo: "proj", action: "write", path: "f.txt", content: "1\n" });
  expect(await callTool(c, "git_commit", { repo: "proj", message: "f" })).toMatchObject({ ok: true });
  const br = String(
    (await callTool(c, "git_start_work", { repo: "proj", branch_intent: "diverge" }))["branch"],
  );
  await callTool(c, "git_write", { repo: "proj", action: "write", path: "f.txt", content: "2\n" });
  expect(await callTool(c, "git_commit", { repo: "proj", message: "agent" })).toMatchObject({ ok: true });
  git(workPath("proj"), "checkout", "-q", "main");
  writeFileSync(workPath("proj/f.txt"), "3\n");
  git(workPath("proj"), "commit", "-qam", "main");
  git(workPath("proj"), "checkout", "-q", br);
  return br;
}

describe.skipIf(!PYTHON)("failed git command: never ok: true", () => {
  it("impossible ff-only merge: not_fast_forward, alternatives offered, nothing changed; no-ff conflict listed", async () => {
    const { c, close } = await client(fake().callback);
    try {
      const br = await makeDivergent(c);
      const head = git(workPath("proj"), "rev-parse", "HEAD");
      const r = await callTool(c, "git_action", { repo: "proj", action: "merge", branch: "main" });
      expect(r).toMatchObject({
        ok: false,
        error: "not_fast_forward",
        returncode: 128,
        branch: "main",
        current_branch: br,
      });
      expect(String(r["message"])).toMatch(/^not_fast_forward: fatal: Not possible to fast-forward/u);
      expect(String(r["fix"])).toContain("strategy='no-ff'");
      expect(String(r["fix"])).toContain("`git rebase main`");
      expect(git(workPath("proj"), "rev-parse", "HEAD")).toBe(head);
      const cf = await callTool(c, "git_action", {
        repo: "proj",
        action: "merge",
        branch: "main",
        strategy: "no-ff",
      });
      expect(cf).toMatchObject({ ok: false, error: "merge_conflict", returncode: 1, conflicts: ["f.txt"] });
      expect(String(cf["fix"])).toContain("git reset --merge");
      expect(cf["message"]).toBe("merge_conflict: CONFLICT (content): Merge conflict in f.txt");
      git(workPath("proj"), "merge", "--abort");
    } finally {
      await close();
    }
  });

  it("other failing actions and queries: stable code, return code kept; grep without a match stays a success", async () => {
    const { c, close } = await client(fake().callback);
    try {
      await makeDivergent(c);
      const failures: [string, Dict, string][] = [
        ["git_action", { action: "switch", branch: "absente" }, "switch_failed"],
        ["git_action", { action: "stage", paths: ["absent.txt"] }, "stage_failed"],
        ["git_action", { action: "restore", paths: ["absent.txt"] }, "restore_failed"],
        ["git_action", { action: "stash_pop" }, "stash_pop_failed"],
        ["git_action", { action: "merge", branch: "absente" }, "merge_failed"],
        ["git_action", { action: "cherry_check", target: "absente" }, "cherry_check_failed"],
        ["git_query", { action: "show", target: "absente" }, "unknown_ref"],
        ["git_query", { action: "log", target: "absente" }, "unknown_ref"],
        ["git_query", { action: "diff", target: "absente" }, "unknown_ref"],
        ["git_query", { action: "blame", target: "absent.txt" }, "blame_failed"],
        ["git_query", { action: "find_text", pattern: "re:(" }, "find_text_failed"],
      ];
      for (const [tool, args, code] of failures) {
        const r = await callTool(c, tool, { repo: "proj", ...args });
        expect([tool, args, r]).toMatchObject([tool, args, { ok: false, error: code }]);
        expect([tool, args, r["returncode"]]).not.toEqual([tool, args, 0]);
        expect(String(r["message"]).startsWith(`${code}: `)).toBe(true);
      }
      expect(await callTool(c, "git_query", { repo: "proj", action: "grep", pattern: "zzz" })).toMatchObject({
        ok: true,
        returncode: 1,
        stdout: "",
      });
    } finally {
      await close();
    }
  });
});

describe.skipIf(!PYTHON)("bounded diff and show", () => {
  it("6,000 lines: full stat, head cut at a line end, total size and hint; small diff whole", async () => {
    const { c, close } = await client(fake().callback);
    try {
      await callTool(c, "git_action", { repo: "proj", action: "init" });
      await callTool(c, "git_write", { repo: "proj", action: "write", path: "a.txt", content: "a\n" });
      await callTool(c, "git_commit", { repo: "proj", message: "a" });
      await callTool(c, "git_start_work", { repo: "proj", branch_intent: "gros-diff" });
      const lines = Array.from({ length: 6000 }, (_, i) => `line ${String(i + 1).padStart(4, "0")}`);
      await callTool(c, "git_write", {
        repo: "proj",
        action: "write",
        path: "big.txt",
        content: lines.join("\n") + "\n",
      });
      await callTool(c, "git_commit", { repo: "proj", message: "big" });
      for (const args of [
        { action: "diff", target: "HEAD~1" },
        { action: "show", target: "HEAD" },
      ]) {
        const d = await callTool(c, "git_query", { repo: "proj", ...args });
        expect([args, d]).toMatchObject([
          args,
          {
            ok: true,
            returncode: 0,
            truncated: true,
            files_changed: 1,
            insertions: 6000,
            deletions: 0,
            stat: " big.txt | 6000 ++++++++++++++++++++\n 1 file changed, 6000 insertions(+)",
            stat_truncated: false,
          },
        ]);
        expect(Number(d["total_chars"])).toBeGreaterThan(60_000);
        expect(Number(d["total_lines"])).toBeGreaterThan(6000);
        const [shown, marker] = String(d["stdout"]).split("...[truncated: ");
        expect(shown?.endsWith("\n")).toBe(true);
        expect(shown?.length).toBe(d["shown_chars"]);
        expect(Number(d["shown_chars"])).toBeLessThanOrEqual(DIFF_PREVIEW);
        expect(marker).toBe(
          `${Number(d["total_chars"]) - Number(d["shown_chars"])} of ${String(d["total_chars"])} characters omitted]`,
        );
        expect(String(d["hint"])).toContain("target2");
        expect(JSON.stringify(d).length).toBeLessThan(10_000);
      }
      writeFileSync(workPath("proj/a.txt"), "b\n");
      const small = await callTool(c, "git_query", { repo: "proj", action: "diff" });
      expect(small).toMatchObject({ ok: true, returncode: 0, truncated: false });
      expect(String(small["stdout"])).toContain("-a\n+b\n");
      expect("stat" in small).toBe(false);
    } finally {
      await close();
    }
  });
});

describe.skipIf(!PYTHON)("git_action(merge) and git_action(pull, branch) refuse a protected branch", () => {
  it("main: ff-only, no-ff, squash and dry_run refused, main untouched; release/* and .git-tool-policy.json followed; agent branch allowed", async () => {
    const { c, close } = await client(fake().callback);
    try {
      await callTool(c, "git_action", { repo: "proj", action: "init" });
      await callTool(c, "git_write", { repo: "proj", action: "write", path: "f.txt", content: "1\n" });
      await callTool(c, "git_commit", { repo: "proj", message: "f" });
      const br = String(
        (await callTool(c, "git_start_work", { repo: "proj", branch_intent: "fusion" }))["branch"],
      );
      await callTool(c, "git_write", { repo: "proj", action: "write", path: "g.txt", content: "g\n" });
      expect(await callTool(c, "git_commit", { repo: "proj", message: "g" })).toMatchObject({ ok: true });
      expect(
        await callTool(c, "git_action", { repo: "proj", action: "switch", branch: "main" }),
      ).toMatchObject({
        ok: true,
      });
      const head = git(workPath("proj"), "rev-parse", "main");
      for (const extra of [{}, { strategy: "no-ff" }, { strategy: "squash" }, { dry_run: true }]) {
        const r = await callTool(c, "git_action", { repo: "proj", action: "merge", branch: br, ...extra });
        expect([extra, r]).toMatchObject([
          extra,
          { ok: false, error: "protected_branch", branch: "main", merge_branch: br },
        ]);
        expect(String(r["fix"])).toContain("git_submit");
        expect(String(r["fix"])).toContain(`\`git merge ${br}\` with execute_shell`);
      }
      for (const extra of [{}, { strategy: "merge" }, { strategy: "rebase" }, { dry_run: true }]) {
        const r = await callTool(c, "git_action", { repo: "proj", action: "pull", branch: br, ...extra });
        expect([extra, r]).toMatchObject([
          extra,
          { ok: false, error: "protected_branch", branch: "main", pull_branch: br },
        ]);
        expect(String(r["fix"])).toContain("git_start_work");
      }
      for (const extra of [{}, { branch: "main" }])
        expect(
          await callTool(c, "git_action", { repo: "proj", action: "pull", dry_run: true, ...extra }),
        ).toMatchObject({ ok: true, dry_run: true });
      expect(git(workPath("proj"), "rev-parse", "main")).toBe(head);
      expect(git(workPath("proj"), "status", "--porcelain")).toBe("");
      git(workPath("proj"), "checkout", "-q", "-b", "release/1", "main");
      expect(await callTool(c, "git_action", { repo: "proj", action: "merge", branch: br })).toMatchObject({
        ok: false,
        error: "protected_branch",
        branch: "release/1",
      });
      git(workPath("proj"), "checkout", "-q", "-b", "integration", "main");
      writeFileSync(
        workPath("proj/.git-tool-policy.json"),
        JSON.stringify({ protected_branches: ["integration"] }),
      );
      expect(await callTool(c, "git_action", { repo: "proj", action: "merge", branch: br })).toMatchObject({
        ok: false,
        error: "protected_branch",
        branch: "integration",
      });
      git(workPath("proj"), "checkout", "-q", br);
      expect(
        await callTool(c, "git_action", { repo: "proj", action: "merge", branch: "main" }),
      ).toMatchObject({
        ok: true,
        returncode: 0,
      });
    } finally {
      await close();
    }
  });
});

describe.skipIf(!PYTHON)("git_abandon saves before discarding", () => {
  it("staged, unstaged, untracked changes and unmerged commit: backup refs, recovery command that restores everything", async () => {
    const { c, close } = await client(fake().callback);
    try {
      await callTool(c, "git_action", { repo: "proj", action: "init" });
      await callTool(c, "git_write", { repo: "proj", action: "write", path: "a.txt", content: "a\n" });
      await callTool(c, "git_commit", { repo: "proj", message: "a" });
      const br = String(
        (await callTool(c, "git_start_work", { repo: "proj", branch_intent: "abandon" }))["branch"],
      );
      await callTool(c, "git_write", { repo: "proj", action: "write", path: "b.txt", content: "b\n" });
      await callTool(c, "git_commit", { repo: "proj", message: "commit b" });
      writeFileSync(workPath("proj/a.txt"), "a2\n");
      await callTool(c, "git_action", { repo: "proj", action: "stage", paths: ["a.txt"] });
      writeFileSync(workPath("proj/b.txt"), "b2\n");
      writeFileSync(workPath("proj/c.txt"), "c\n");
      const r = await callTool(c, "git_abandon", { repo: "proj" });
      const prefix = `refs/elpis/abandoned/${br}-`;
      expect(r).toMatchObject({
        ok: true,
        returned_to: "main",
        deleted_branch: br,
        saved: {
          changes: { files_total: 3, files: ["M  a.txt", " M b.txt", "?? c.txt"] },
          branch: { unmerged_commits: 1 },
        },
      });
      const saved = r["saved"] as { changes: Dict; branch: Dict };
      expect(String(saved.branch["ref"])).toMatch(new RegExp(`^${prefix}\\d{8}T\\d{6}Z$`, "u"));
      expect(saved.changes["ref"]).toBe(`${String(saved.branch["ref"])}-changes`);
      expect(r["recover"]).toBe(
        `git switch -c ${br} ${String(saved.branch["ref"])} && git cherry-pick --no-commit ${String(saved.changes["ref"])}`,
      );
      expect(existsSync(workPath("proj/c.txt"))).toBe(false);
      expect(git(workPath("proj"), "branch", "--list", br)).toBe("");
      for (const cmd of String(r["recover"]).split(" && ")) git(workPath("proj"), ...cmd.split(" ").slice(1));
      expect(git(workPath("proj"), "branch", "--show-current").trim()).toBe(br);
      expect(git(workPath("proj"), "log", "--format=%s").split("\n")).toContain("commit b");
      for (const [f, v] of [
        ["a.txt", "a2\n"],
        ["b.txt", "b2\n"],
        ["c.txt", "c\n"],
      ])
        expect([f, readFileSync(workPath(`proj/${f}`), "utf-8")]).toEqual([f, v]);
    } finally {
      await close();
    }
  });

  it("nothing to save on a clean tree without a commit; keep_branch: branch kept, changes saved anyway", async () => {
    const { c, close } = await client(fake().callback);
    try {
      await callTool(c, "git_action", { repo: "proj", action: "init" });
      await callTool(c, "git_write", { repo: "proj", action: "write", path: "a.txt", content: "a\n" });
      await callTool(c, "git_commit", { repo: "proj", message: "a" });
      await callTool(c, "git_start_work", { repo: "proj", branch_intent: "vide" });
      const empty = await callTool(c, "git_abandon", { repo: "proj" });
      expect(empty).toMatchObject({ ok: true, saved: { changes: null, branch: null }, recover: null });
      expect(String(empty["note"])).toContain("Nothing needed saving");
      const br = String(
        (await callTool(c, "git_start_work", { repo: "proj", branch_intent: "garde" }))["branch"],
      );
      writeFileSync(workPath("proj/x.txt"), "x\n");
      const r = await callTool(c, "git_abandon", { repo: "proj", keep_branch: true });
      expect(r).toMatchObject({ ok: true, kept_branch: br, deleted_branch: null, saved: { branch: null } });
      const chg = String((r["saved"] as { changes: Dict }).changes["ref"]);
      expect(r["recover"]).toBe(`git switch ${br} && git cherry-pick --no-commit ${chg}`);
      expect(existsSync(workPath("proj/x.txt"))).toBe(false);
      for (const cmd of String(r["recover"]).split(" && ")) git(workPath("proj"), ...cmd.split(" ").slice(1));
      expect(readFileSync(workPath("proj/x.txt"), "utf-8")).toBe("x\n");
    } finally {
      await close();
    }
  });
});

describe.skipIf(!PYTHON || !LAN)("network through the authenticating relay", () => {
  it("clone with the connector token of the exact host; submit pushes the agent branch only and asks the core for the PR without a token", async () => {
    upstream = await demarrerAmont(root, true, LAN ?? "");
    const f = fake({ token: true });
    const { c, close } = await client(f.callback);
    try {
      expect(await callTool(c, "git_clone", { url: upstream.url, into_path: "copie" })).toMatchObject({
        ok: true,
      });
      expect(readFileSync(workPath("copie/a.txt"), "utf-8")).toBe("a\n");
      expect(readFileSync(workPath("copie/.git/config"), "utf-8")).not.toContain(JETON);
      const br = String(
        (await callTool(c, "git_start_work", { repo: "copie", branch_intent: "fix-b" }))["branch"],
      );
      await callTool(c, "git_write", { repo: "copie", action: "write", path: "b.txt", content: "b\n" });
      expect(await callTool(c, "git_commit", { repo: "copie", message: "fix: b" })).toMatchObject({
        ok: true,
      });
      const s = await callTool(c, "git_submit", { repo: "copie", title: "Corrige b" });
      expect(s).toMatchObject({
        ok: true,
        branch: br,
        commits_pushed: 1,
        provider: "gitea",
        pr_url: "http://forge/o/r/pulls/1",
        pr_number: 1,
        draft: true,
        already_open: false,
        base: "main",
        message:
          "PR opened: http://forge/o/r/pulls/1 (draft=true). Hand this URL to a human for review/merge.",
      });
      expect(f.prs).toHaveLength(1);
      const [account, request] = f.prs[0] as [Dict, Dict];
      expect(account).toEqual({ user_id: 7, username: "alice" });
      expect(request).toMatchObject({
        remote_url: upstream.url,
        head: br,
        base: "main",
        title: "Corrige b",
        draft: true,
      });
      expect(String(request["body"])).toContain("* fix: b");
      expect(JSON.stringify(f.prs)).not.toContain(JETON);
      expect(git(path.join(upstream.racine, "depot.git"), "branch", "--list")).toContain(br);
      expect(upstream.vus.every(([, , a]) => a === undefined || a === BASIC)).toBe(true);
      expect(upstream.vus.some(([, , a]) => a === BASIC)).toBe(true);
      // The token is read by the network operations alone (clone, push); whether one exists is asked after a failure only.
      expect(f.presenceChecks).toEqual([]);
      expect(f.recorded.every((e) => (e as unknown[])[1] === upstream?.url)).toBe(true);
    } finally {
      await close();
    }
  }, 60_000);

  it("private repo without a git account for the host: clone refused, the model must ask the user to add a git account; credential requested for the signed account", async () => {
    upstream = await demarrerAmont(root, true, LAN ?? "");
    const f = fake({ token: false });
    const { c, close } = await client(f.callback);
    try {
      const r = await callTool(c, "git_clone", { url: upstream.url, into_path: "prive" });
      expect(r).toMatchObject({ ok: false, error: "clone_failed", credentialed: false });
      expect(String(r["fix"])).toContain(
        "Ask the user to add a Git account for this host in Settings › Secrets › Git accounts",
      );
      expect(new Set(f.recorded.map((e) => JSON.stringify(e)))).toEqual(
        new Set([JSON.stringify([{ user_id: 7, username: "alice" }, upstream.url])]),
      );
      expect(f.presenceChecks).toEqual([[{ user_id: 7, username: "alice" }, upstream.url]]);
    } finally {
      await close();
    }
  }, 60_000);

  it("core outcome other than an opened PR: unreachable, refusal, unknown outcome or refused target; branch pushed anyway", async () => {
    upstream = await demarrerAmont(root, false, LAN ?? "");
    const f = fake({ issue: null });
    const { c, close } = await client(f.callback);
    try {
      await callTool(c, "git_clone", { url: upstream.url, into_path: "copie" });
      const br = String(
        (await callTool(c, "git_start_work", { repo: "copie", branch_intent: "fix-c" }))["branch"],
      );
      await callTool(c, "git_write", { repo: "copie", action: "write", path: "c.txt", content: "c\n" });
      await callTool(c, "git_commit", { repo: "copie", message: "fix: c" });
      expect(await callTool(c, "git_submit", { repo: "copie", title: "Corrige c" })).toMatchObject({
        ok: false,
        error: "pr_service_unavailable",
        branch: br,
        commits_pushed: 1,
      });
      for (const [issue, code] of [
        [{ outcome: "rejected", status: 422 }, "pr_request_rejected"],
        [{ outcome: "bizarre" }, "pr_service_error"],
        [{ outcome: "error", message: "unsafe_pr_target", hint: "h" }, "unsafe_pr_target"],
        [{ outcome: "error", message: "unexpected: 'int' object has no attribute 'get'" }, "unexpected"],
      ] as const) {
        f.issue = issue as unknown as PrOutcome;
        const r = await callTool(c, "git_submit", { repo: "copie", title: "Corrige c" });
        expect(r, code).toMatchObject({ ok: false, error: code });
        expect(JSON.stringify(r), code).not.toContain("PR opened");
      }
      expect(existsSync(workPath("copie/c.txt"))).toBe(true);
      expect(git(path.join(upstream.racine, "depot.git"), "branch", "--list")).toContain(br);
    } finally {
      await close();
    }
  }, 60_000);
});
