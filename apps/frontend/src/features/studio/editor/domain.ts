// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/domain.ts — what the Studio page gives the editor (REST client, main model, confirmation window, Escape), and the editor's state injected into its components. */
import { inject, provide } from "vue";
import type { InjectionKey, UnwrapNestedRefs } from "vue";

import type { HttpClient } from "../../../platform/http/client";
import type { EditBody } from "./api";
import type { ImageEditor } from "./editor";

export interface ImageEditorHost {
  readonly http: HttpClient;
  /** The model picked in the chat, which rewrites an instruction before the engine gets it. */
  mainModel(): NonNullable<EditBody["enhance"]>;
  /** The root's confirmation window; resolves `true` when confirmed. */
  openConfirm(title: string, message: string, isDanger: boolean, confirmLabel: string): Promise<boolean>;
  /** While the editor is open, the root's Escape cascade hands Escape to `handler` first; returns the release. */
  onEscape(handler: () => boolean): () => void;
}

type ImageEditorDomain = UnwrapNestedRefs<ImageEditor>;

const HOST_KEY: InjectionKey<ImageEditorHost> = Symbol("elpis:studio:editor-host");
const EDITOR_KEY: InjectionKey<ImageEditorDomain> = Symbol("elpis:studio:editor");

/** Called by the Studio page in its `setup`, before the editor mounts. */
export function provideImageEditorHost(host: ImageEditorHost): void {
  provide(HOST_KEY, host);
}

export function useImageEditorHost(): ImageEditorHost {
  const host = inject(HOST_KEY, null);
  if (host === null) throw new Error("image editor host not provided");
  return host;
}

export function provideImageEditor(editor: ImageEditorDomain): void {
  provide(EDITOR_KEY, editor);
}

export function useImageEditor(): ImageEditorDomain {
  const editor = inject(EDITOR_KEY, null);
  if (editor === null) throw new Error("image editor not provided");
  return editor;
}
