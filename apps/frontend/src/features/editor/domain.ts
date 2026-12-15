// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/domain.ts — editor domain injected into its SFC components: the `setupEditor` surface and the root keys its templates read. */
import { inject, onMounted, provide } from "vue";
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { log } from "../../platform/log";
import type { EditorSurface } from "./editor";
import type { EditorUi } from "./interface";
import type { EditorSettings } from "./instances";

interface ImportProgress {
  active: boolean;
  phase: string;
  pct: number;
  files_done: number;
  total_files: number;
  current_file: string;
  skipped: number;
}

interface GitConnector {
  id: string | number;
  host: string;
  /** `""`: the whole host; path of an organization or a repo; `null`: no scope (inactive). */
  path: string | null;
  label?: string;
  has_token?: boolean;
  to_verify?: boolean;
  [key: string]: unknown;
}

/** Root keys (settings, chat) read by the editor templates. */
interface EditorRoot {
  settings: EditorSettings;
  uploadProgress: ImportProgress;
  explorerDragOver: boolean;
  onExplorerDragOver(): void;
  onExplorerDragLeave(): void;
  handleExplorerDrop(ev: DragEvent): unknown;
  cancelSandboxUpload(): unknown;
  openContextMenu(ev: MouseEvent | KeyboardEvent, type: string, item: unknown): void;
  openSettingsTab(tab: string): unknown;
  renderMarkdown(source: string): string;
  gitConnectors: GitConnector[];
  loadGitConnectors(): unknown;
  persistEditorUi(value: EditorUi): Promise<void>;
}

/** Surface seen by the templates: refs unwrapped, internal functions (`_…`) removed. */
export type EditorDomain = ShallowUnwrapRef<Omit<EditorSurface, `_${string}`>> & EditorRoot;

export const EDITOR_KEY: InjectionKey<EditorDomain> = Symbol("elpis:editeur");

/** Root keys, checked complete at compile time; `showEditor` stands for the `setupEditor` surface. */
const KEYS: Readonly<Record<keyof EditorRoot | "showEditor", true>> = {
  settings: true,
  uploadProgress: true,
  explorerDragOver: true,
  onExplorerDragOver: true,
  onExplorerDragLeave: true,
  handleExplorerDrop: true,
  cancelSandboxUpload: true,
  openContextMenu: true,
  openSettingsTab: true,
  renderMarkdown: true,
  gitConnectors: true,
  loadGitConnectors: true,
  persistEditorUi: true,
  showEditor: true,
};

/** Reads the domain provided by an ancestor; its absence is a mount error. */
export function useEditorDomain(): EditorDomain {
  const value = inject(EDITOR_KEY, null);
  if (value === null) throw new Error("editor domain not provided");
  return value;
}

export function missingEditorKeys(root: object): string[] {
  return Object.keys(KEYS).filter((k) => !(k in root));
}

/** Provides the domain from the root component; call it in its `setup`. */
export function provideEditorDomain(root: object): void {
  provide(EDITOR_KEY, root as EditorDomain);
  onMounted(() => {
    const missing = missingEditorKeys(root);
    if (missing.length) log.warn(`[editor] domain: missing from the root: ${missing.join(", ")}`);
  });
}
