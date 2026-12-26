// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/projects/projects.ts — projects of the account: list, open page, project of the current or next chat, moves; counts are read from the loaded chat list. */
import { projectLeftSchema, projectListSchema, projectSchema, treeFoldersSchema } from "@elpis/contracts";
import type { NoeudArbre, Project } from "@elpis/contracts";
import { computed, inject, reactive, ref } from "vue";
import type { InjectionKey, Ref, ShallowUnwrapRef } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { compareText } from "../../platform/format";
import { t } from "../../platform/i18n";
import { forgetChat } from "../chat/history/opening";
import type { SavedChat } from "../chat/history/history";
import { createMemory } from "../settings/memory";
import type { MemoryView } from "../settings/memory";

interface ProjectsRefs {
  currentView: Ref<string>;
  currentChatId: Ref<string | null>;
  /** Project of the displayed chat, or the one the next chat starts in. */
  chatProject: Ref<number | null>;
}

interface ProjectsContext {
  readonly http: HttpClient;
  readonly chats: Ref<SavedChat[]> | undefined;
  showToast(
    message: string,
    type?: string,
    options?: { duration?: number; actionLabel?: string; onAction?: () => void },
  ): void;
  openPrompt(title: string, value?: string): Promise<string | null>;
  openConfirm(title: string, text?: string, danger?: boolean, label?: string): Promise<boolean>;
  openChoice(
    title: string,
    message: string,
    choices: readonly { id: string; label: string; tone?: string }[],
  ): Promise<string | null>;
  loadChatsList(): unknown;
  startNewChat(): unknown;
  openChat(id: string): unknown;
  openFolder(folder: string, terminal?: boolean): unknown;
}

type ProjectDraft = Partial<Pick<Project, "name" | "instructions">>;

/** Where a chat goes: a project id, out of any project, or a project to create. */
export type MoveTarget = number | "none" | "new";

export function createProjects(refs: ProjectsRefs, ctx: ProjectsContext) {
  const { currentView, currentChatId, chatProject } = refs;
  const { http } = ctx;
  const projects = ref<Project[]>([]);
  /** Project whose dialog is open; `null`: the list. */
  const openProject = ref<number | null>(null);
  /** Name and instructions typed and not saved yet, by project: they survive a chat opened from the dialog. */
  const projectDrafts = ref<Record<number, ProjectDraft>>({});

  /** Memory of each project opened: an edit in progress survives leaving the page. */
  const memories = new Map<number, MemoryView>();
  function projectMemory(projectId: number): MemoryView {
    let view = memories.get(projectId);
    if (!view) {
      view = reactive(createMemory(ctx, { kinds: ["memory"], projectId, openChat: ctx.openChat }, http));
      memories.set(projectId, view);
    }
    return view;
  }

  const chats = (): SavedChat[] => ctx.chats?.value ?? [];
  /** Most recent first, as the chat list. */
  const chatsByProject = computed(() => {
    const out = new Map<number, SavedChat[]>();
    for (const c of chats()) {
      if (typeof c.project_id !== "number") continue;
      const list = out.get(c.project_id);
      if (list) list.push(c);
      else out.set(c.project_id, [c]);
    }
    return out;
  });
  const projectChats = (id: number): readonly SavedChat[] => chatsByProject.value.get(id) ?? [];
  const names = computed(() => new Map(projects.value.map((p) => [p.id, p.name])));
  const projectName = (id: unknown): string => names.value.get(id as number) ?? "";
  const projectOf = (chatId: string): number | null => {
    if (chatId === currentChatId.value) return chatProject.value;
    const id = chats().find((c) => c.id === chatId)?.project_id;
    return typeof id === "number" ? id : null;
  };

  function report(r: ApiResult<unknown>, text?: string): void {
    const taken = r.type === "conflict" && r.error.detail === "project_name_taken";
    const message = failureMessage(r, text ?? t(taken ? "projects:name_taken" : "projects:save_failed"));
    if (message !== null) ctx.showToast(message, "error");
  }

  /** Puts a written project in the list, in name order. */
  function store(p: Project): void {
    projects.value = [...projects.value.filter((x) => x.id !== p.id), p].sort((a, b) =>
      compareText(a.name, b.name),
    );
  }

  async function loadProjects(): Promise<void> {
    const r = await http.request("/api/projects", {}, { schema: projectListSchema });
    if (r.type !== "ok") {
      report(r, t("projects:load_failed"));
      return;
    }
    projects.value = [...r.value.items].sort((a, b) => compareText(a.name, b.name));
    for (const r of [openProject, chatProject])
      if (r.value !== null && !names.value.has(r.value)) r.value = null;
  }

  /** Opens the list, or the page of a project; the list is read again (another tab may have changed it). */
  function openProjectsPage(id: number | null = null): void {
    openProject.value = id;
    currentView.value = "projects";
    void loadProjects();
  }

  /** Closes the project dialog, after confirmation when there are unsaved changes. */
  async function closeProject(): Promise<void> {
    const id = openProject.value;
    if (id === null) return;
    if (projectDrafts.value[id]) {
      const discard = t("common:actions.discard");
      if (!(await ctx.openConfirm(t("projects:discard_title"), t("projects:discard_text"), true, discard)))
        return;
      delete projectDrafts.value[id];
    }
    openProject.value = null;
  }

  /** From a project to the list, from the list to the chat. */
  function leaveProjectsPage(): void {
    if (openProject.value !== null) void closeProject();
    else currentView.value = "chat";
  }

  async function createProject(): Promise<Project | null> {
    const name = (await ctx.openPrompt(t("projects:new")))?.trim();
    if (!name) return null;
    const r = await http.request(
      "/api/projects",
      { method: "POST" },
      { json: { name }, schema: projectSchema },
    );
    if (r.type !== "ok") {
      report(r);
      return null;
    }
    store(r.value);
    return r.value;
  }

  async function update(p: Project, edit: ProjectDraft & { folder?: string }): Promise<boolean> {
    const r = await http.request(
      `/api/projects/${p.id}`,
      { method: "PATCH" },
      { json: { ...edit, updated_at: p.updated_at }, schema: projectSchema },
    );
    if (r.type === "ok") {
      store(r.value);
      return true;
    }
    if (r.type === "conflict" && r.error.detail === "project_changed") {
      ctx.showToast(t("projects:changed_elsewhere"), "error");
      void loadProjects();
    } else report(r);
    return false;
  }

  /** Keeps what is typed; a field back to its saved value leaves the draft. */
  function draftProject(p: Project, edit: ProjectDraft): void {
    const draft = { ...projectDrafts.value[p.id], ...edit };
    if (draft.name === p.name) delete draft.name;
    if (draft.instructions === p.instructions) delete draft.instructions;
    if (Object.keys(draft).length) projectDrafts.value[p.id] = draft;
    else delete projectDrafts.value[p.id];
  }

  async function saveProject(p: Project): Promise<void> {
    const draft = projectDrafts.value[p.id];
    if (!draft || !(await update(p, draft))) return;
    ctx.showToast(t("projects:saved"));
    // Text typed while saving stays a draft, and the dialog stays open.
    if (projectDrafts.value[p.id] !== draft) return;
    delete projectDrafts.value[p.id];
    if (openProject.value === p.id) openProject.value = null;
  }

  /** Items of a sandbox folder (`""`: its root), folders first; `null`: it is not there; `undefined`: not read. */
  async function projectFolderItems(path: string): Promise<NoeudArbre[] | null | undefined> {
    const r = await http.request(
      "/api/sandbox/tree",
      { method: "POST" },
      { json: { paths: [path], budget: 0 }, schema: treeFoldersSchema },
    );
    if (r.type === "ok") return r.value.folders.find((f) => f.path === path)?.items ?? null;
    report(r, t("projects:folder_failed"));
    return undefined;
  }

  /** Links a sandbox folder to the project, created when it is not there; `""` unlinks it and touches no file. */
  async function setProjectFolder(p: Project, typed: string): Promise<boolean> {
    const path = typed.trim();
    if (path) {
      const r = await http.request("/api/sandbox/mkdir", { method: "POST" }, { json: { path } });
      if (r.type !== "ok") {
        report(r, t("projects:folder_failed"));
        return false;
      }
    }
    return update(p, { folder: path });
  }

  /** The editor lives beside the chat: the page gives way to it, unless the folder is gone. */
  async function openProjectFolder(folder: string, terminal = false): Promise<void> {
    const items = await projectFolderItems(folder);
    if (items === null) ctx.showToast(t("projects:folder_missing"), "error");
    if (!items) return;
    currentView.value = "chat";
    ctx.openFolder(folder, terminal);
  }

  async function deleteProject(p: Project): Promise<void> {
    const count = projectChats(p.id).length;
    const title = t("projects:delete_title", { name: p.name });
    const choice = count
      ? await ctx.openChoice(title, t("projects:delete_text_chats"), [
          { id: "keep", label: t("projects:delete_keep"), tone: "primary" },
          { id: "delete", label: t("projects:delete_chats"), tone: "danger" },
        ])
      : (await ctx.openConfirm(title, t("projects:delete_text"), true, t("common:actions.delete"))) && "keep";
    if (!choice) return;
    const r = await http.request(
      `/api/projects/${p.id}?chats=${choice}`,
      { method: "DELETE" },
      { schema: projectLeftSchema },
    );
    if (r.type !== "ok") return report(r);
    const shownDeleted = choice === "delete" && currentChatId.value !== null && chatProject.value === p.id;
    for (const c of projectChats(p.id)) forgetChat(c.id);
    projects.value = projects.value.filter((x) => x.id !== p.id);
    delete projectDrafts.value[p.id];
    memories.delete(p.id);
    if (openProject.value === p.id) openProject.value = null;
    if (chatProject.value === p.id) chatProject.value = null;
    if (shownDeleted) ctx.startNewChat();
    if (r.value.archived) tellArchived(r.value.archived);
    void ctx.loadChatsList();
  }

  /** Chats out of a project count in the limit again: the oldest ones are archived, never deleted. */
  function tellArchived(count: number): void {
    ctx.showToast(t("projects:archived", { count }), "info", { duration: 8000 });
  }

  async function assign(chatId: string, id: number | null): Promise<number | null> {
    const r = await http.request(
      `/api/saved/chats/${encodeURIComponent(chatId)}/project`,
      { method: "PUT" },
      { json: { project_id: id }, schema: projectLeftSchema },
    );
    if (r.type !== "ok") {
      report(r);
      return null;
    }
    forgetChat(chatId);
    const row = chats().find((c) => c.id === chatId);
    if (row) row.project_id = id;
    if (currentChatId.value === chatId) chatProject.value = id;
    return r.value.archived;
  }

  async function moveChat(chatId: string, target: MoveTarget): Promise<void> {
    const from = projectOf(chatId);
    const to = target === "none" ? null : target === "new" ? (await createProject())?.id : target;
    if (to === undefined || to === from) return;
    const archived = await assign(chatId, to);
    if (archived === null) return;
    if (archived) {
      tellArchived(archived);
      void ctx.loadChatsList();
      return;
    }
    ctx.showToast(
      to === null ? t("projects:moved_out") : t("projects:moved", { name: projectName(to) }),
      "success",
      { duration: 6000, actionLabel: t("common:actions.undo"), onAction: () => void assign(chatId, from) },
    );
  }

  function resetProjects(): void {
    projects.value = [];
    projectDrafts.value = {};
    memories.clear();
    openProject.value = null;
    chatProject.value = null;
  }

  /** New chat asked from a project: the only one that starts in a project by itself. */
  function startProjectChat(id: number): void {
    ctx.startNewChat();
    chatProject.value = id;
  }

  return {
    projects,
    chatProject,
    openProject,
    projectDrafts,
    projectChats,
    projectName,
    projectOf,
    loadProjects,
    openProjectsPage,
    closeProject,
    leaveProjectsPage,
    createProject,
    draftProject,
    saveProject,
    projectMemory,
    projectFolderItems,
    setProjectFolder,
    openProjectFolder,
    deleteProject,
    moveChat,
    startProjectChat,
    resetProjects,
  };
}

export type ProjectsSurface = ReturnType<typeof createProjects>;

/** Root keys the projects components read besides the module. */
interface ProjectsRoot {
  readonly currentView: string;
  readonly settings: { memory_enabled?: boolean; enable_editor?: boolean };
  openSettingsTab(tab: string): unknown;
  loadChat(id: string): unknown;
  openContextMenu(e: Event, type: string, item: { id: string; title: string }): unknown;
}

export type ProjectsDomain = ShallowUnwrapRef<ProjectsSurface> & ProjectsRoot;

export const PROJECTS_KEY: InjectionKey<ProjectsDomain> = Symbol("elpis:projects");

/** The projects domain, or `null` where the page provides none. */
export function useProjects(): ProjectsDomain | null {
  return inject(PROJECTS_KEY, null);
}
