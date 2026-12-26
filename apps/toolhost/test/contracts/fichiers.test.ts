// SPDX-License-Identifier: MIT
/** apps/toolhost/test/contracts/fichiers.test.ts — contrats des routes de fichiers du bac rejoués contre l'hôte d'outils réel servi par l'agent Python du bac (sans conteneur) : arbre, quota, recherche, état disque, écritures, envois, remplacement, historique, archives. */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { oublierOccupations } from "@elpis/sandbox";
import { creerFauxDocker } from "@elpis/sandbox/test";
import type { FauxDocker } from "@elpis/sandbox/test";
import { ecrireZip } from "@elpis/common";
import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { AgentClient } from "../../src/files";
import { pythonInterpreter } from "@elpis/mcp";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { vi } from "vitest";

import { schemaDetailRefusEnregistrement } from "@elpis/contracts";
import { createDocument, Notes } from "@elpis/office";
import { drainSheetBuilds } from "../../src/office/previews/sheets";
import { arreterFilsCalcul } from "../../src/files/calcul-execution";
import { configTest, dossierTemporaire } from "../aides";
import { BacTest, PYTHON } from "../files/aides";
import { appelerHote, hoteTest, routesDuDomaine, verifierToolhost } from "./aides";
import type { HoteTest } from "./aides";

/** Python of the repository (ELPIS_PYTHON, else venv/), next to which `ruff` is. */
const PYTHON_DEPOT = pythonInterpreter();

let tmp = "";
let nettoyer: () => void = () => undefined;
let restaurer: () => void = () => undefined;
let bac: BacTest;
let docker: FauxDocker;
let agent: AgentClient;
let h: HoteTest;
let W = "";
const couvertes = new Set<string>();

/** Appel + vérification : le corps est rendu tel que validé (succès) ou en erreur `{detail}`. */
async function ok(methode: string, url: string, corps?: unknown, plus: Record<string, string> = {}) {
  const r = await appelerHote(h, methode, url, corps, plus);
  return { statut: r.statut, corps: verifierToolhost(methode, url, r, couvertes) as Record<string, unknown> };
}

function multipart(parties: { nom: string; fichier?: string; contenu: string | Buffer }[]): [Buffer, string] {
  const borne = "----elpis-contrat-borne";
  const morceaux: Buffer[] = [];
  for (const p of parties) {
    morceaux.push(
      Buffer.from(
        `--${borne}\r\nContent-Disposition: form-data; name="${p.nom}"${p.fichier !== undefined ? `; filename="${p.fichier}"` : ""}\r\n` +
          (p.fichier !== undefined ? "Content-Type: application/octet-stream\r\n" : "") +
          "\r\n",
      ),
      Buffer.isBuffer(p.contenu) ? p.contenu : Buffer.from(p.contenu),
      Buffer.from("\r\n"),
    );
  }
  morceaux.push(Buffer.from(`--${borne}--\r\n`));
  return [Buffer.concat(morceaux), `multipart/form-data; boundary=${borne}`];
}

/** Archive tar.gz minimale (ustar) d'un fichier par nom. */
function tarGz(fichiers: Record<string, string>): Buffer {
  const blocs: Buffer[] = [];
  for (const [nom, contenu] of Object.entries(fichiers)) {
    const e = Buffer.alloc(512);
    e.write(nom, 0, 100, "utf8");
    e.write("0000644\0", 100);
    e.write("0000000\0", 108);
    e.write("0000000\0", 116);
    e.write(Buffer.byteLength(contenu).toString(8).padStart(11, "0") + "\0", 124);
    e.write("00000000000\0", 136);
    e.fill(0x20, 148, 156);
    e.write("0", 156);
    e.write("ustar\0", 257);
    e.write("00", 263);
    let somme = 0;
    for (const o of e) somme += o;
    e.write(somme.toString(8).padStart(6, "0") + "\0 ", 148);
    blocs.push(e, Buffer.from(contenu), Buffer.alloc((512 - (Buffer.byteLength(contenu) % 512)) % 512));
  }
  blocs.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocs));
}

describe.skipIf(!PYTHON)("contrats REST : fichiers du bac (hôte d'outils réel, agent Python)", () => {
  beforeAll(async () => {
    [tmp, nettoyer] = dossierTemporaire("elpis-ct-fichiers-");
    // Faux docker : le bac du registre (instantané avant un import) ne lance aucun vrai conteneur sur ce dossier.
    docker = creerFauxDocker(path.join(tmp, "docker"));
    bac = new BacTest(tmp, "hugo");
    W = bac.sandboxPath;
    await bac.startAgent(false);
    agent = new AgentClient(bac);
  }, 60_000);

  afterAll(async () => {
    await arreterFilsCalcul();
    await bac?.arreter();
    nettoyer();
  });

  beforeEach(async () => {
    vi.stubEnv("PATH", `${docker.bin}:${process.env["PATH"] ?? ""}`);
    vi.stubEnv("FAUX_DOCKER", docker.etat);
    vi.stubEnv("APP_SANDBOX_DIR", path.join(tmp, "sb"));
    vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(tmp, "fh"));
    vi.stubEnv("ELPIS_PYTHON", PYTHON_DEPOT);
    writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ app: { sandbox_quota_mb: 5120 } }));
    vi.stubEnv("APP_OFFICE_CACHE_DIR", path.join(tmp, "cache-office"));
    invalidateConfigCache();
    restaurer = overrideConfig({
      SANDBOX_DIR: path.join(tmp, "sb"),
      CONFIG_JSON_PATH: path.join(tmp, "config.json"),
    });
    oublierOccupations();
    execFileSync("sh", ["-c", `rm -rf "${W}"/* "${W}"/.[!.]* 2>/dev/null; true`]);
    h = await hoteTest(configTest(), { filesSandbox: { racine: async () => W, agent: async () => agent } });
  });

  afterEach(async () => {
    await drainSheetBuilds();
    await h.fermer();
    restaurer();
    vi.unstubAllEnvs();
  });

  it("lecture : arbre, quota, recherche par contenu et par nom, état des onglets", async () => {
    mkdirSync(path.join(W, "src"));
    writeFileSync(path.join(W, "src", "b.py"), "import os\nvaleur = 1\n");
    writeFileSync(path.join(W, "A.txt"), "alpha valeur");
    mkdirSync(path.join(W, "dd"));
    expect((await ok("GET", "/api/sandbox/tree")).corps["items"]).toHaveLength(3);
    await ok("GET", "/api/sandbox/tree?include_hidden=true");
    await ok("GET", "/api/sandbox/quota");
    writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ app: { sandbox_quota_mb: 0 } }));
    invalidateConfigCache();
    oublierOccupations();
    expect((await ok("GET", "/api/sandbox/quota")).corps["remaining_bytes"]).toBeNull();
    const contenu = await ok("GET", "/api/sandbox/search?q=valeur");
    expect((contenu.corps["items"] as unknown[]).length).toBe(2);
    expect((await ok("GET", "/api/sandbox/search?q=b.py&mode=name")).corps["items"]).toHaveLength(1);
    expect((await ok("GET", "/api/sandbox/search?q=")).corps).toEqual({ items: [] });
    const etats = await ok("POST", "/api/sandbox/check-mtimes", {
      files: [
        { path: "A.txt", mtime: 1, size: 12 },
        { path: "absent", mtime: 1 },
        { path: "dd", mtime: 1 },
      ],
    });
    expect(etats.corps["stale"]).toHaveLength(3);
    expect((await ok("POST", "/api/sandbox/check-mtimes", { files: 3 })).statut).toBe(422);
  });

  it("docx : texte d'un document, refus d'un autre format", async () => {
    const refused = () => Promise.reject(new Error("a text alone asks for nothing"));
    const context = {
      now: new Date(),
      plain: true,
      chart: () => undefined,
      file: refused,
      picture: refused,
      plot: () => ({ error: "no chart" }),
    };
    const made = await createDocument({ content: "Bonjour" }, context, new Notes());
    writeFileSync(path.join(W, "d.docx"), made.bytes);
    writeFileSync(path.join(W, "a.txt"), "x");
    const docx = await ok("GET", "/api/sandbox/read-docx?path=d.docx");
    expect(docx.corps).toMatchObject({ format: "docx", read_only: true });
    expect((await ok("GET", "/api/sandbox/read-docx?path=a.txt")).statut).toBe(400);
  });

  it("écriture : enregistrement, conflits, structure, copie, vidage", async () => {
    const neuf = await ok("POST", "/api/sandbox/save", { path: "n/x.txt", content: "un", if_absent: true });
    expect(neuf.corps["ok"]).toBe(true);
    const existe = await ok("POST", "/api/sandbox/save", {
      path: "n/x.txt",
      content: "deux",
      if_absent: true,
    });
    expect(existe.statut).toBe(409);
    expect(schemaDetailRefusEnregistrement.parse(existe.corps["detail"])).toMatchObject({ code: "exists" });
    const conflit = await ok("POST", "/api/sandbox/save", {
      path: "n/x.txt",
      content: "trois",
      expected_mtime: 1,
      expected_sha256: "0".repeat(64),
    });
    expect(conflit.statut).toBe(412);
    expect(schemaDetailRefusEnregistrement.parse(conflit.corps["detail"])).toMatchObject({
      code: "conflict",
    });
    await ok("POST", "/api/sandbox/save", {
      path: "n/x.txt",
      content: "quatre",
      expected_sha256: neuf.corps["sha256"],
      source: "restore",
    });
    await ok("POST", "/api/sandbox/save", {
      path: "n/b.bin",
      content_b64: Buffer.from("bin").toString("base64"),
    });
    await ok("POST", "/api/sandbox/mkdir", { path: "dossier/sous" });
    await ok("POST", "/api/sandbox/rename", { old_path: "n/x.txt", new_path: "n/y.txt" });
    await ok("POST", "/api/sandbox/copy", { src: "n/y.txt", dst: "copie.txt" });
    await ok("DELETE", "/api/sandbox/delete?path=copie.txt");
    expect((await ok("POST", "/api/sandbox/clear")).corps["deleted"]).toBeGreaterThan(0);
  });

  it("envois : formulaire, morceaux, annulation, pré-contrôle", async () => {
    const [corps, type] = multipart([
      { nom: "files", fichier: "a.txt", contenu: "alpha" },
      { nom: "paths", contenu: "up/a.txt" },
    ]);
    const envoi = await ok("POST", "/api/sandbox/upload", corps, { "content-type": type });
    expect(envoi.corps["saved"]).toBe(1);
    const base = "/api/sandbox/upload-chunk?path=gros/f.bin&total=2&size=6&upload_id=u1";
    const octets = { "content-type": "application/octet-stream" };
    expect((await ok("POST", `${base}&index=0`, Buffer.from("abc"), octets)).corps["done"]).toBe(false);
    expect((await ok("POST", `${base}&index=1`, Buffer.from("def"), octets)).corps["done"]).toBe(true);
    await ok(
      "POST",
      "/api/sandbox/upload-chunk?path=g&index=0&total=2&size=4&upload_id=z",
      Buffer.from("ab"),
      octets,
    );
    expect((await ok("DELETE", "/api/sandbox/upload-chunk?path=g&upload_id=z")).corps["removed"]).toBe(true);
    await ok("POST", "/api/sandbox/upload-precheck", { files: [{ path: "a.txt", size: 5 }], total_bytes: 5 });
    await ok("POST", "/api/sandbox/upload-precheck", { total_bytes: 12 });
  });

  it("an upload's dates and digests: one entry per sent path, `__proto__` and `2` included", async () => {
    const [corps, type] = multipart(
      ["b", "2", "__proto__"].flatMap((p) => [
        { nom: "files", fichier: p, contenu: p },
        { nom: "paths", contenu: p },
      ]),
    );
    // The wire schema of the console drops a `__proto__` key: the body is read as sent.
    const r = await appelerHote(h, "POST", "/api/sandbox/upload", corps, { "content-type": type });
    const envoi = JSON.parse(r.texte) as Record<string, unknown>;
    expect([r.statut, envoi["saved"]]).toEqual([200, 3]);
    expect(Object.keys(envoi["mtimes"] as object)).toEqual(["2", "b", "__proto__"]);
    expect(envoi["sha256s"]).toEqual(
      JSON.parse(
        '{"2": "d4735e3a265e16eee03f59718b9b5d03019c07d8b6c51f90da3a666eec13ab35", ' +
          '"b": "3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d", ' +
          '"__proto__": "30e2af384186b57fda019524ade9f9afe48e815480b993d14ec8dc68251b592a"}',
      ),
    );
  });

  it("recherche et remplacement dans les fichiers, diagnostics et formatage", async () => {
    writeFileSync(path.join(W, "a.py"), "import os\nx=1\nvaleur = 1\n");
    writeFileSync(path.join(W, "b.txt"), "valeur valeur\n");
    const grep = await ok("POST", "/api/sandbox/grep", { query: "valeur" });
    expect(grep.corps["matches"]).toHaveLength(2);
    await ok("POST", "/api/sandbox/grep", {
      query: "val.*",
      regex: true,
      glob: "*.txt",
      include_hidden: true,
    });
    expect((await ok("POST", "/api/sandbox/grep", { query: " " })).statut).toBe(400);
    const apercu = await ok("POST", "/api/sandbox/replace", {
      query: "valeur",
      replacement: "v",
      dry_run: true,
    });
    expect(apercu.corps["total"]).toBe(3);
    const applique = await ok("POST", "/api/sandbox/replace", {
      query: "valeur",
      replacement: "v",
      paths: ["b.txt"],
    });
    expect(applique.corps["total"]).toBe(2);
    const diag = await ok("POST", "/api/sandbox/lint", { content: "import os\n", filename: "a.py" });
    expect(diag.corps["diagnostics"]).not.toEqual([]);
    await ok("POST", "/api/sandbox/lint", { content: "x", filename: "a.js" });
    await ok("POST", "/api/sandbox/format", { content: "x=1\n", filename: "a.py" });
    expect((await ok("POST", "/api/sandbox/format", { content: "def (:\n", filename: "a.py" })).statut).toBe(
      422,
    );
  });

  it("historique de session, import d'archive et miroir des skills", async () => {
    await ok("POST", "/api/sandbox/save", { path: "h.txt", content: "v1" });
    await ok("POST", "/api/sandbox/save", { path: "h.txt", content: "v2" });
    expect((await ok("GET", "/api/sandbox/history")).corps["files"]).not.toEqual([]);
    expect((await ok("GET", "/api/sandbox/history/file?path=h.txt")).corps["versions"]).toHaveLength(2);
    expect((await ok("GET", "/api/sandbox/history/file?path=absent")).statut).toBe(404);
    const [archive, type] = multipart([
      { nom: "archive", fichier: "x.tgz", contenu: tarGz({ "imp/k.txt": "k" }) },
    ]);
    await ok("POST", "/api/sandbox/import", archive, { "content-type": type });
    const [miroir] = multipart([
      { nom: "archive", fichier: "s.tgz", contenu: tarGz({ "s1/SKILL.md": "# s1" }) },
    ]);
    expect((await ok("POST", "/api/sandbox/skills-mirror", miroir, { "content-type": type })).corps).toEqual({
      ok: true,
      files: 1,
    });
  });

  it("aperçus Office : PDF en pages, classeur xlsx en grille", async () => {
    writeFileSync(path.join(W, "doc.pdf"), "%PDF-1.7\n1 0 obj<</Type/Page>>endobj\n%%EOF");
    const pdf = await ok("POST", "/api/sandbox/office/prepare", { path: "doc.pdf" });
    expect(pdf.corps).toMatchObject({ kind: "pdf", view: "pages", grid: null });
    const entrees = {
      "[Content_Types].xml":
        '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
      "xl/workbook.xml":
        '<workbook><sheets><sheet name="A"/><sheet name="B" state="hidden"/></sheets></workbook>',
      "xl/worksheets/sheet1.xml":
        '<worksheet><dimension ref="A1:B2"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>',
      "xl/worksheets/sheet2.xml":
        '<worksheet><dimension ref="A1:A1"/><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>',
      "_rels/.rels":
        '<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    };
    writeFileSync(
      path.join(W, "t.xlsx"),
      ecrireZip(
        Object.entries(entrees).map(([nom, contenu]) => ({
          nom,
          donnees: Buffer.from(contenu),
          dateHeure: [2020, 1, 1, 0, 0, 0],
          attributsExternes: 0o600 << 16,
        })),
      ),
    );
    const grille = await ok("POST", "/api/sandbox/office/prepare", { path: "t.xlsx", view: "grid" });
    expect(grille.corps).toMatchObject({ kind: "xlsx", view: "grid", pages: null });
    expect((await ok("POST", "/api/sandbox/office/prepare", { path: "a.zip" })).statut).toBe(415);
  });

  it("tree read by folder: one level, then only what changed", async () => {
    mkdirSync(path.join(W, "arbre", "sous"), { recursive: true });
    const t = await ok("POST", "/api/sandbox/tree", { paths: ["arbre"] });
    expect(t.corps).toMatchObject({
      folders: [{ path: "arbre", items: [{ path: "arbre/sous", type: "folder" }] }],
    });
  });

  it("download in place: the job once the walk is done", async () => {
    mkdirSync(path.join(W, "dl"), { recursive: true });
    writeFileSync(path.join(W, "dl", "a.txt"), "a");
    const job = await ok("POST", "/api/sandbox/download/job", { paths: ["dl"] });
    expect(job.corps).toMatchObject({ name: "dl.zip", files: 1, bytes: 1 });
  });

  it("toutes les routes du domaine ont été interrogées", () => {
    for (const domaine of ["bac-fichiers", "bac-office"]) {
      const attendues = routesDuDomaine(domaine);
      expect([...couvertes].filter((k) => attendues.includes(k)).sort()).toEqual([...attendues].sort());
    }
  });
});
