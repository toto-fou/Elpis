// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin-fields.test.ts — l'index Ctrl+K de la console (module virtuel) vient des gabarits et reste cohérent avec le registre. */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "vue/compiler-sfc";

import { ADMIN_FIELDS } from "virtual:admin-fields";

import { buildIndex } from "../admin-fields.mts";
import { fieldControl, fieldHint, fieldLabel } from "../src/features/admin/field-index";
import { NAV_ADMIN } from "../src/features/admin/registry";

const FRONTEND = join(import.meta.dirname, "..");
/** Fields of the rows repeated over the subagent types: their template holds one line for the six. */
const AGENT_FIELDS = ["read_only.defaults", "read_only.forced", "thinking.defaults"].flatMap((group) =>
  ["explore", "implement", "verify", "web", "pr", "custom"].map((type) => `${group}.${type}`),
);

describe("index des champs de la console", () => {
  const champs = buildIndex();

  it("le module virtuel sert les champs construits depuis les gabarits", () => {
    expect(ADMIN_FIELDS).toEqual(champs);
    expect(Object.isFrozen(ADMIN_FIELDS)).toBe(true);
  });

  it("indexes every data-field of the pages (duplicates of a file aside), none dropped", () => {
    const dir = join(FRONTEND, "src", "components", "admin");
    let expected = 0;
    for (const f of readdirSync(dir).filter((n) => /^\w+Page\.vue$/.test(n))) {
      const text = readFileSync(join(dir, f), "utf8").replace(/<!--[\s\S]*?-->/g, "");
      expected += new Set([...text.matchAll(/\sdata-field="([^"]+:[^"]*)"/g)].map((m) => m[1])).size;
    }
    expect(expected).toBeGreaterThan(0);
    expect(champs.length).toBe(expected + AGENT_FIELDS.length);
  });

  it("no field under a condition sits in the slot of a row: the change list, drawn before it, would miss its label", () => {
    interface Node {
      tag?: string;
      props?: { name: string; value?: { content: string } }[];
      children?: Node[];
    }
    const late: string[] = [];
    let inSlot = 0;
    const walk = (node: Node, slot: boolean, conditional: boolean): void => {
      const under =
        conditional || (slot && !!node.props?.some((p) => /^(if|else-if|else|for)$/.test(p.name)));
      const field = node.props?.find((p) => p.name === "data-field")?.value?.content;
      if (field && slot) inSlot++;
      if (field && under) late.push(field);
      for (const child of node.children ?? []) walk(child, slot || node.tag === "ConsoleRow", under);
    };
    const dir = join(FRONTEND, "src", "components", "admin");
    for (const f of readdirSync(dir).filter((n) => /^\w+Page\.vue$/.test(n)))
      walk(parse(readFileSync(join(dir, f), "utf8")).descriptor.template!.ast as Node, false, false);
    expect(inSlot).toBeGreaterThan(0);
    expect(late).toEqual([]);
  });

  it("indexes the three fields of each subagent type, under its own label", () => {
    const paths = champs.filter((c) => c.store === "agents").map((c) => c.path);
    expect(paths.filter((p) => AGENT_FIELDS.includes(p)).sort()).toEqual([...AGENT_FIELDS].sort());
    for (const path of AGENT_FIELDS) {
      const type = path.split(".").at(-1);
      expect(champs.find((c) => c.path === path)).toMatchObject({
        page: "sandbox-agents",
        labelKey: `admin:subagents.types.${type}`,
        hintKey: `admin:subagents.types.${type}_help`,
      });
    }
  });

  it("throws, naming the file and the field, when a data-field has no resolvable page or label", () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-fields-"));
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "XPage.vue"),
        `<template><div v-if="adm.adminTab === 'x'"><div class="adm-row"><span class="adm-row__label">Name</span><input data-field="config:a.b" aria-label="Name"></div></div><input data-field="config:orphan.field" aria-label="Orphan"></template>`,
      );
      expect(() => buildIndex(dir)).toThrow(/XPage\.vue.*config:orphan\.field.*no page/);
      writeFileSync(
        join(dir, "XPage.vue"),
        `<template><div v-if="adm.adminTab === 'x'"><input data-field="config:nolabel.field"></div></template>`,
      );
      expect(() => buildIndex(dir)).toThrow(/XPage\.vue.*config:nolabel\.field.*no label/);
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
      writeFileSync(join(dir, "XPage.vue"), page(rest));
      return buildIndex(dir).map((c) => c.path);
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

  it("reads a label, a hint and a control name written as catalogue keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-fields-"));
    try {
      writeFileSync(
        join(dir, "KeyedPage.vue"),
        `<template><div v-if="adm.adminTab === 'x'"><div class="adm-row"><label class="adm-row__label" :title="t('admin:maintenance.hour_hint')">{{ t("admin:maintenance.hour") }}</label><input data-field="config:a.b" :aria-label="t('admin:maintenance.hour')"></div></div></template>`,
      );
      expect(buildIndex(dir)).toEqual([
        {
          page: "x",
          store: "config",
          path: "a.b",
          label: "",
          labelKey: "admin:maintenance.hour",
          hint: "",
          hintKey: "admin:maintenance.hour_hint",
          control: "",
          controlKey: "admin:maintenance.hour",
        },
      ]);
      writeFileSync(
        join(dir, "KeyedPage.vue"),
        `<template><div v-if="adm.adminTab === 'x'"><div class="adm-row"><label class="adm-row__label">{{ t("admin:no.such.key") }}</label><input data-field="config:a.b"></div></div></template>`,
      );
      expect(() => buildIndex(dir)).toThrow(/KeyedPage\.vue.*admin:no\.such\.key/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a control whose aria-label takes parameters is named by its data-field-control", () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-fields-"));
    try {
      writeFileSync(
        join(dir, "NamedPage.vue"),
        `<template><div v-if="adm.adminTab === 'x'"><div class="adm-row"><span class="adm-row__label">explore</span><select data-field="agents:a.b" :data-field-control="t('admin:subagents.thinking.title')" :aria-label="t('admin:subagents.thinking.aria', { type: 'explore' })"></select></div></div></template>`,
      );
      expect(buildIndex(dir)[0]).toMatchObject({
        label: "explore",
        control: "",
        controlKey: "admin:subagents.thinking.title",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    for (const type of ["explore", "implement", "verify", "web", "pr", "custom"]) {
      const f = champs.find((c) => c.path === `thinking.defaults.${type}`);
      expect(f && fieldControl(f), type).toBe("Réflexion");
    }
  });

  it("vise une page du registre et un data-field réel", () => {
    const pages = new Set(Object.keys(NAV_ADMIN.pages));
    const dossier = join(FRONTEND, "src", "components", "admin");
    const gabarits = readdirSync(dossier)
      .filter((f) => /^\w+Page\.vue$/.test(f))
      .map((f) => readFileSync(join(dossier, f), "utf8"))
      .join("");
    for (const c of champs) {
      expect(pages.has(c.page), c.path).toBe(true);
      if (!AGENT_FIELDS.includes(c.path)) expect(gabarits).toContain(`data-field="${c.store}:${c.path}"`);
      expect(fieldLabel(c)).not.toBe("");
      expect(fieldLabel(c)).not.toContain("{{");
    }
  });

  it("garde des repères", () => {
    const par = new Map(champs.map((c) => [`${c.store}:${c.path}`, c]));
    expect(par.get("config:llama.ip")?.page).toBe("inference");
    expect(par.get("config:maintenance.metrics_retention_days")).toMatchObject({
      labelKey: "admin:maintenance.metrics",
    });
    expect(fieldLabel(par.get("config:maintenance.metrics_retention_days")!)).toBe("Compteurs");
    expect(par.get("config:security.session.cookie_name")?.page).toBe("sessions");
    expect(par.get("exec:limits.memory_mb")?.page).toBe("sandbox-limits");
  });

  it("logo de l'écran de connexion : sa propre phrase, pas celle du logo de l'application", () => {
    const logo = buildIndex().find((c) => c.path === "login_page.logo_b64");
    expect(logo).toMatchObject({ page: "instance", store: "config" });
    expect(logo && fieldLabel(logo)).toBe("Logo");
    expect(logo && fieldHint(logo)).toContain("carte de connexion");
    expect(logo && fieldHint(logo)).not.toMatch(/avatar|application/u);
  });

  it("tabs (*Tab.vue) carry no data-field: the index reads the pages only", () => {
    const dossier = join(FRONTEND, "src", "components", "admin");
    for (const f of readdirSync(dossier).filter((n) => /^Onglet.*\.vue$|Tab\.vue$/.test(n))) {
      expect(readFileSync(join(dossier, f), "utf8"), f).not.toContain("data-field=");
    }
  });
});
