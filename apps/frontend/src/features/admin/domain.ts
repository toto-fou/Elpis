// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/domain.ts — console domain injected into its SFC components: surfaces of `setupAdmin`, of the skins, of the runs and of the account (appearance, language, help), and the keys of the page root that their templates read. */
import { inject, provide } from "vue";
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import type { createAppearance } from "../settings/appearance";
import type { createHelp } from "../settings/help";
import type { createLanguageSettings } from "../settings/language";
import type { AppSettings } from "../settings/types";
import type { SurfaceAdmin } from "./console";
import type { setupAdminRuns } from "./runs";
import type { setupAdminSkins } from "./skins";

/** Root keys read by the console templates. */
interface AdminRoot {
  user: { username: string; role?: string; avatar?: string | null; [key: string]: unknown };
  settings: AppSettings;
  showSidebar: boolean;
  showNewUserModal: boolean;
  newUserForm: { username: string; password: string; role: string };
  createUserAdmin(): unknown;
  mainAppUrl: string;
  goToMainApp(): unknown;
  logout(): unknown;
  showRunDetails(runId: string, ids: readonly string[], options?: { admin?: boolean }): unknown;
  appIconPresets: readonly string[];
}

type Surface<T> = ShallowUnwrapRef<Omit<T, `_${string}`>>;

export type AdminDomain = Surface<SurfaceAdmin> &
  Surface<ReturnType<typeof setupAdminSkins>> &
  Surface<ReturnType<typeof setupAdminRuns>> &
  Surface<ReturnType<typeof createAppearance>> &
  Surface<ReturnType<typeof createLanguageSettings>> &
  Surface<ReturnType<typeof createHelp>> &
  AdminRoot;

export const ADMIN_KEY: InjectionKey<AdminDomain> = Symbol("elpis:admin");

/** Reads the domain provided by an ancestor; its absence is a mounting error. */
export function useAdminDomain(): AdminDomain {
  const value = inject(ADMIN_KEY, null);
  if (value === null) throw new Error("admin console domain not provided");
  return value;
}

/** To call in the root's `setup`; the type of `root` proves every member the templates read is there. They mount only once `user` is set. */
export function provideAdminDomain(
  root: Omit<AdminDomain, "user"> & { user: AdminDomain["user"] | null },
): void {
  provide(ADMIN_KEY, root as AdminDomain);
}
