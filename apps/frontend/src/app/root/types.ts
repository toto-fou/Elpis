// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/types.ts — modules mounted by the root (typed surfaces), present or not depending on the page. */
import type { setupAuth } from "../../features/auth/auth";
import type { setupChat } from "../../features/chat/core/chat";
import type { SurfaceAdmin } from "../../features/admin/console";
import type { setupAdminRuns } from "../../features/admin/runs";
import type { setupAdminSkins } from "../../features/admin/skins";
import type { EditorSurface } from "../../features/editor/editor";
import type { MascotSurface } from "../../features/mascot/mascot";
import type { SettingsSurface } from "../../features/settings/settings";
import type { RoutinesSurface } from "../../features/routines/routines";
import type { SkillsSurface } from "../../features/skills/skills";
import type { StudioAutomationSurface } from "../../features/studio/automation";
import type { StudioChatSurface } from "../../features/studio/mini-chat";
import type { StudioMenuSurface } from "../../features/studio/menu";

type ModuleAuth = ReturnType<typeof setupAuth>;
type ModuleChat = ReturnType<typeof setupChat>;
type ModuleSkinsAdmin = ReturnType<typeof setupAdminSkins>;
type ModuleExecutions = ReturnType<typeof setupAdminRuns>;

/** The page's modules: null when the page does not mount them (console) or their mounting failed. */
export interface Modules {
  auth: ModuleAuth | null;
  chat: ModuleChat | null;
  editor: EditorSurface | null;
  admin: SurfaceAdmin | null;
  adminSkins: ModuleSkinsAdmin | null;
  adminRuns: ModuleExecutions | null;
  settings: SettingsSurface | null;
  skills: SkillsSurface | null;
  routines: RoutinesSurface | null;
  studio: StudioMenuSurface | null;
  studioChat: StudioChatSurface | null;
  studioAuto: StudioAutomationSurface | null;
  mascot: MascotSurface | null;
}
