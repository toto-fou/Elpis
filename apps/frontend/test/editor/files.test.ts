// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/files.test.ts — sandbox files: rename and move (four migrated states, strict prefix), server refusals, snapshot progress stream, downloads in place. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";

import { getTree } from "../../src/features/editor/tree";
import { setupEditorSandboxFs } from "../../src/features/editor/files";
import type { Tab, FilesCallbacks, SearchResult } from "../../src/features/editor/files";
import type { TreeNode } from "../../src/features/editor/sandbox-schemas";
import { changeLanguage } from "../../src/platform/i18n";
import { clientSurFetch } from "../aides";

interface Options {
  tabs?: string[];
  active?: string | null;
  newName?: string | null;
  renameFailed?: boolean;
  chunks?: Array<string | Uint8Array>;
  response?: () => Response;
  callbacks?: FilesCallbacks;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function ndjson(chunks: Array<string | Uint8Array>): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (const m of chunks) c.enqueue(typeof m === "string" ? enc.encode(m) : m);
      c.close();
    },
  });
  return new Response(stream, { status: 200 });
}

function mount(o: Options = {}) {
  const paths = o.tabs ?? [];
  const models: Record<string, unknown> = {};
  const origins: Record<string, string | undefined> = {};
  for (const p of paths) {
    models[p] = { id: p };
    origins[p] = "contenu de " + p;
  }
  const refs = {
    sandboxFiles: ref<TreeNode[]>([]),
    sandboxQuota: ref<unknown>(null),
    isLoadingFiles: ref(false),
    sandboxSearch: ref(""),
    sandboxSearchMode: ref("name"),
    sandboxSearchResults: ref<SearchResult[]>([]),
    isSearchingSandbox: ref(false),
    sandboxFileInput: ref<HTMLInputElement | null>(null),
    sandboxFolderInput: ref<HTMLInputElement | null>(null),
    showImportMenu: ref(false),
    openTabs: ref<Tab[]>(paths.map((p) => ({ path: p, name: p.split("/").pop() ?? p }))),
    activeTabPath: ref<string | null>(o.active !== undefined ? o.active : (paths[0] ?? null)),
    models,
    originalFileContent: origins,
    monacoRef: { instance: null },
    showHiddenFiles: ref(false),
  };
  const requests: string[] = [];
  const body: unknown[] = [];
  const toasts: string[] = [];
  const migrations: [string, string][] = [];
  const api = setupEditorSandboxFs(
    refs,
    {
      showToast: (m) => toasts.push(m),
      openPrompt: () => Promise.resolve(o.newName !== undefined ? o.newName : "neuf"),
      openConfirm: () => Promise.resolve(true),
      http: clientSurFetch((url, init) => {
        requests.push(url);
        if (init?.body) body.push(init.body);
        if (o.response) return o.response();
        if (url.includes("snapshots/create") || url.includes("snapshots/restore"))
          return ndjson(o.chunks ?? []);
        if (o.renameFailed && url.includes("rename")) return json({ detail: "nom déjà utilisé" }, 409);
        return json({ files: [], items: [] });
      }),
    },
    {
      _migrateModel: (before, after) => {
        migrations.push([before, after]);
        if (models[before] !== undefined) {
          models[after] = models[before];
          delete models[before];
        }
      },
      ...o.callbacks,
    },
  );
  return {
    api,
    refs,
    models,
    origins,
    requests,
    body,
    toasts,
    migrations,
    tabs: () => refs.openTabs.value.map((t) => t.path),
    names: () => refs.openTabs.value.map((t) => t.name),
  };
}

describe("renommage : les quatre états migrés", () => {
  it("fichier : modèle, contenu de référence, onglet et onglet actif", async () => {
    const v = mount({
      tabs: ["dossier/a.txt", "c.txt"],
      active: "dossier/a.txt",
      newName: "  b.txt  ",
    });
    await v.api.renameItem("dossier/a.txt");
    expect(v.migrations).toEqual([["dossier/a.txt", "dossier/b.txt"]]);
    expect(v.models["dossier/a.txt"]).toBeUndefined();
    expect(v.origins["dossier/b.txt"]).toBe("contenu de dossier/a.txt");
    expect(v.origins["dossier/a.txt"]).toBeUndefined();
    expect(v.tabs()).toEqual(["dossier/b.txt", "c.txt"]);
    expect(v.names()).toEqual(["b.txt", "c.txt"]);
    expect(v.refs.activeTabPath.value).toBe("dossier/b.txt");
  });

  it("dossier : toute la descendance, rien au-dehors", async () => {
    const v = mount({
      tabs: ["src/a.js", "src/sous/b.js", "autre/c.js"],
      active: "src/sous/b.js",
      newName: "lib",
    });
    await v.api.renameItem("src");
    expect(v.models["lib/a.js"] && v.models["lib/sous/b.js"]).toBeTruthy();
    expect(v.origins["lib/sous/b.js"]).toBe("contenu de src/sous/b.js");
    expect(v.tabs().sort()).toEqual(["autre/c.js", "lib/a.js", "lib/sous/b.js"]);
    expect(v.refs.activeTabPath.value).toBe("lib/sous/b.js");
    expect(v.origins["autre/c.js"]).toBe("contenu de autre/c.js");
  });

  it("préfixe strict : « src » ne migre ni « src2 », ni « srcbackup », ni « src.old »", async () => {
    const v = mount({
      tabs: ["src/a.js", "src2/b.js", "srcbackup/c.js", "src.old"],
      active: "src2/b.js",
      newName: "lib",
    });
    await v.api.renameItem("src");
    expect(v.tabs().sort()).toEqual(["lib/a.js", "src.old", "src2/b.js", "srcbackup/c.js"]);
    expect(v.migrations).toEqual([["src/a.js", "lib/a.js"]]);
    expect(v.refs.activeTabPath.value).toBe("src2/b.js");
  });

  it("nom avec séparateur, identique ou vide : aucune requête", async () => {
    for (const name of ["sous/b.txt", "sous\\b.txt", "a.txt", "", "   ", null]) {
      const v = mount({ tabs: ["a.txt"], newName: name });
      await v.api.renameItem("a.txt");
      expect(v.requests, JSON.stringify(name)).toEqual([]);
      expect(v.tabs()).toEqual(["a.txt"]);
    }
  });

  it("refus serveur : rien ne migre et le détail remonte", async () => {
    const v = mount({ tabs: ["a.txt"], active: "a.txt", newName: "b.txt", renameFailed: true });
    await v.api.renameItem("a.txt");
    expect(v.tabs()).toEqual(["a.txt"]);
    expect(v.migrations).toEqual([]);
    expect(v.toasts).toContain("nom déjà utilisé");
  });

  it("visualiseur : fermeture puis réouverture au nouveau chemin", async () => {
    const calls: string[] = [];
    const v = mount({
      tabs: ["img.png"],
      newName: "photo.png",
      callbacks: {
        isSpecialPath: () => true,
        closeTab: (p, _e, force) => {
          calls.push(`fermer ${p} ${String(force)}`);
        },
        openFile: (p) => {
          calls.push(`ouvrir ${p}`);
          return Promise.resolve();
        },
      },
    });
    await v.api.renameItem("img.png");
    expect(calls).toEqual(["fermer img.png true", "ouvrir photo.png"]);
    expect(v.migrations).toEqual([]);
  });
});

describe("déplacement", () => {
  it("fichier et dossier, vers un dossier ou la racine", async () => {
    const v = mount({
      tabs: ["a.txt", "src/x.js", "src/sous/y.js", "src2/z.js"],
      active: "src/sous/y.js",
    });
    await v.api.moveItem("a.txt", "archives");
    await v.api.moveItem("src", "archives");
    expect(v.tabs()).toEqual(["archives/a.txt", "archives/src/x.js", "archives/src/sous/y.js", "src2/z.js"]);
    expect(v.origins["archives/a.txt"]).toBe("contenu de a.txt");
    expect(v.refs.activeTabPath.value).toBe("archives/src/sous/y.js");
    await v.api.moveItem("archives/a.txt", "");
    expect(v.tabs()[0]).toBe("a.txt");
  });

  it("même endroit, chemin vide ou doublon rapproché : aucune requête de plus", async () => {
    const v = mount({ tabs: ["dossier/a.txt"] });
    await v.api.moveItem("dossier/a.txt", "dossier");
    await v.api.moveItem("", "ailleurs");
    expect(v.requests).toEqual([]);
    await v.api.moveItem("dossier/a.txt", "x");
    const n = v.requests.length;
    await v.api.moveItem("dossier/a.txt", "x");
    expect(v.requests.length).toBe(n);
  });

  it("refus serveur : rien ne migre et la cause est dite", async () => {
    const v = mount({ tabs: ["a.txt"], active: "a.txt", renameFailed: true });
    await v.api.moveItem("a.txt", "archives");
    expect(v.tabs()).toEqual(["a.txt"]);
    expect(v.toasts).toContain("nom déjà utilisé");
  });
});

describe("copy", () => {
  afterEach(() => changeLanguage("fr"));

  it("is named in the language of the interface, before the extension", async () => {
    const { api, body } = mount();
    await api.duplicateItem("docs/plan.md");
    await changeLanguage("en");
    await api.duplicateItem("docs/plan.md");
    const names = body.map((b) => (JSON.parse(String(b)) as { dst?: string }).dst).filter(Boolean);
    expect(names).toEqual(["docs/plan copie.md", "docs/plan copy.md"]);
  });
});

describe("arbre et recherche", () => {
  it("chargements concurrents fusionnés ; une réponse hors forme garde l'arbre", async () => {
    let n = 0;
    const v = mount({
      response: () => {
        n++;
        return n === 1
          ? json({
              root: "work",
              folders: [
                { path: "", mtime_ns: "1", truncated: true, items: [{ name: "a", path: "a", type: "file" }] },
              ],
              gone: [],
            })
          : json({ folders: "pas un tableau" });
      },
    });
    const p1 = v.api.loadSandboxFiles();
    const p2 = v.api.loadSandboxFiles();
    expect(p2).toBe(p1);
    await p1;
    expect(v.refs.sandboxFiles.value.map((x) => x.path)).toEqual(["a"]);
    expect(v.api.treeTruncated.value).toEqual({ max: 20_000 });
    expect(n).toBe(2);
  });
});

describe("tree read by folder", () => {
  const folder = (path: string, items: [string, string][], mtime = "1") => ({
    path,
    mtime_ns: mtime,
    truncated: false,
    items: items.map(([name, type]) => ({ name, path: path ? `${path}/${name}` : name, type })),
  });

  it("the root first, an opened folder on demand, then only what changed; a gone folder is closed", async () => {
    const replies = [
      {
        folders: [
          folder("", [
            ["src", "folder"],
            ["old", "folder"],
            ["a.txt", "file"],
          ]),
        ],
        gone: [],
      },
      { folders: [folder("src", [["main.ts", "file"]])], gone: ["old"] },
      {
        folders: [
          folder(
            "",
            [
              ["src", "folder"],
              ["a.txt", "file"],
            ],
            "2",
          ),
        ],
        gone: [],
      },
    ];
    let n = 0;
    const a = getTree();
    a.setUser("tree-by-folder");
    a.collapseAll();
    const v = mount({ response: () => json({ root: "work", ...replies[n++] }) });
    const body = (i: number) => JSON.parse(String(v.body[i]));
    await v.api.loadSandboxFiles();
    expect(body(0)).toMatchObject({ paths: [""], known: {}, budget: 10_000 });
    expect(v.api.treeComplete.value).toBe(false);
    expect(v.refs.sandboxFiles.value.find((x) => x.path === "src")?.children).toBeUndefined();
    a.setOpen("src", true);
    a.setOpen("old", true);
    await vi.waitFor(() => expect(v.body).toHaveLength(2));
    await vi.waitFor(() => expect(a.isOpen("old")).toBe(false));
    expect(body(1)).toMatchObject({ paths: ["src", "old"], known: { "": "1" } });
    expect(v.refs.sandboxFiles.value.find((x) => x.path === "src")?.children?.map((x) => x.path)).toEqual([
      "src/main.ts",
    ]);
    await v.api.loadSandboxFiles();
    expect(body(2)).toMatchObject({ paths: [], known: { "": "1", src: "1" } });
    expect(v.refs.sandboxFiles.value.map((x) => x.path)).toEqual(["src", "a.txt"]);
    expect(v.api.treeComplete.value).toBe(true);
  });
});

describe("instantanés : flux de progression", () => {
  async function stream(chunks: Array<string | Uint8Array>) {
    const v = mount({ chunks });
    await v.api.createSnapshot();
    return { p: v.api.snapshotProgress.value, v };
  }

  it("ligne coupée entre deux morceaux, y compris au milieu d'un caractère accentué", async () => {
    const { p } = await stream([
      '{"event":"start","total_files":10,"total_bytes":1000,"phase":"snapshot"}\n{"event":"progr',
      'ess","pct":50,"files_done":5,"phase":"snapshot"}\n',
    ]);
    expect([p.pct, p.files_done, p.total_files]).toEqual([50, 5, 10]);
    const octets = new TextEncoder().encode(
      '{"event":"progress","pct":7,"current_file":"café.txt","phase":"snapshot"}\n',
    );
    const cut = octets.indexOf(0xc3);
    const r = await stream([octets.slice(0, cut + 1), octets.slice(cut + 1)]);
    expect([r.p.pct, r.p.current_file]).toEqual([7, "café.txt"]);
  });

  it("résidu sans saut final, ligne corrompue, lignes vides, octet par octet", async () => {
    expect(
      (
        await stream([
          '{"event":"start","total_files":3,"phase":"snapshot","total_bytes":0}\n',
          '{"event":"progress","pct":99,"phase":"snapshot"}',
        ])
      ).p.pct,
    ).toBe(99);
    const c = await stream([
      '{"event":"start","total_files":3,"phase":"snapshot","total_bytes":0}\n',
      "pas du json\n",
      '{"event":"progress","pct":42,"phase":"snapshot"}\n',
    ]);
    expect([c.p.pct, c.p.total_files]).toEqual([42, 3]);
    expect(
      (
        await stream([
          '{"event":"start","phase":"snapshot","total_files":0,"total_bytes":0}\n\n\n   \n{"event":"progress","pct":11,"phase":"snapshot"}\n',
        ])
      ).p.pct,
    ).toBe(11);
    expect((await stream([])).p.pct).toBe(0);
    const text =
      '{"event":"start","total_files":4,"phase":"snapshot","total_bytes":0}\n{"event":"progress","pct":73,"files_done":3,"phase":"snapshot"}\n';
    const o = await stream(Array.from(new TextEncoder().encode(text), (x) => Uint8Array.of(x)));
    expect([o.p.pct, o.p.files_done, o.p.total_files]).toEqual([73, 3, 4]);
  });

  it("start remet tout à zéro ; phase seule ; current_file effacé, phase gardée ; compteurs absents gardés", async () => {
    const s = await stream([
      '{"event":"progress","pct":90,"files_done":9,"phase":"snapshot"}\n',
      '{"event":"start","total_files":5,"total_bytes":500,"phase":"snapshot"}\n',
    ]);
    expect(s.p).toEqual({
      pct: 0,
      files_done: 0,
      total_files: 5,
      bytes_done: 0,
      total_bytes: 500,
      current_file: "",
      phase: "snapshot",
    });
    const ph = await stream([
      '{"event":"progress","pct":40,"files_done":2,"current_file":"x.txt","phase":"snapshot"}\n',
      '{"event":"phase","phase":"extract"}\n',
    ]);
    expect([ph.p.phase, ph.p.pct, ph.p.current_file]).toEqual(["extract", 40, "x.txt"]);
    const a = await stream([
      '{"event":"progress","pct":10,"current_file":"a.txt","phase":"snapshot","files_done":3,"bytes_done":300}\n',
      '{"event":"progress","pct":20,"phase":"snapshot"}\n',
    ]);
    expect([a.p.current_file, a.p.phase, a.p.pct, a.p.files_done, a.p.bytes_done]).toEqual([
      "",
      "snapshot",
      20,
      3,
      300,
    ]);
    const z = await stream([
      '{"event":"progress","pct":50,"files_done":7,"phase":"snapshot"}\n',
      '{"event":"progress","pct":0,"files_done":0,"phase":"snapshot"}\n',
    ]);
    expect([z.p.pct, z.p.files_done]).toEqual([0, 0]);
    expect(
      (
        await stream([
          '{"event":"progress","pct":33,"phase":"snapshot"}\n',
          '{"event":"progress","pct":"beaucoup","phase":"snapshot"}\n',
        ])
      ).p.pct,
    ).toBe(33);
    expect(
      (await stream(['{"event":"progress","pct":55,"phase":"snapshot"}\n', '{"event":"neuf","x":1}\n'])).p
        .pct,
    ).toBe(55);
  });

  it("occupation retombée à « idle », erreur remontée, seconde création refusée", async () => {
    const ok = await stream(['{"event":"done","phase":"snapshot"}\n']);
    expect(ok.v.api.snapshotBusy.value).toBe("idle");
    expect(ok.v.toasts).toContain("Snapshot créée");
    const ko = await stream(['{"event":"error","message":"disque plein"}\n']);
    expect(ko.v.api.snapshotBusy.value).toBe("idle");
    expect(ko.v.toasts).toContain("disque plein");
    const v = mount({ chunks: ['{"event":"done","phase":"snapshot"}\n'] });
    v.api.snapshotBusy.value = "create";
    await v.api.createSnapshot();
    expect(v.requests).toEqual([]);
  });
});

describe("downloads in place", () => {
  const tree: TreeNode[] = [
    {
      name: "src",
      path: "src",
      type: "folder",
      children: [{ name: "a é.ts", path: "src/a é.ts", type: "file" }],
    },
  ];

  function links(): { href: string; download: string }[] {
    const seen: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      seen.push({ href: this.getAttribute("href") ?? "", download: this.download });
    });
    return seen;
  }

  afterEach(() => vi.restoreAllMocks());

  it("a file leaves by a direct link; a folder is zipped by the server, then saved by the browser", async () => {
    const seen = links();
    const v = mount({ response: () => json({ id: "j1", name: "src.zip", files: 1, bytes: 3 }) });
    v.refs.sandboxFiles.value = tree;
    await v.api.downloadFile("src/a é.ts");
    expect(seen).toEqual([{ href: "/api/sandbox/download?path=src%2Fa%20%C3%A9.ts", download: "a é.ts" }]);
    expect(v.requests).toEqual([]);
    await v.api.downloadFile("src");
    expect(v.requests).toEqual(["/api/sandbox/download/job"]);
    expect(seen[1]).toEqual({ href: "/api/sandbox/download/job/j1", download: "src.zip" });
    expect(v.toasts).toEqual(["Préparation du téléchargement…"]);
  });

  it("a refusal shows the server's reason and starts nothing", async () => {
    const seen = links();
    const reason = "Plus de 500 000 fichiers : téléchargez le dossier par parties.";
    const v = mount({ response: () => json({ detail: reason }, 413) });
    v.refs.sandboxFiles.value = tree;
    await v.api.downloadFile("src");
    expect(seen).toEqual([]);
    expect(v.toasts).toEqual(["Préparation du téléchargement…", reason]);
  });
});
