// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/domain.ts — editor domain injected into its SFC components: the `setupEditor` surface and the root keys its templates read. */
import type { GitConnector } from "@elpis/contracts";
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { useDomain } from "../../utils/domain";
import type { EditorSurface } from "./editor";
import type { EditorUi } from "./interface";
import type { EditorSettings } from "./instances";
import type { ImportProgress } from "./sandbox-import";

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

/** Reads the domain provided by an ancestor; its absence is a mount error. */
export const useEditorDomain = (): EditorDomain => useDomain(EDITOR_KEY);
