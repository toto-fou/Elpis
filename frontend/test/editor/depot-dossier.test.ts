// SPDX-License-Identifier: MIT
/** frontend/test/editor/depot-dossier.test.ts — import dans le bac (import-sandbox.ts) : un dossier déposé garde son arborescence, un fichier déposé son nom nu, le dossier cible préfixe les chemins ; vérifié sur les chemins du pré-contrôle d'espace envoyé au serveur. */
import { describe, expect, it, vi } from "vitest";

import type { GestionnaireSession } from "../../src/features/auth/session";
import type { Importeur } from "../../src/features/editor/importeur";
import { importeur } from "../../src/features/editor/importeur";
import { creerImportSandbox } from "../../src/features/editor/import-sandbox";
import { json } from "../aides";

type Noeud = { type: "file"; name: string } | { type: "dir"; name: string; children: Noeud[] };

/** Entrée FileSystemEntry factice : lecteur de dossier par paquets d'un seul élément, puis vide. */
function entree(n: Noeud): FileSystemEntry {
  if (n.type === "file") {
    return {
      isFile: true,
      isDirectory: false,
      name: n.name,
      file: (ok: (f: File) => void) => ok(new File(["x"], n.name)),
    } as unknown as FileSystemEntry;
  }
  return {
    isFile: false,
    isDirectory: true,
    name: n.name,
    createReader: () => {
      const reste = [...n.children];
      return {
        readEntries: (ok: (e: FileSystemEntry[]) => void) => {
          ok(reste.splice(0, 1).map(entree));
        },
      };
    },
  } as unknown as FileSystemEntry;
}

/** Importe et rend les chemins annoncés au pré-contrôle (refusé, donc rien n'est envoyé ensuite). */
async function cheminsAnnonces(lancer: (imp: Importeur) => Promise<unknown>): Promise<string[]> {
  const corps: string[] = [];
  const fetchAuth = vi.fn(async (_url: string, init?: RequestInit) => {
    corps.push(String(init?.body));
    return json({ fits: false, reason: "remaining", allowed_bytes: 0, needed_bytes: 1 });
  });
  creerImportSandbox({
    session: {} as unknown as GestionnaireSession,
    fetchAuth,
    showToast: () => undefined,
    handleSessionExpired: () => undefined,
    editeur: () => null,
  });
  const imp = importeur();
  if (!imp) throw new Error("importeur non branché");
  await lancer(imp);
  const envoye = JSON.parse(corps[0] ?? "{}") as { files: { path: string }[] };
  return envoye.files.map((f) => f.path);
}

const arbre: Noeud = {
  type: "dir",
  name: "projet",
  children: [
    {
      type: "dir",
      name: "a",
      children: [
        { type: "file", name: "x.js" },
        { type: "file", name: "y.js" },
      ],
    },
    { type: "dir", name: "b", children: [{ type: "file", name: "z.css" }] },
    { type: "file", name: "readme.md" },
  ],
};

describe("dépôt de dossiers dans le bac", () => {
  it("un dossier déposé garde son arborescence", async () => {
    const chemins = await cheminsAnnonces((imp) => imp.entrees([entree(arbre)], ""));
    expect(chemins.sort()).toEqual(["projet/a/x.js", "projet/a/y.js", "projet/b/z.css", "projet/readme.md"]);
  });

  it("un fichier déposé à la racine garde son nom nu", async () => {
    const chemins = await cheminsAnnonces((imp) =>
      imp.entrees([entree({ type: "file", name: "racine.txt" })], ""),
    );
    expect(chemins).toEqual(["racine.txt"]);
  });

  it("une arborescence profonde est parcourue en entier", async () => {
    const profond: Noeud = {
      type: "dir",
      name: "l1",
      children: [
        {
          type: "dir",
          name: "l2",
          children: [{ type: "dir", name: "l3", children: [{ type: "file", name: "deep.txt" }] }],
        },
      ],
    };
    expect(await cheminsAnnonces((imp) => imp.entrees([entree(profond)], ""))).toEqual(["l1/l2/l3/deep.txt"]);
  });

  it("un fichier du bouton : nom nu, ou chemin relatif d'un dossier choisi", async () => {
    const plat = new File(["x"], "doc.pdf");
    expect(await cheminsAnnonces((imp) => imp.fichiers([plat], ""))).toEqual(["doc.pdf"]);
    const dansDossier = new File(["x"], "b.txt");
    Object.defineProperty(dansDossier, "webkitRelativePath", { value: "top/a/b.txt" });
    expect(await cheminsAnnonces((imp) => imp.fichiers([dansDossier], ""))).toEqual(["top/a/b.txt"]);
  });

  it("le dossier cible préfixe les deux formes d'entrée", async () => {
    const dansDossier = new File(["x"], "b.txt");
    Object.defineProperty(dansDossier, "webkitRelativePath", { value: "top/b.txt" });
    expect(await cheminsAnnonces((imp) => imp.fichiers([dansDossier], "dest"))).toEqual(["dest/top/b.txt"]);
    const dossier: Noeud = { type: "dir", name: "top", children: [{ type: "file", name: "b.txt" }] };
    expect(await cheminsAnnonces((imp) => imp.entrees([entree(dossier)], "dest"))).toEqual([
      "dest/top/b.txt",
    ]);
  });
});
