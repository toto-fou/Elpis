// SPDX-License-Identifier: MIT
// tests/frontend/lib/i18n-stub.js — Node stand-in for `platform/i18n.ts`: that module reads the catalogues with Vite's `import.meta.glob`; here `t` reads the French JSON files.
"use strict";

const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");

const DIR = path.join(__dirname, "../../../packages/i18n/locales/fr");
const catalogues = {};
for (const file of fs.readdirSync(DIR))
  catalogues[file.replace(/\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8"));
const rules = new Intl.PluralRules("fr");

function find(key) {
  const [ns, rest] = key.includes(":") ? key.split(":") : ["common", key];
  return rest
    .split(".")
    .reduce((node, part) => (node === undefined || node === null ? undefined : node[part]), catalogues[ns]);
}

function t(key, params) {
  const p = params || {};
  let text = find(key);
  if (typeof p.count === "number")
    text = find(`${key}_${rules.select(p.count)}`) ?? find(`${key}_other`) ?? text;
  if (typeof text !== "string") return key;
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_all, name) => (p[name] === undefined ? "" : String(p[name])));
}

const stub = {
  t,
  activeLanguage: { value: "fr" },
  languagesOffered: { value: [] },
  instanceLanguage: { value: "fr" },
  changeLanguage: async () => {},
  setLanguageConfig() {},
  setAccountChoice() {},
  startI18n: async () => {},
  installI18n() {},
};

const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (!request.startsWith("@") && /(^|\/)i18n(\.ts)?$/.test(request)) return stub;
  return load.call(this, request, parent, isMain);
};
