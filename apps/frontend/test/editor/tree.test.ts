// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/tree.test.ts — arbre de fichiers : état partagé (dépli mémorisé par compte, sélection, cibles, pastilles Git), chemins glissés et composant TreeItem (clic, sélection, clavier, glisser-déposer). */
import { createApp, h, nextTick, shallowRef } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import TreeItem from "../../src/components/editor/TreeItem.vue";
import {
  ancestors,
  getTree,
  draggedPaths,
  createTree,
  DRAG_MIME,
  shareTree,
  TREE_PAGE,
} from "../../src/features/editor/tree";
import { fileMeta } from "../../src/features/editor/file-meta";

// Compteur des calculs de métadonnées : une ligne re-rendue pour un nouvel objet le refait.
const callsMeta = vi.hoisted(() => ({ n: 0 }));
vi.mock("../../src/features/editor/file-meta", async (original) => {
  const m = await original<{ fileMeta: typeof realFileMeta }>();
  return {
    ...m,
    fileMeta: (name: string) => {
      callsMeta.n++;
      return m.fileMeta(name);
    },
  };
});
import type { TreeNode } from "../../src/features/editor/sandbox-schemas";
import type { fileMeta as realFileMeta } from "../../src/features/editor/file-meta";

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

describe("état de l'arbre", () => {
  it("dossiers dépliés mémorisés par compte, sélection remise à zéro au changement de compte", () => {
    vi.useFakeTimers();
    const st = memoryStorage();
    const a = createTree(() => st);
    a.setUser(1);
    a.setOpen("src", true);
    a.select("src/a.py", "single");
    vi.advanceTimersByTime(300);
    expect(JSON.parse(st.getItem("elpis.tree.open.1") ?? "[]")).toEqual(["src"]);
    a.setUser(2);
    expect(a.isOpen("src")).toBe(false);
    expect(a.state.selected.size).toBe(0);
    a.setUser(1);
    expect(a.isOpen("src")).toBe(true);
    vi.useRealTimers();
  });

  it("sélection simple, bascule, plage ; cibles sans descendants d'un dossier sélectionné", () => {
    const a = createTree(() => null);
    a.select("a", "single");
    a.select("c", "range", ["a", "b", "c", "d"]);
    expect([...a.state.selected]).toEqual(["a", "b", "c"]);
    a.select("src", "single");
    a.select("src/x.py", "toggle");
    a.select("lib/y.py", "toggle");
    expect(a.targetsFor("src/x.py").sort()).toEqual(["lib/y.py", "src"]);
    expect(a.targetsFor("ailleurs")).toEqual(["ailleurs"]);
    a.clearSelection();
    expect(a.targetsFor("src")).toEqual(["src"]);
  });

  it("pastilles Git propagées aux dossiers ancêtres ; « Localiser » déplie les ancêtres", () => {
    const a = createTree(() => null);
    a.setGit({ "a/b/c.py": "M" });
    expect([...a.state.gitDirs].sort()).toEqual(["a", "a/b"]);
    a.reveal("x/y/z.py");
    expect(a.isOpen("x") && a.isOpen("x/y") && !a.isOpen("x/y/z.py")).toBe(true);
    expect(a.state.revealPath).toBe("x/y/z.py");
    expect(ancestors("x/y/z.py")).toEqual(["x", "x/y"]);
  });

  it("chemins glissés : liste interne, sinon texte brut", () => {
    const dt = new DataTransfer();
    dt.setData(DRAG_MIME, JSON.stringify(["a", 3, "b"]));
    expect(draggedPaths(dt)).toEqual(["a", "b"]);
    const dt2 = new DataTransfer();
    dt2.setData("text/plain", "seul.py");
    expect(draggedPaths(dt2)).toEqual(["seul.py"]);
    expect(draggedPaths(null)).toEqual([]);
  });

  it("métadonnées de fichier par extension", () => {
    expect(fileMeta("a.PY").lang).toBe("python");
    expect(fileMeta("sans")).toEqual({ icon: "ph-file", color: "text-gray-400", lang: "plaintext" });
  });
});

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  getTree().clearSelection();
  getTree().collapseAll();
});

const file = (path: string): TreeNode => ({ name: path.split("/").pop() ?? path, path, type: "file" });
const ROOT: TreeNode[] = [
  { name: "src", path: "src", type: "folder", children: [file("src/a.py"), file("src/b.py")] },
  file("lisez.md"),
];

function mount(evts: string[]): HTMLElement {
  const host = document.createElement("div");
  host.setAttribute("role", "tree");
  document.body.appendChild(host);
  app = createApp({
    render: () =>
      ROOT.map((item) =>
        h(TreeItem, {
          key: item.path,
          item,
          "onOpen-file": (p: string) => evts.push("ouvrir:" + p),
          onDelete: (p: string) => evts.push("suppr:" + p),
          onRename: (p: string) => evts.push("renommer:" + p),
          "onMove-item": (c: { oldPath: string; newParent: string }) =>
            evts.push("deplacer:" + c.oldPath + ">" + c.newParent),
          "onContext-menu": (c: { item: TreeNode }) => evts.push("menu:" + c.item.path),
        }),
      ),
  });
  app.mount(host);
  return host;
}

const line = (host: HTMLElement, p: string): HTMLElement => {
  const el = host.querySelector<HTMLElement>(`[data-path="${p}"]`);
  if (!el) throw new Error("ligne absente : " + p);
  return el;
};

describe("TreeItem", () => {
  it("a big folder shows its rows by pages; a row read after « Localiser » scrolls into view", async () => {
    const big: TreeNode = {
      name: "big",
      path: "big",
      type: "folder",
      children: Array.from({ length: TREE_PAGE + 5 }, (_, i) => file(`big/f${i}`)),
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const rows = shallowRef<TreeNode[]>([big]);
    app = createApp({ render: () => rows.value.map((item) => h(TreeItem, { key: item.path, item })) });
    app.mount(host);
    getTree().setOpen("big", true);
    await nextTick();
    expect(host.querySelectorAll('[data-path^="big/"]')).toHaveLength(TREE_PAGE);
    host.querySelector<HTMLButtonElement>("li > button")?.click();
    await nextTick();
    expect(host.querySelectorAll('[data-path^="big/"]')).toHaveLength(TREE_PAGE + 5);
    const seen = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
    getTree().reveal("late.txt");
    rows.value = [...rows.value, file("late.txt")];
    await nextTick();
    await nextTick();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(getTree().state.revealPath).toBe("");
    seen.mockRestore();
  });

  it("clic : dossier déplié, fichier ouvert (événement remonté depuis un enfant)", async () => {
    const evts: string[] = [];
    const host = mount(evts);
    expect(host.querySelector('[data-path="src/a.py"]')).toBeNull();
    line(host, "src").click();
    await nextTick();
    expect(line(host, "src").getAttribute("aria-expanded")).toBe("true");
    line(host, "src/a.py").click();
    expect(evts).toEqual(["ouvrir:src/a.py"]);
    expect(line(host, "lisez.md").getAttribute("aria-expanded")).toBeNull();
  });

  it("Ctrl + clic sélectionne sans ouvrir ; Suppr, F2 et clic droit remontent", async () => {
    const evts: string[] = [];
    const host = mount(evts);
    line(host, "lisez.md").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    line(host, "src").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    await nextTick();
    expect(line(host, "lisez.md").getAttribute("aria-selected")).toBe("true");
    const md = line(host, "lisez.md");
    md.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    md.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
    md.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(evts).toEqual(["suppr:lisez.md", "renommer:lisez.md", "menu:lisez.md"]);
    expect(getTree().state.selected.size).toBe(2);
  });

  it("flèches : ligne suivante, dépli à droite", async () => {
    const host = mount([]);
    const src = line(host, "src");
    src.focus();
    src.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await nextTick();
    expect(getTree().isOpen("src")).toBe(true);
    src.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(line(host, "src/a.py"));
  });

  it("dépôt interne sur un dossier : déplacement émis, dossier lui-même écarté", () => {
    const evts: string[] = [];
    const host = mount(evts);
    const dt = new DataTransfer();
    dt.setData(DRAG_MIME, JSON.stringify(["lisez.md", "src"]));
    const ev = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "dataTransfer", { value: dt });
    line(host, "src").dispatchEvent(ev);
    expect(evts).toEqual(["deplacer:lisez.md>src"]);
    expect(getTree().isOpen("src")).toBe(true);
  });
});

/** Réponse de l'arbre telle que le serveur la renvoie : des objets neufs à chaque lecture. */
function response(folders: number, files: number, renamed = ""): TreeNode[] {
  return Array.from({ length: folders }, (_, d) => ({
    name: `m${d}`,
    path: `m${d}`,
    type: "folder" as const,
    children: Array.from({ length: files }, (_, f) => {
      const path = `m${d}/f${f}.py`;
      const p = path === renamed ? `m${d}/neuf.py` : path;
      return { name: p.split("/").pop() ?? p, path: p, type: "file" as const, size: f };
    }),
  }));
}

describe("rechargement de l'arbre", () => {
  it("réponse identique : même tableau, aucun nœud neuf", () => {
    const a = response(3, 4);
    expect(shareTree(a, response(3, 4))).toBe(a);
    expect(shareTree([], [])).toHaveLength(0);
  });

  it("renommage : seuls le dossier touché et la racine changent, les autres nœuds sont repris", () => {
    const a = response(3, 4);
    const b = shareTree(a, response(3, 4, "m1/f2.py"));
    expect(b).not.toBe(a);
    expect(b[0]).toBe(a[0]);
    expect(b[2]).toBe(a[2]);
    expect(b[1]).not.toBe(a[1]);
    expect(b[1]?.children?.[0]).toBe(a[1]?.children?.[0]);
    expect(b[1]?.children?.[2]?.path).toBe("m1/neuf.py");
    expect(b[1]?.children?.map((n) => n.path)).toEqual(["m1/f0.py", "m1/f1.py", "m1/neuf.py", "m1/f3.py"]);
  });

  it("taille changée, ordre changé, ajout et retrait : l'arbre reçu fait foi", () => {
    const a = response(2, 3);
    const fresh = response(2, 3);
    fresh[0]!.children![1]!.size = 99;
    fresh.reverse();
    fresh.push(file("lisez.md"));
    const b = shareTree(a, fresh);
    expect(b.map((n) => n.path)).toEqual(["m1", "m0", "lisez.md"]);
    expect(b[0]).toBe(a[1]);
    expect(b[1]?.children?.[1]?.size).toBe(99);
    expect(b[1]?.children?.[0]).toBe(a[0]?.children?.[0]);
    expect(shareTree(b, response(1, 3)).map((n) => n.path)).toEqual(["m0"]);
    const empty = shareTree(a, [{ name: "m0", path: "m0", type: "folder" }]);
    expect(empty[0]?.children).toBeUndefined();
  });

  it("dans le composant : un rechargement identique ne re-rend aucune ligne, un renommage seulement la nouvelle", async () => {
    const treeRef = shallowRef<TreeNode[]>(response(4, 5));
    for (let d = 0; d < 4; d++) getTree().setOpen(`m${d}`, true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp({
      render: () => treeRef.value.map((item) => h(TreeItem, { key: item.path, item })),
    });
    app.mount(host);
    expect(host.querySelectorAll('[role="treeitem"]')).toHaveLength(24);
    callsMeta.n = 0;
    treeRef.value = shareTree(treeRef.value, response(4, 5));
    await nextTick();
    expect(callsMeta.n).toBe(0);
    treeRef.value = shareTree(treeRef.value, response(4, 5, "m2/f3.py"));
    await nextTick();
    expect(callsMeta.n).toBe(1);
    expect(host.querySelector('[data-path="m2/neuf.py"]')).not.toBeNull();
    expect(getTree().isOpen("m2")).toBe(true);
    // Témoin : des objets neufs sans partage re-rendent les vingt fichiers.
    callsMeta.n = 0;
    treeRef.value = response(4, 5);
    await nextTick();
    expect(callsMeta.n).toBe(20);
  });
});

function prng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

function randomTree(rnd: () => number, prefix = "", depth = 0): TreeNode[] {
  const n = Math.floor(rnd() * (depth === 0 ? 8 : 5));
  const out: TreeNode[] = [];
  const names = new Set<string>();
  for (let i = 0; i < n; i++) {
    const name = "n" + Math.floor(rnd() * 6);
    if (names.has(name)) continue;
    names.add(name);
    const path = prefix + name;
    if (rnd() < 0.4 && depth < 4) {
      const node: TreeNode = { name, path, type: "folder" };
      if (rnd() < 0.8) node.children = randomTree(rnd, path + "/", depth + 1);
      out.push(node);
    } else {
      const node: TreeNode = { name, path, type: "file" };
      if (rnd() < 0.8) node.size = Math.floor(rnd() * 3);
      out.push(node);
    }
  }
  return out;
}

const copy = (a: TreeNode[]): TreeNode[] => JSON.parse(JSON.stringify(a)) as TreeNode[];
/** Mutation aléatoire : renommage, suppression, ajout, changement de taille ou de type, enfants retirés. */
function mutate(a: TreeNode[], rnd: () => number): TreeNode[] {
  const out: TreeNode[] = [];
  for (const n of a) {
    const r = rnd();
    if (r < 0.05) continue;
    const m: TreeNode = { ...n };
    if (r < 0.1) {
      m.name = n.name + "x";
      m.path = n.path + "x";
    } else if (r < 0.15) m.size = (n.size ?? 0) + 1;
    else if (r < 0.18) m.type = n.type === "file" ? "folder" : "file";
    else if (r < 0.2) delete m.children;
    if (m.children) m.children = mutate(m.children, rnd);
    out.push(m);
  }
  if (rnd() < 0.1) out.push({ name: "neuf", path: "neuf" + Math.floor(rnd() * 1e6), type: "file" });
  if (rnd() < 0.1) out.reverse();
  return out;
}

describe("rechargement de l'arbre : tirages aléatoires", () => {
  it("le résultat a toujours le contenu de l'arbre reçu (2 000 tirages, graine 9)", () => {
    const rnd = prng(9);
    for (let t = 0; t < 2000; t++) {
      const old = randomTree(rnd);
      const fresh = rnd() < 0.3 ? copy(old) : mutate(copy(old), rnd);
      const r = shareTree(old, copy(fresh));
      expect(JSON.parse(JSON.stringify(r))).toEqual(JSON.parse(JSON.stringify(fresh)));
      if (JSON.stringify(fresh) === JSON.stringify(old)) expect(r).toBe(old);
    }
  });
});
