// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/skills/api.ts — REST access to skills (`/api/skills*`), responses validated by the C2 schemas. */
import {
  schemaReponseEcritureSkill,
  schemaReponseFichierSkill,
  schemaReponseImportSkills,
  schemaReponseListeSkills,
  schemaReponsePromotionSkill,
  schemaReponseSuppressionSkill,
  schemaSkill,
} from "@elpis/contracts";
import type { ResumeSkill } from "@elpis/contracts";

import type { HttpClient } from "../../platform/http/client";
import type { ApiResult } from "../../platform/http/result";
import type { Scope } from "./tree";

/** Outcome of a write: success with a value, or the HTTP status (0: network) and the server's detail. */
export type SkillWriteResult<T> =
  { ok: true; value: T } | { ok: false; status: number; detail: string | null; raw: unknown };

export interface SkillWriteBody {
  scope?: Scope;
  name?: string;
  description?: string;
  body?: string;
  tags?: string[];
  domain?: string | undefined;
  raw_md?: string;
  filename?: string;
}

export interface ImportResult {
  imported: string[];
  count: number;
  name: string;
  scope: Scope;
}

function toWrite<T>(r: ApiResult<T>): SkillWriteResult<T> {
  if (r.type === "ok") return { ok: true, value: r.value };
  if ("error" in r) return { ok: false, status: r.status, detail: r.error.detail, raw: r.error.raw };
  return { ok: false, status: "status" in r ? r.status : 0, detail: null, raw: null };
}

const JSON_HEADERS = { "Content-Type": "application/json" };

export interface SkillsApi {
  byScope(scope: Scope): Promise<ResumeSkill[]>;
  fullBody(id: string, scope: string): Promise<string | null>;
  bodyForEdit(name: string, scope: string, id: string): Promise<string | null>;
  file(id: string, path: string, scope: string): Promise<string | null>;
  write(
    body: SkillWriteBody,
    edit: { leaf: string; original: string } | null,
  ): Promise<SkillWriteResult<{ name: string }>>;
  remove(leaf: string, scope: string, id: string): Promise<SkillWriteResult<unknown>>;
  promote(name: string): Promise<SkillWriteResult<unknown>>;
  importZip(file: File, scope: Scope, overwrite: boolean): Promise<SkillWriteResult<ImportResult>>;
  importFolder(
    entries: ReadonlyArray<{ file: File; relPath: string }>,
    scope: Scope,
    overwrite: boolean,
  ): Promise<SkillWriteResult<ImportResult>>;
  replaceMd(slug: string, body: SkillWriteBody): Promise<SkillWriteResult<{ name: string }>>;
}

export function createSkillsApi(http: HttpClient): SkillsApi {
  const enc = encodeURIComponent;
  return {
    async byScope(scope) {
      const r = await http.request(`/api/skills?scope=${scope}`, {}, { schema: schemaReponseListeSkills });
      if (r.type === "ok") return r.value.skills;
      if (r.type === "stale" || r.type === "aborted" || r.type === "expired") return [];
      throw new Error(`[skills] ${scope} inventory unavailable (${r.type})`);
    },
    async fullBody(id, scope) {
      const r = await http.request(
        `/api/skills/file?id=${enc(id)}&path=SKILL.md&scope=${enc(scope)}`,
        {},
        { schema: schemaReponseFichierSkill },
      );
      return r.type === "ok" ? r.value.content : null;
    },
    async bodyForEdit(name, scope, id) {
      const r = await http.request(
        `/api/skills/${enc(name)}?scope=${enc(scope)}&id=${enc(id)}`,
        {},
        { schema: schemaSkill },
      );
      return r.type === "ok" ? r.value.body : null;
    },
    async file(id, path, scope) {
      const r = await http.request(
        `/api/skills/file?id=${enc(id)}&path=${enc(path)}&scope=${enc(scope)}`,
        {},
        { schema: schemaReponseFichierSkill },
      );
      return r.type === "ok" ? r.value.content : null;
    },
    async write(body, edit) {
      const url = edit ? `/api/skills/${enc(edit.leaf)}?id=${enc(edit.original)}` : "/api/skills";
      const r = await http.request(
        url,
        { method: edit ? "PUT" : "POST", headers: JSON_HEADERS, body: JSON.stringify(body) },
        { schema: schemaReponseEcritureSkill },
      );
      return toWrite(r);
    },
    async remove(leaf, scope, id) {
      const r = await http.request(
        `/api/skills/${enc(leaf)}?scope=${enc(scope)}&id=${enc(id)}`,
        { method: "DELETE" },
        { schema: schemaReponseSuppressionSkill },
      );
      return toWrite(r);
    },
    async promote(name) {
      const r = await http.request(
        "/api/skills/promote",
        { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ name }) },
        { schema: schemaReponsePromotionSkill },
      );
      return toWrite(r);
    },
    async importZip(file, scope, overwrite) {
      const fd = new FormData();
      fd.append("file", file);
      const r = await http.request(
        `/api/skills/import?scope=${scope}${overwrite ? "&overwrite=1" : ""}`,
        { method: "POST", body: fd },
        { schema: schemaReponseImportSkills },
      );
      return toWrite(r);
    },
    async importFolder(entries, scope, overwrite) {
      const fd = new FormData();
      for (const en of entries) {
        fd.append("files", en.file);
        fd.append("paths", en.relPath);
      }
      const r = await http.request(
        `/api/skills/import-folder?scope=${scope}${overwrite ? "&overwrite=1" : ""}`,
        { method: "POST", body: fd },
        { schema: schemaReponseImportSkills },
      );
      return toWrite(r);
    },
    async replaceMd(slug, body) {
      const r = await http.request(
        `/api/skills/${enc(slug)}`,
        { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(body) },
        { schema: schemaReponseEcritureSkill },
      );
      return toWrite(r);
    },
  };
}
