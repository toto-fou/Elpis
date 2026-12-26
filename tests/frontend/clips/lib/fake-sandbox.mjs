// SPDX-License-Identifier: MIT
/** tests/frontend/clips/lib/fake-sandbox.mjs — sandbox of the editor and terminal clips, simulated at the network level (the throwaway instance has no container): files, Git, snapshots, preview, completion and shell, then the gestures of the editor */
import crypto from "node:crypto";
import * as shapes from "../../aides-bac.mjs";
import { attendreMontage } from "../../lib/core-reel.mjs";
import { PROJECTS } from "./demo-project.mjs";
import { quoted } from "./recording.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");
const now = () => Math.floor(Date.now() / 1000);
const MIME = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
};

/** Editor 960 px wide in the 1280 px page (sidebar folded): the top frame shows it to the pixel. */
const WIDE_RATIO = (960 / 1224) * 100;
export const TOP = [320, 0, 960, 600];

// Lines added and removed between two texts (multisets of lines), for the counters of the Git view.
function lineChanges(before, after) {
  const left = new Map();
  for (const line of before.split("\n")) left.set(line, (left.get(line) || 0) + 1);
  let add = 0;
  for (const line of after.split("\n")) {
    if (left.get(line)) left.set(line, left.get(line) - 1);
    else add += 1;
  }
  return { add, del: [...left.values()].reduce((s, n) => s + n, 0) };
}

const byName = (a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1);

// Folders of the sandbox from its file paths: their direct items, folders first.
function foldersOf(paths) {
  const folders = new Map([["", new Map()]]);
  for (const p of paths) {
    const parts = p.split("/");
    parts.forEach((name, i) => {
      const path = parts.slice(0, i + 1).join("/");
      const file = i === parts.length - 1;
      if (!file && !folders.has(path)) folders.set(path, new Map());
      folders.get(parts.slice(0, i).join("/")).set(name, { name, path, type: file ? "file" : "folder" });
    });
  }
  return new Map([...folders].map(([path, items]) => [path, [...items.values()].sort(byName)]));
}

// Answer to the editor's tree: every folder (the project is small), except the known ones whose items did not change.
function treeFolders(paths, { paths: asked = [], known = {} }) {
  const folders = [...foldersOf(paths)].map(([path, items]) => ({
    path,
    mtime_ns: String(BigInt("0x" + sha(JSON.stringify(items)).slice(0, 15))),
    truncated: false,
    items,
  }));
  const present = new Set(folders.map((f) => f.path));
  return {
    root: "work",
    folders: folders.filter((f) => known[f.path] !== f.mtime_ns),
    gone: [...asked, ...Object.keys(known)].filter((p) => !present.has(p)),
  };
}

// Whole tree of the sandbox, for the views that read it at once.
function treeOf(paths) {
  const folders = foldersOf(paths);
  const nest = (path) =>
    folders.get(path).map((n) => (n.type === "folder" ? { ...n, children: nest(n.path) } : n));
  return nest("");
}

/** Simulated sandbox and editor gestures in the language of the scene. */
export function editorStage({ t, l, openStage }) {
  const project = l(PROJECTS);
  const { repo } = project;
  const remote = (name) => `https://${project.host}/${project.owner}/${name}.git`;
  const FORGE_REPOS = [
    [repo, project.description, true],
    [...project.otherRepos[0], true],
    [...project.otherRepos[1], false],
  ].map(([name, description, isPrivate]) => ({
    full_name: `${project.owner}/${name}`,
    clone_url: remote(name),
    private: isPrivate,
    description,
  }));
  /** Working version: the discount added before the VAT function, and the new export module. */
  const DISCOUNTED = project.files[project.main].replace(
    project.explained,
    project.discount + project.explained,
  );
  const added = (text) =>
    text
      .trimEnd()
      .split("\n")
      .map((line) => "+" + line)
      .join("\n");
  const STAGED_DIFF = `diff --git a/${project.main} b/${project.main}\n--- a/${project.main}\n+++ b/${project.main}\n@@ -12,6 +12,12 @@\n${added(project.discount)}\ndiff --git a/src/export.py b/src/export.py\nnew file mode 100644\n--- /dev/null\n+++ b/src/export.py\n${added(project.exportModule)}\n`;
  const PROMPT = `\x1b[1;32melpis@sandbox\x1b[0m:\x1b[1;34m~/${repo}\x1b[0m$ `;
  const OUTPUTS = {
    pytest: [
      "\x1b[1m============================= test session starts ==============================\x1b[0m",
      "platform linux -- Python 3.12.3, pytest-8.3.2, pluggy-1.5.0",
      `rootdir: /work/${repo}`,
      "configfile: pyproject.toml",
      "testpaths: tests",
      "\x1b[1mcollected 3 items\x1b[0m",
      "",
      `${project.test} \x1b[32m...                                                 [100%]\x1b[0m`,
      "",
      "\x1b[32m============================== \x1b[1m3 passed\x1b[0m\x1b[32m in 0.08s ===============================\x1b[0m",
      "",
    ].join("\r\n"),
  };

  // State of the sandbox, renewed before each clip: `work` leaves changes to commit, `cloned: false` an empty sandbox.
  const state = {
    files: {},
    head: {},
    staged: new Set(),
    repos: [],
    snapshots: [],
    clock: 0,
    sessions: [],
    infill: "",
  };
  const inside = (rel) => `${repo}/${rel}`;
  const headFiles = () => Object.fromEntries(Object.entries(project.files).map(([p, c]) => [inside(p), c]));
  function reset({ work = false, cloned = true, snapshots = [] } = {}) {
    Object.assign(state, {
      head: cloned ? { ...project.files } : {},
      files: cloned ? headFiles() : { ...project.emptySandbox },
      staged: new Set(),
      repos: cloned ? [{ path: repo, name: repo, branch: "main" }] : [],
      snapshots: snapshots.map((s) => ({
        duration_sec: 0.4,
        file_count: 7,
        src_bytes: 5200,
        archive_bytes: 2300,
        ...s,
      })),
      clock: 1_700_000_000,
      sessions: [],
      infill: "",
    });
    if (work)
      Object.assign(state.files, {
        [inside(project.main)]: DISCOUNTED,
        [inside("src/export.py")]: project.exportModule,
      });
  }
  reset();

  // Git status of the repository: files of the sandbox against the last commit.
  function gitStatus() {
    const out = { staged: [], modified: [], untracked: [] };
    for (const [path, content] of Object.entries(state.files)) {
      if (!path.startsWith(repo + "/")) continue;
      const rel = path.slice(repo.length + 1);
      const before = state.head[rel];
      if (before === content) continue;
      const entry = {
        path: rel,
        status: before === undefined ? "A" : "M",
        ...lineChanges(before ?? "", content),
      };
      if (state.staged.has(rel)) out.staged.push(entry);
      else if (before === undefined) out.untracked.push({ path: rel });
      else out.modified.push(entry);
    }
    return {
      is_repo: true,
      repo,
      branch: "main",
      ahead: 0,
      behind: 0,
      remote_url: remote(repo),
      ...out,
      conflicted: [],
      operation: null,
      truncated: false,
    };
  }

  // NDJSON stream of a snapshot or a restore, delivered at once.
  function stream(route, phase, end) {
    const n = Object.keys(state.files).length;
    const events = [
      { event: "preparing", phase },
      { event: "start", phase, total_files: n, total_bytes: 5200 },
      {
        event: "progress",
        phase: phase === "snapshot" ? "snapshot" : "extract",
        files_done: n,
        total_files: n,
        bytes_done: 5200,
        total_bytes: 5200,
        pct: 100,
        current_file: inside("web/style.css"),
      },
      { event: "done", phase, ...end },
    ];
    return route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: events.map((e) => JSON.stringify(e)).join("\n") + "\n",
    });
  }

  // One request of the editor to `/api/sandbox/`.
  async function answer(route) {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.slice("/api/sandbox/".length);
    const json = (body, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const body = () => JSON.parse(req.postData() || "{}");
    const listed = () => {
      const paths = body().paths || [];
      return (rel) => !paths.length || paths.includes(rel);
    };
    if (p === "tree")
      return json(
        req.method() === "POST"
          ? treeFolders(Object.keys(state.files), body())
          : shapes.arbre(treeOf(Object.keys(state.files))),
      );
    if (p === "download") {
      const content = state.files[url.searchParams.get("path") || ""];
      if (content === undefined) return json({ detail: "File not found" }, 404);
      return route.fulfill({
        status: 200,
        contentType: "text/plain; charset=utf-8",
        headers: { "X-Mtime": String(state.clock), "X-Sha256": sha(content) },
        body: content,
      });
    }
    if (p === "save") {
      const { path, content } = body();
      state.files[path] = content;
      state.clock += 5;
      return json(
        shapes.sauvegarde({ size: Buffer.byteLength(content), mtime: state.clock, sha256: sha(content) }),
      );
    }
    if (p === "quota")
      return json(
        shapes.quota({
          used_mb: 312,
          quota_mb: 5120,
          pct: 6,
          used_bytes: 327_155_712,
          quota_bytes: 5_368_709_120,
          remaining_bytes: 5_041_553_408,
        }),
      );
    if (p === "me") return json(req.method() === "POST" ? shapes.choix() : shapes.moi());
    if (p === "check-mtimes") return json(shapes.etats());
    if (p === "lint") return json({ diagnostics: [] });
    if (p === "preview-token") return json({ token: "preview", expires: 9_999_999_999 });
    if (p.startsWith("pv/")) {
      const path = decodeURIComponent(p.split("/").slice(2).join("/"));
      if (!(path in state.files))
        return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
      return route.fulfill({
        status: 200,
        contentType: MIME[path.split(".").pop()] || "text/plain; charset=utf-8",
        body: state.files[path],
      });
    }
    if (p === "snapshots") return json({ items: state.snapshots, max: 10, last_restore_incomplete: null });
    if (p === "snapshots/create") {
      const snapshot = {
        id: `s${state.snapshots.length + 1}`,
        name: body().name || "Snapshot",
        ts: now(),
        duration_sec: 0.4,
        file_count: Object.keys(state.files).length,
        src_bytes: 5200,
        archive_bytes: 2300,
      };
      state.snapshots = [snapshot, ...state.snapshots];
      return stream(route, "snapshot", { snapshot });
    }
    if (/^snapshots\/[^/]+\/restore$/.test(p)) {
      state.files = headFiles();
      state.staged = new Set();
      return stream(route, "restore", {
        files_restored: Object.keys(state.files).length,
        bytes_restored: 5200,
        conflicts: 0,
      });
    }
    if (p === "git/repos") return json({ repos: state.repos });
    if (p === "git/status") return json(state.repos.length ? gitStatus() : { is_repo: false });
    if (p === "git/branches")
      return json({ current: "main", local: ["main", "agent/export-csv"], remote: ["origin/main"] });
    if (p === "git/tree") return json({ items: treeOf(Object.keys(state.head)), truncated: false });
    if (p === "git/log") return json({ commits: [] });
    if (p === "git/show-file") {
      const content = state.head[url.searchParams.get("path") || ""];
      return content === undefined ? json({ detail: "Not in the last commit" }, 404) : json({ content });
    }
    if (p === "git/stage") {
      const wanted = listed();
      const s = gitStatus();
      for (const f of [...s.modified, ...s.untracked]) if (wanted(f.path)) state.staged.add(f.path);
      return json({ ok: true, message: "" });
    }
    if (p === "git/unstage") {
      const wanted = listed();
      for (const rel of [...state.staged]) if (wanted(rel)) state.staged.delete(rel);
      return json({ ok: true, message: "" });
    }
    if (p === "git/commit") {
      for (const rel of state.staged) state.head[rel] = state.files[inside(rel)];
      state.staged = new Set();
      return json({ ok: true, message: "[main 4f2a91c] " + body().message });
    }
    if (p === "git/diff") return json({ diff: state.staged.size ? STAGED_DIFF : "", truncated: false });
    if (p === "git/clone") {
      state.head = { ...project.files };
      Object.assign(state.files, headFiles());
      state.repos = [{ path: repo, name: repo, branch: "main" }];
      return json({ ok: true, repo, message: `Cloned into ${repo}/`, credentials_saved: false });
    }
    return json({});
  }

  // Terminal sessions of the account: list, creation, renaming, closing.
  async function answerTerminal(route) {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (p === "/api/terminal/sessions" && req.method() === "GET")
      return json({ sessions: state.sessions, max: 4 });
    if (p === "/api/terminal/sessions") {
      const n = state.sessions.length + 1;
      const session = {
        id: `t${n}`,
        uid: 2,
        tid: null,
        name: `Terminal ${n}`,
        created_at: Date.now() / 1000,
        last_connected_at: Date.now() / 1000,
      };
      state.sessions.push(session);
      return json({ ok: true, session, max: 4 });
    }
    if (req.method() === "DELETE") state.sessions = state.sessions.filter((s) => s.id !== p.split("/").pop());
    return json({ ok: true });
  }

  // Shell of a session: prompt, echo of the keys, output of the commands it knows.
  function shell(ws) {
    let typed = "";
    const write = (text) => ws.send(Buffer.from(text, "utf8"));
    ws.send(JSON.stringify({ type: "hello", fresh_shell: true }));
    write(PROMPT);
    ws.onMessage((message) => {
      if (typeof message === "string") return;
      for (const c of message.toString("utf8")) {
        if (c === "\r") {
          write("\r\n" + (OUTPUTS[typed.trim()] ?? "") + PROMPT);
          typed = "";
        } else if (c >= " ") {
          typed += c;
          write(c);
        }
      }
    });
  }

  /** Stage whose sandbox routes are answered here. */
  async function open() {
    const stage = await openStage();
    const { page } = stage;
    page.setDefaultTimeout(15000);
    await page.route("**/api/sandbox/**", answer);
    // Completion of the engine: the answer the clip prepared, after the time of a short generation.
    await page.route("**/api/llm/infill", async (route) => {
      await wait(700);
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, content: state.infill }),
      });
    });
    await page.route("**/api/git/connectors/*/repos", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, host: project.host, repos: FORGE_REPOS }),
      }),
    );
    await page.route("**/api/terminal/**", answerTerminal);
    await page.routeWebSocket(/\/ws\/terminal\//, shell);
    return stage;
  }

  const SANDBOX = `button[title=${quoted(t("chat:page.sidebar.sandbox"))}]:visible`;
  const SANDBOX_OPEN = `button[title=${quoted(t("chat:page.sidebar.sandbox_open"))}]:visible`;
  const TOGGLE_EXPLORER = `button[aria-label=${quoted(t("editor:toolbar.toggle_explorer"))}]`;
  const EXPLORER = ".elpis-ed-explorateur";
  const item = (page, label) => page.locator(`[role="treeitem"][aria-label=${quoted(label)}]`).first();
  const folderRow = (page, name) => item(page, t("editor:tree.folder_label", { name }));
  const fileRow = (page, name) => item(page, t("editor:tree.file_label", { name }));
  const codeLine = (page, text) => page.locator("#monaco-editor .view-line", { hasText: text }).first();
  const moreMenu = (page) =>
    page.locator(
      `[data-editor-root] .elpis-ed-barre button[aria-label=${quoted(t("editor:actions_menu.label"))}]`,
    );
  const menuEntry = (page, label) =>
    page.locator(`[data-editor-root] .ed2-menu__item:has(.ed2-menu__libelle:text-is(${quoted(label)}))`);

  // Pointer out of the frame and interface at rest before the recording.
  async function rest(page) {
    await page.mouse.move(1276, 796);
    await wait(500);
  }

  // Waits for Monaco to show `text` in the main editor.
  async function codeShown(page, text) {
    await page.waitForFunction(
      (s) =>
        (document.querySelector("#monaco-editor .view-lines")?.textContent || "")
          .replace(/\u00a0/g, " ")
          .includes(s),
      text,
      { timeout: 15000 },
    );
  }

  // Sandbox and browser as new (account settings, local memory of the editor), then the page again; the memory is emptied from a neutral page of the same origin, since the page writes it when it leaves.
  async function fresh(stage, { settings = {}, ...sandbox } = {}) {
    const { page, api, core } = stage;
    reset(sandbox);
    await api.req("PUT", "/api/settings", { editor_ratio: 50, enable_preview: false, ...settings });
    await page.goto(core.urlMain + "/api/public-config");
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await page.goto(core.urlMain + stage.path);
    await attendreMontage(page);
  }

  // Unfolds in the tree the folders of a path.
  async function unfold(page, path) {
    for (const name of path.split("/")) {
      const row = folderRow(page, name);
      await row.waitFor({ timeout: 15000 });
      if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    }
  }

  // Opens a file of the project in a tab, and waits for a text it shows.
  async function openFile(page, [rel, text]) {
    const path = inside(rel);
    await unfold(page, path.slice(0, path.lastIndexOf("/")));
    await fileRow(page, path.split("/").pop()).click();
    await page.locator(`[role="tab"][data-path="${path}"][aria-selected="true"]`).waitFor({ timeout: 15000 });
    await codeShown(page, text);
  }

  /** Opens the editor wide (960 px, sidebar folded) on a renewed sandbox, these files in tabs. */
  async function openEditor(stage, { files = [], settings = {}, ...sandbox } = {}) {
    const { page } = stage;
    await fresh(stage, { ...sandbox, settings: { editor_ratio: WIDE_RATIO, ...settings } });
    await page.locator(SANDBOX).first().click();
    await page
      .locator(`button[title=${quoted(t("chat:page.sidebar.collapse_panel"))}]:visible`)
      .first()
      .click();
    await page.waitForFunction(
      () => {
        const r = document.querySelector("[data-editor-root]")?.getBoundingClientRect();
        return !!r && Math.round(r.x) === 320 && Math.round(r.width) === 960;
      },
      null,
      { timeout: 15000 },
    );
    await page.locator(EXPLORER).first().waitFor({ timeout: 15000 });
    for (const file of files) await openFile(page, file);
    await rest(page);
  }

  // Folds the explorer: the code, the preview or the terminal take the whole width of the editor.
  async function foldExplorer(page) {
    await page.locator(TOGGLE_EXPLORER).click();
    await page.locator(EXPLORER).first().waitFor({ state: "hidden" });
    await rest(page);
  }

  return {
    project,
    state,
    inside,
    open,
    SANDBOX,
    SANDBOX_OPEN,
    EXPLORER,
    folderRow,
    fileRow,
    codeLine,
    moreMenu,
    menuEntry,
    rest,
    codeShown,
    fresh,
    unfold,
    openEditor,
    foldExplorer,
    mainFile: [project.main, project.mainText],
  };
}
