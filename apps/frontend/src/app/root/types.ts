// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/types.ts — modules of the chat page (typed surfaces). */
import type { setupAuth } from "../../features/auth/auth";
import type { setupChat } from "../../features/chat/core/chat";
import type { AxWindow } from "../../features/chat/modals/ax-memory";
import type { EditorSurface } from "../../features/editor/editor";
import type { MascotSurface } from "../../features/mascot/mascot";
import type { ProjectsSurface } from "../../features/projects/projects";
import type { SettingsSurface } from "../../features/settings/settings";
import type { RoutinesSurface } from "../../features/routines/routines";
import type { SkillsSurface } from "../../features/skills/skills";
import type { StudioSurface } from "../../features/studio/studio";

type ModuleAuth = ReturnType<typeof setupAuth>;
type ModuleChat = ReturnType<typeof setupChat>;

/** Modules of the chat page: null when their mounting failed. */
export interface Modules {
  auth: ModuleAuth | null;
  chat: ModuleChat | null;
  editor: EditorSurface | null;
  ax: AxWindow | null;
  settings: SettingsSurface | null;
  skills: SkillsSurface | null;
  routines: RoutinesSurface | null;
  studio: StudioSurface | null;
  mascot: MascotSurface | null;
  projects: ProjectsSurface | null;
}
