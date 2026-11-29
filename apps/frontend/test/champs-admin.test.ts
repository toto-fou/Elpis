// SPDX-License-Identifier: MIT
/** apps/frontend/test/champs-admin.test.ts — l'index Ctrl+K de la console (module virtuel) vient des gabarits et reste cohérent avec le registre. */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CHAMPS_ADMIN } from "virtual:admin-fields";

import { construire } from "../champs-admin.mts";
import { NAV_ADMIN } from "../src/features/admin/registre";

const FRONTEND = join(import.meta.dirname, "..");

describe("index des champs de la console", () => {
  const champs = construire();

  it("le module virtuel sert les champs construits depuis les gabarits", () => {
    expect(CHAMPS_ADMIN).toEqual(champs);
    expect(Object.isFrozen(CHAMPS_ADMIN)).toBe(true);
  });

  it("indexes every data-field of the pages (duplicates of a file aside), none dropped", () => {
    const dir = join(FRONTEND, "src", "components", "admin");
    let expected = 0;
    for (const f of readdirSync(dir).filter((n) => /^Page.*\.vue$/.test(n))) {
      const text = readFileSync(join(dir, f), "utf8").replace(/<!--[\s\S]*?-->/g, "");
      expected += new Set([...text.matchAll(/data-field="([^"]+:[^"]*)"/g)].map((m) => m[1])).size;
    }
    expect(expected).toBeGreaterThan(0);
    expect(champs.length).toBe(expected);
  });

  it("throws, naming the file and the field, when a data-field has no resolvable page or label", () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-fields-"));
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "PageX.vue"),
        `<template><div v-if="adm.adminTab === 'x'"><div class="adm-row"><span class="adm-row__label">Name</span><input data-field="config:a.b" aria-label="Name"></div></div><input data-field="config:orphan.field" aria-label="Orphan"></template>`,
      );
      expect(() => construire(dir)).toThrow(/PageX\.vue.*config:orphan\.field.*no page/);
      writeFileSync(
        join(dir, "PageX.vue"),
        `<template><div v-if="adm.adminTab === 'x'"><input data-field="config:nolabel.field"></div></template>`,
      );
      expect(() => construire(dir)).toThrow(/PageX\.vue.*config:nolabel\.field.*no label/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips the fields of HTML comments, each closed by the first --> after it", () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-fields-"));
    const page = (rest: string): string =>
      `<template><div v-if="adm.adminTab === 'x'"><div class="adm-row"><span class="adm-row__label">Name</span><input data-field="config:a.b" aria-label="Name"></div></div>${rest}</template>`;
    const orphan = '<input data-field="config:orphan.field" aria-label="Orphan">';
    const fields = (rest: string): string[] => {
      writeFileSync(join(dir, "PageX.vue"), page(rest));
      return construire(dir).map((c) => c.path);
    };
    try {
      expect(fields(`<!-- ${orphan} -->`)).toEqual(["a.b"]);
      expect(fields(`<!--${orphan}--><!-- x -->`)).toEqual(["a.b"]);
      expect(fields(`<!-- a --!> ${orphan} -->`)).toEqual(["a.b"]);
      expect(fields(`<!-<!-- x -->- ${orphan.replace("<input", "<!--input")} -->`)).toEqual(["a.b"]);
      expect(() => fields(`<!-- x --> ${orphan}`)).toThrow(/config:orphan\.field.*no page/);
      expect(() => fields(`<!--> ${orphan} <!-- x`)).toThrow(/config:orphan\.field.*no page/);
      expect(() => fields(`<!-- x ${orphan}`)).toThrow(/config:orphan\.field.*no page/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("vise une page du registre et un data-field réel", () => {
    const pages = new Set(Object.keys(NAV_ADMIN.pages));
    const dossier = join(FRONTEND, "src", "components", "admin");
    const gabarits = readdirSync(dossier)
      .filter((f) => /^Page.*\.vue$/.test(f))
      .map((f) => readFileSync(join(dossier, f), "utf8"))
      .join("");
    for (const c of champs) {
      expect(pages.has(c.page), c.path).toBe(true);
      expect(gabarits).toContain(`data-field="${c.store}:${c.path}"`);
      expect(c.label).not.toBe("");
      expect(c.label).not.toContain("{{");
    }
  });

  it("garde des repères", () => {
    const par = new Map(champs.map((c) => [`${c.store}:${c.path}`, c]));
    expect(par.get("config:llama.ip")?.page).toBe("inference");
    expect(par.get("config:maintenance.metrics_retention_days")?.label).toBe("Compteurs");
    expect(par.get("config:security.session.cookie_name")?.page).toBe("sessions");
    expect(par.get("exec:limits.memory_mb")?.page).toBe("sandbox-limits");
  });

  it("logo de l'écran de connexion : sa propre phrase, pas celle du logo de l'application", () => {
    const logo = construire().find((c) => c.path === "login_page.logo_b64");
    expect(logo).toMatchObject({ label: "Logo", page: "instance", store: "config" });
    expect(logo?.hint).toContain("carte de connexion");
    expect(logo?.hint).not.toMatch(/avatar|application/u);
  });

  it("les onglets (Onglet*.vue) ne portent aucun data-field : l'index ne lit que Page*.vue", () => {
    const dossier = join(FRONTEND, "src", "components", "admin");
    for (const f of readdirSync(dossier).filter((n) => /^Onglet.*\.vue$/.test(n))) {
      expect(readFileSync(join(dossier, f), "utf8"), f).not.toContain("data-field=");
    }
  });
});
