// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/skills/skills.ts — Settings Skills tab: inventory per scope, tree, detail, create, edit, delete, promote, import (zip, folder, SKILL.md) and export. */
import { computed, ref, shallowRef } from "vue";
import type { Ref } from "vue";
import type { ResumeSkill } from "@elpis/contracts";

import { markDropHandled } from "../../utils/drop";
import type { ImportResult, SkillWriteBody, SkillWriteResult, SkillsApi } from "./api";
import {
  SCOPES,
  breadcrumb,
  buildTrees,
  childrenOf,
  clientSlug,
  descendants,
  emptyInventory,
  expandableKeys,
  filterInventory,
  scopeLabel,
  stripFrontmatter,
} from "./tree";
import type { Scope, SkillInventory, SkillNode } from "./tree";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";

interface SkillForm {
  scope: Scope;
  name: string;
  description: string;
  domain: string;
  tags: string;
  body: string;
  _original: string;
  _depth: number;
}

interface DetailSkill extends ResumeSkill {
  body?: string;
}

interface OpenedFile {
  path: string;
  content: string;
  loading: boolean;
}

interface CtxSkills {
  showToast(message: string, type?: string, options?: { duration?: number }): void;
  openConfirm(heading: string, bodyText: string, danger?: boolean, ok?: string): Promise<boolean>;
  announce(message: string): void;
  nextTick(fn: () => void): unknown;
}

interface RefsSkills {
  user: Ref<{ role?: string } | null>;
}

interface ImportEntry {
  file: File;
  relPath: string;
}

const MD_MAX_SIZE = 1024 * 1024;

function emptyForm(): SkillForm {
  return {
    scope: "user",
    name: "",
    description: "",
    domain: "",
    tags: "",
    body: "",
    _original: "",
    _depth: 0,
  };
}

export function createSkills(api: SkillsApi, refs: RefsSkills, ctx: CtxSkills) {
  const { user } = refs;
  const { showToast, openConfirm, announce, nextTick } = ctx;

  const skillsLoading = ref(false);
  const skillsError = ref("");
  const skillsBusy = ref(false);
  const skillsFilter = ref("");
  const skillsByScope = ref<SkillInventory>(emptyInventory());
  const skillEditMode = ref("");
  const skillDetail = ref<DetailSkill | null>(null);
  const skillForm = ref<SkillForm>(emptyForm());
  const skillFileView = ref<OpenedFile | null>(null);
  const collapsedSkills = ref(new Set<string>());
  const showSkillImportMenu = ref(false);
  const importMenuBtn = ref<HTMLElement | null>(null);
  const skillsImporting = ref("");
  const skillBodyView = ref("rendered");
  const skillsDragOver = ref(false);
  // New object on each request: the tab reacts even when the scope is the same as before.
  const shownScope = shallowRef<{ scope: Scope } | null>(null);
  let dragDepth = 0;
  // Navigation token: a body fetch that returns after a navigation is ignored.
  let navSeq = 0;
  let fileSeq = 0;

  const isAdmin = computed(() => !!(user.value && user.value.role === "admin"));

  function notifyChanged(): void {
    try {
      window.dispatchEvent(new CustomEvent("skills:changed"));
    } catch (err) {
      log.debug("[skills] change event not dispatched", err);
    }
  }

  const editableScopes = computed<Scope[]>(() => (isAdmin.value ? ["user", "learned", "global"] : ["user"]));
  function canEditScope(scope: string): boolean {
    return (editableScopes.value as string[]).indexOf(scope) !== -1;
  }

  const filteredByScope = computed(() => filterInventory(skillsByScope.value, skillsFilter.value));
  const totalSkillsCount = computed(() =>
    SCOPES.reduce((n, p) => n + (skillsByScope.value[p] || []).length, 0),
  );
  const noPersonalSkills = computed(() => !(skillsByScope.value.user || []).length);
  const filteredTotalCount = computed(() =>
    SCOPES.reduce((n, p) => n + (filteredByScope.value[p] || []).length, 0),
  );
  const skillsTreeByScope = computed(() => buildTrees(filteredByScope.value));

  function resetEditor(): void {
    navSeq++;
    skillEditMode.value = "";
    skillDetail.value = null;
    skillFileView.value = null;
    skillBodyView.value = "rendered";
    skillForm.value = emptyForm();
  }

  function openSkillsTab(): void {
    showSkillImportMenu.value = false;
    skillsDragOver.value = false;
    dragDepth = 0;
    resetEditor();
    void loadAllSkills(true);
  }

  function closeSkillImportMenu(): void {
    if (!showSkillImportMenu.value) return;
    showSkillImportMenu.value = false;
    nextTick(() => {
      try {
        importMenuBtn.value?.focus();
      } catch (err) {
        log.debug("[skills] import menu focus not restored", err);
      }
    });
  }

  /** Only a strict `true` collapses the tree: a method reference would otherwise receive the click event. */
  async function loadAllSkills(resetCollapse?: unknown): Promise<void> {
    const fold = resetCollapse === true;
    skillsLoading.value = true;
    skillsError.value = "";
    try {
      const results = await Promise.all(
        SCOPES.map(async (scope) => [scope, await api.byScope(scope)] as const),
      );
      const next = emptyInventory();
      for (const [scope, list] of results) next[scope] = list;
      skillsByScope.value = next;
      if (fold) {
        const t = skillsTreeByScope.value;
        collapsedSkills.value = expandableKeys([...t.user, ...t.learned, ...t.global]);
      }
    } catch (err) {
      log.warn("[skills] inventory load failed", err);
      skillsError.value = t("skills:error.load_failed");
      showToast(t("skills:toast.load_failed"), "error");
    } finally {
      skillsLoading.value = false;
    }
  }

  async function viewSkill(sk: ResumeSkill | undefined): Promise<void> {
    if (!sk) return;
    const seq = ++navSeq;
    shownScope.value = { scope: (sk.source || "user") as Scope };
    skillEditMode.value = "view";
    skillFileView.value = null;
    skillBodyView.value = "rendered";
    skillDetail.value = Object.assign({}, sk, { body: (sk as DetailSkill).body || sk.body_preview || "" });
    const fileText = await api.fullBody(sk.id || sk.name, sk.source || "user");
    if (seq === navSeq && typeof fileText === "string") {
      skillDetail.value = Object.assign({}, sk, { body: stripFrontmatter(fileText) });
    }
  }

  function startCreate(): void {
    navSeq++;
    skillEditMode.value = "create";
    skillDetail.value = null;
    skillForm.value = Object.assign(emptyForm(), { scope: "user" as Scope });
  }

  async function startEdit(sk: DetailSkill): Promise<void> {
    const seq = ++navSeq;
    skillEditMode.value = "edit";
    let body = sk.body || "";
    const full = await api.bodyForEdit(sk.name, sk.source || "user", sk.id || sk.name);
    if (full) body = full || body;
    if (seq !== navSeq) return;
    skillForm.value = {
      scope: (sk.source || "user") as Scope,
      name: sk.name || "",
      description: sk.description || "",
      domain: sk.domain || "",
      tags: Array.isArray(sk.tags) ? sk.tags.join(", ") : String(sk.tags || ""),
      body,
      _original: sk.id || sk.name || "",
      _depth: sk.depth || 0,
    };
    skillDetail.value = sk;
  }

  function cancelEdit(): void {
    resetEditor();
  }
  function backToSkillsList(): void {
    resetEditor();
  }

  async function saveSkill(): Promise<void> {
    const f = skillForm.value;
    if (!f.name.trim() || !f.body.trim()) {
      showToast(t("skills:toast.name_body_required"), "error");
      return;
    }
    if (!canEditScope(f.scope)) {
      showToast(t("skills:toast.admin_only"), "error");
      return;
    }
    skillsBusy.value = true;
    try {
      const isEditing = skillEditMode.value === "edit";
      const tags = String(f.tags || "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const requestBody: SkillWriteBody = {
        scope: f.scope,
        name: f.name.trim(),
        description: f.description || "",
        body: f.body,
        tags,
        domain: f.domain || undefined,
      };
      const original = String(f._original || f.name.trim());
      const res = await api.write(
        requestBody,
        isEditing ? { leaf: original.split("/").pop() ?? original, original } : null,
      );
      if (res.ok) {
        showToast(t(isEditing ? "skills:toast.updated" : "skills:toast.created"));
        shownScope.value = { scope: f.scope };
        resetEditor();
        await loadAllSkills();
        notifyChanged();
      } else if (res.status === 409) showToast(t("skills:toast.name_taken"), "error");
      else if (res.status === 403) showToast(t("skills:toast.admin_action"), "error");
      else if (res.status === 0) showToast(t("common:errors.network"), "error");
      else showToast(res.detail || t("skills:toast.save_failed"), "error");
    } finally {
      skillsBusy.value = false;
    }
  }

  async function deleteSkill(sk: ResumeSkill): Promise<void> {
    const scope = (sk.source || "user") as Scope;
    if (!canEditScope(scope)) {
      showToast(t("skills:toast.delete_admin_only"), "error");
      return;
    }
    const id = sk.id || sk.name;
    const kids = descendants(skillsByScope.value, scope, id);
    let label = sk.name + (scope !== "user" ? ` (${scope})` : "");
    if (kids.length) label = t("skills:confirm.delete.with_children", { label, count: kids.length });
    else if (sk.is_folder && (sk.files || []).length)
      label = t("skills:confirm.delete.with_files", { label, count: sk.files.length });
    const ok = await openConfirm(t("skills:confirm.delete.title"), label, true);
    if (!ok) return;
    skillsBusy.value = true;
    try {
      const res = await api.remove(String(id).split("/").pop() ?? id, scope, id);
      if (res.ok) {
        showToast(t("skills:toast.deleted"));
        const cur = skillDetail.value;
        const curId = cur ? cur.id || cur.name : "";
        if (cur && (cur.source || "user") === scope && (curId === id || curId.indexOf(`${id}/`) === 0))
          resetEditor();
        await loadAllSkills();
        notifyChanged();
      } else if (res.status === 403) showToast(t("skills:toast.delete_admin_only"), "error");
      else if (res.status === 404) showToast(t("skills:toast.not_found"), "error");
      else if (res.status === 0) showToast(t("common:errors.network"), "error");
      else showToast(t("skills:toast.delete_failed"), "error");
    } finally {
      skillsBusy.value = false;
    }
  }

  async function promoteSkill(sk: ResumeSkill): Promise<void> {
    if (!isAdmin.value) {
      showToast(t("skills:toast.promote_admin_only"), "error");
      return;
    }
    const ok = await openConfirm(
      t("skills:confirm.promote.title"),
      t("skills:confirm.promote.text", { name: sk.name }),
      false,
      t("skills:confirm.promote.ok"),
    );
    if (!ok) return;
    skillsBusy.value = true;
    try {
      const res = await api.promote(sk.name);
      if (res.ok) {
        showToast(t("skills:toast.promoted"));
        if (skillDetail.value && skillDetail.value.name === sk.name) resetEditor();
        await loadAllSkills();
        notifyChanged();
      } else if (res.status === 403) showToast(t("skills:toast.promote_admin_only"), "error");
      else if (res.status === 0) showToast(t("common:errors.network"), "error");
      else showToast(res.detail || t("skills:toast.promote_failed"), "error");
    } finally {
      skillsBusy.value = false;
    }
  }

  function checkScope(scope: unknown): Scope | null {
    const sc: Scope = scope === "global" ? "global" : "user";
    if (sc === "global" && !isAdmin.value) {
      showToast(t("skills:toast.import_admin_only"), "error");
      return null;
    }
    return sc;
  }

  /** Auto-select the imported skill: expands its domain and opens the detail. */
  function selectImported(name: string | undefined, sc: Scope): void {
    shownScope.value = { scope: sc };
    if (!name) return;
    const sk = (skillsByScope.value[sc] || []).find((s) => (s.id || s.name) === name || s.name === name);
    if (!sk) return;
    const opened = new Set(collapsedSkills.value);
    const dom = (sk.domain || "").trim();
    if (dom) opened.delete(`${sc}:dom:${dom}`);
    opened.delete(`${sc}:${sk.id || sk.name}`);
    collapsedSkills.value = opened;
    void viewSkill(sk);
  }

  async function handleImportResponse(
    res: SkillWriteResult<ImportResult>,
    defaultName: string,
    retry: (overwrite: boolean) => Promise<void>,
  ): Promise<void> {
    if (res.ok) {
      const data = res.value;
      const imported = data.imported;
      const name = data.name || defaultName || "skill";
      showToast(
        imported.length > 1
          ? t("skills:toast.imported_several", { value: imported.length })
          : t("skills:toast.imported", { name }),
      );
      announce(t("skills:announce.imported", { name }));
      await loadAllSkills();
      notifyChanged();
      selectImported(data.name, data.scope === "global" ? "global" : "user");
      return;
    }
    if (res.status === 0) return;
    if (res.status === 403) {
      showToast(t("skills:toast.import_admin_only"), "error");
      return;
    }
    if (res.status === 409) {
      const d = (res.raw ?? {}) as { name?: string };
      const name = d.name || defaultName || "skill";
      const ok = await openConfirm(
        t("skills:confirm.replace.title", { name }),
        t("skills:confirm.replace.text_all"),
        true,
        t("skills:confirm.replace.ok"),
      );
      if (ok) await retry(true);
      return;
    }
    showToast(res.detail || t("skills:toast.import_refused"), "error", {
      duration: 8000,
    });
  }

  function clearInput(inputEl: EventTarget | null): void {
    try {
      if (inputEl) (inputEl as HTMLInputElement).value = "";
    } catch (err) {
      log.debug("[skills] file input not reset", err);
    }
  }

  async function postZip(file: File, sc: Scope, overwrite: boolean): Promise<void> {
    skillsImporting.value = "zip";
    announce(t("skills:announce.importing"));
    try {
      const res = await api.importZip(file, sc, overwrite);
      await handleImportResponse(res, String(file.name || "").replace(/\.zip$/i, ""), (ow) =>
        postZip(file, sc, ow),
      );
    } finally {
      skillsImporting.value = "";
    }
  }

  /** Accepts a file or the `change` event of a hidden `<input type=file>`. */
  async function importSkillZip(fileOrEvent: File | Event | null, scope?: string): Promise<void> {
    const inputEl =
      fileOrEvent && "target" in fileOrEvent ? (fileOrEvent.target as HTMLInputElement | null) : null;
    const file = inputEl ? (inputEl.files || [])[0] : (fileOrEvent as File | null);
    if (inputEl) clearInput(inputEl);
    if (!file) return;
    const sc = checkScope(scope);
    if (!sc) return;
    await postZip(file, sc, false);
  }

  async function postFolder(entries: ImportEntry[], sc: Scope, overwrite: boolean): Promise<void> {
    skillsImporting.value = "folder";
    announce(t("skills:announce.importing"));
    try {
      const res = await api.importFolder(entries, sc, overwrite);
      const root = String(entries[0]?.relPath || "").split("/")[0] || "skill";
      await handleImportResponse(res, root, (ow) => postFolder(entries, sc, ow));
    } finally {
      skillsImporting.value = "";
    }
  }

  async function importSkillFolder(evt: Event | null, scope?: string): Promise<void> {
    const inputEl = (evt && (evt.target as HTMLInputElement | null)) || null;
    const files = Array.from((inputEl && inputEl.files) || []);
    clearInput(inputEl);
    if (!files.length) return;
    const sc = checkScope(scope);
    if (!sc) return;
    await postFolder(
      files.map((f) => ({ file: f, relPath: f.webkitRelativePath || f.name })),
      sc,
      false,
    );
  }

  async function postMd(rawMd: string, filename: string, sc: Scope): Promise<void> {
    skillsImporting.value = "md";
    announce(t("skills:announce.importing"));
    const stem = String(filename || "").replace(/\.(md|markdown)$/i, "");
    try {
      const res = await api.write({ scope: sc, raw_md: rawMd, filename }, null);
      if (res.ok) {
        const name = res.value.name || stem;
        showToast(t("skills:toast.imported", { name }));
        announce(t("skills:announce.imported", { name }));
        await loadAllSkills();
        notifyChanged();
        selectImported(clientSlug(name), sc);
        return;
      }
      if (res.status === 0) return;
      if (res.status === 403) {
        showToast(t("skills:toast.import_admin_only"), "error");
        return;
      }
      if (res.status === 409) {
        const m = /'([^']+)'/.exec(String(res.detail || ""));
        const slug = (m && m[1]) || clientSlug(stem);
        const ok = await openConfirm(
          t("skills:confirm.replace.title", { name: slug }),
          t("skills:confirm.replace.text_md"),
          true,
          t("skills:confirm.replace.ok"),
        );
        if (!ok) return;
        const res2 = await api.replaceMd(slug, { scope: sc, raw_md: rawMd, filename });
        if (res2.ok) {
          showToast(t("skills:toast.replaced", { name: res2.value.name || slug }));
          await loadAllSkills();
          notifyChanged();
          selectImported(slug, sc);
        } else if (res2.status !== 0) {
          showToast(res2.detail || t("skills:toast.replace_failed"), "error", { duration: 8000 });
        }
        return;
      }
      showToast(res.detail || t("skills:toast.import_md_refused"), "error", { duration: 8000 });
    } finally {
      skillsImporting.value = "";
    }
  }

  async function importSkillMd(evt: Event | null, scope?: string): Promise<void> {
    const inputEl = (evt && (evt.target as HTMLInputElement | null)) || null;
    const file = (inputEl && (inputEl.files || [])[0]) || null;
    clearInput(inputEl);
    if (!file) return;
    const sc = checkScope(scope);
    if (!sc) return;
    if (file.size > MD_MAX_SIZE) {
      showToast(t("skills:toast.md_too_big_import"), "error");
      return;
    }
    let raw: string;
    try {
      raw = await file.text();
    } catch (err) {
      log.warn("[skills] file read failed", err);
      showToast(t("skills:toast.read_failed"), "error");
      return;
    }
    await postMd(raw, file.name, sc);
  }

  function dragHasFiles(event: DragEvent): boolean {
    try {
      const types = event.dataTransfer?.types;
      if (!types) return false;
      for (let i = 0; i < types.length; i++) if (types[i] === "Files") return true;
    } catch (err) {
      log.debug("[skills] drag transfer unreadable", err);
    }
    return false;
  }

  function onSkillsDragEnter(event: DragEvent): void {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    skillsDragOver.value = true;
  }
  function onSkillsDragOver(event: DragEvent): void {
    if (!dragHasFiles(event)) return;
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    skillsDragOver.value = true;
  }
  function onSkillsDragLeave(event: DragEvent): void {
    if (!dragHasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) skillsDragOver.value = false;
  }

  function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
    return new Promise((resolve, reject) => {
      const out: FileSystemEntry[] = [];
      const step = (): void => {
        reader.readEntries((batch) => {
          if (!batch.length) {
            resolve(out);
            return;
          }
          for (const b of batch) out.push(b);
          step();
        }, reject);
      };
      step();
    });
  }

  async function collectFolder(
    dir: FileSystemDirectoryEntry,
    prefix: string,
    acc: ImportEntry[],
  ): Promise<void> {
    const subEntries = await readAllEntries(dir.createReader());
    for (const en of subEntries) {
      if (!en || !en.name || en.name.charAt(0) === ".") continue;
      if (acc.length > 500) return;
      if (en.isDirectory) {
        await collectFolder(en as FileSystemDirectoryEntry, `${prefix}/${en.name}`, acc);
      } else if (en.isFile) {
        const file = await new Promise<File>((res, rej) => (en as FileSystemFileEntry).file(res, rej));
        acc.push({ file, relPath: `${prefix}/${en.name}` });
      }
    }
  }

  async function onSkillsDrop(event: DragEvent): Promise<void> {
    dragDepth = 0;
    skillsDragOver.value = false;
    markDropHandled();
    const dt = event && event.dataTransfer;
    if (!dt) return;
    const items = dt.items ? Array.from(dt.items).filter((i) => i.kind === "file") : [];
    const first = items[0];
    const entry = items.length === 1 && first && first.webkitGetAsEntry ? first.webkitGetAsEntry() : null;
    if (entry && entry.isDirectory) {
      const sc = checkScope("user");
      if (!sc) return;
      const collected: ImportEntry[] = [];
      try {
        await collectFolder(entry as FileSystemDirectoryEntry, entry.name, collected);
      } catch (err) {
        log.warn("[skills] dropped folder read failed", err);
        showToast(t("skills:toast.folder_read_failed"), "error");
        return;
      }
      if (!collected.length) {
        showToast(t("skills:toast.folder_empty"), "error");
        return;
      }
      if (collected.length > 500) {
        showToast(t("skills:toast.too_many_files"), "error");
        return;
      }
      await postFolder(collected, sc, false);
      return;
    }
    const files = Array.from(dt.files || []);
    const f = files[0];
    if (files.length !== 1 || !f) {
      showToast(t("skills:toast.drop_single"), "error");
      return;
    }
    const sc = checkScope("user");
    if (!sc) return;
    if (/\.zip$/i.test(f.name || "")) {
      await postZip(f, sc, false);
      return;
    }
    if (/\.(md|markdown)$/i.test(f.name || "")) {
      if (f.size > MD_MAX_SIZE) {
        showToast(t("skills:toast.md_too_big"), "error");
        return;
      }
      let raw: string;
      try {
        raw = await f.text();
      } catch (err) {
        log.warn("[skills] file read failed", err);
        showToast(t("skills:toast.read_failed"), "error");
        return;
      }
      await postMd(raw, f.name, sc);
      return;
    }
    showToast(t("skills:toast.drop_format"), "error");
  }

  function exportSkillZip(sk: ResumeSkill | null): void {
    if (!sk || !sk.name) return;
    let url = `/api/skills/${encodeURIComponent(sk.name)}/export`;
    const qp: string[] = [];
    if (sk.source) qp.push(`scope=${encodeURIComponent(sk.source)}`);
    if (sk.id && sk.id !== sk.name) qp.push(`id=${encodeURIComponent(sk.id)}`);
    if (qp.length) url += `?${qp.join("&")}`;
    try {
      const a = document.createElement("a");
      a.href = url;
      a.rel = "noopener";
      a.download = `${sk.name}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      log.warn("[skills] download failed", err);
      showToast(t("skills:toast.download_failed"), "error");
    }
  }

  function toggleCollapse(key: string): void {
    const s = new Set(collapsedSkills.value);
    if (s.has(key)) s.delete(key);
    else s.add(key);
    collapsedSkills.value = s;
  }

  const selectedNodeKey = computed(() => {
    const d = skillDetail.value;
    return d ? `${d.source || "user"}:${d.id || d.name}` : "";
  });
  const activeFileNodeKey = computed(() => {
    const f = skillFileView.value;
    return f && f.path && selectedNodeKey.value ? `${selectedNodeKey.value}::${f.path}` : "";
  });

  async function openSkillFile(sk: ResumeSkill | null, path: string): Promise<void> {
    if (!sk) return;
    const mySeq = ++fileSeq;
    skillFileView.value = { path, content: "", loading: true };
    const fileText = await api.file(sk.id || sk.name, path, sk.source || "user");
    if (mySeq !== fileSeq || !skillFileView.value) return;
    skillFileView.value = {
      path,
      content: fileText !== null ? fileText : t("skills:file.empty"),
      loading: false,
    };
  }
  function closeSkillFile(): void {
    fileSeq++;
    skillFileView.value = null;
  }

  function onTreeOpenFile(
    payload: { skill?: ResumeSkill | undefined; path?: string | undefined } | null,
  ): void {
    if (!payload || !payload.skill || !payload.path) return;
    const sk = payload.skill;
    const cur = skillDetail.value;
    const same =
      cur && (cur.id || cur.name) === (sk.id || sk.name) && (cur.source || "user") === (sk.source || "user");
    if (!same) void viewSkill(sk);
    void openSkillFile(sk, payload.path);
  }

  const childSkills = (sk: ResumeSkill | null): ResumeSkill[] => childrenOf(skillsByScope.value, sk);
  const skillBreadcrumb = computed(() => breadcrumb(skillsByScope.value, skillDetail.value));
  const skillFileIsMd = computed(() => {
    const f = skillFileView.value;
    return !!(f && f.path && /\.(md|markdown)$/i.test(f.path));
  });

  return {
    openSkillsTab,
    skillsLoading,
    skillsError,
    skillsBusy,
    skillsFilter,
    skillsByScope,
    filteredByScope,
    totalSkillsCount,
    noPersonalSkills,
    filteredTotalCount,
    skillEditMode,
    skillDetail,
    skillForm,
    isSkillAdmin: isAdmin,
    canEditScope,
    editableScopes,
    scopeLabel,
    loadAllSkills,
    viewSkill,
    startCreate,
    startEdit,
    cancelEdit,
    backToSkillsList,
    saveSkill,
    deleteSkill,
    promoteSkill,
    importSkillZip,
    importSkillFolder,
    importSkillMd,
    skillsImporting,
    showSkillImportMenu,
    importMenuBtn,
    closeSkillImportMenu,
    exportSkillZip,
    shownScope,
    skillsDragOver,
    onSkillsDragEnter,
    onSkillsDragOver,
    onSkillsDragLeave,
    onSkillsDrop,
    skillBodyView,
    skillFileIsMd,
    collapsedSkills,
    toggleCollapse,
    skillsTreeByScope,
    selectedNodeKey,
    activeFileNodeKey,
    onTreeOpenFile,
    skillBreadcrumb,
    childSkills,
    skillFileView,
    openSkillFile,
    closeSkillFile,
  };
}

export type SkillsSurface = ReturnType<typeof createSkills>;
export type { SkillNode };
