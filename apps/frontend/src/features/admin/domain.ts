// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/domain.ts — console domain injected into its SFC components: surfaces of `setupAdmin`, of the skins and of the runs, and the keys of the legacy root (app.js) that their templates read. */
import { inject, onMounted, provide } from "vue";
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { log } from "../../platform/log";
import type { AppSettings } from "../settings/types";
import type { SurfaceAdmin } from "./console";
import type { setupAdminRuns } from "./runs";
import type { SettingsSurface } from "../settings/settings";
import type { setupAdminSkins } from "./skins";

/** Root keys (app.js, auth, chat, settings) read by the console templates. */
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
  showRunDetails(runId: number | string, ids: (number | string)[], options?: { admin?: boolean }): unknown;
  appIconPresets: readonly string[];
}

type Surface<T> = ShallowUnwrapRef<Omit<T, `_${string}`>>;

export type AdminDomain = Surface<SurfaceAdmin> &
  Surface<ReturnType<typeof setupAdminSkins>> &
  Surface<ReturnType<typeof setupAdminRuns>> &
  Surface<SettingsSurface> &
  AdminRoot;

export const ADMIN_KEY: InjectionKey<AdminDomain> = Symbol("elpis:admin");

/** Root keys, complete at compile time; `adminTab` vouches for the surface of `setupAdmin`. */
const KEYS: Readonly<Record<keyof AdminRoot | "adminTab", true>> = {
  user: true,
  settings: true,
  showSidebar: true,
  showNewUserModal: true,
  newUserForm: true,
  createUserAdmin: true,
  mainAppUrl: true,
  goToMainApp: true,
  logout: true,
  showRunDetails: true,
  appIconPresets: true,
  adminTab: true,
};

/** Reads the domain provided by an ancestor; its absence is a mounting error. */
export function useAdminDomain(): AdminDomain {
  const value = inject(ADMIN_KEY, null);
  if (value === null) throw new Error("admin console domain not provided");
  return value;
}

function missingAdminKeys(root: object): string[] {
  return Object.keys(KEYS).filter((k) => !(k in root));
}

/** Provides the domain from the legacy root; to call in its `setup`. */
export function provideAdminDomain(root: object): void {
  provide(ADMIN_KEY, root as AdminDomain);
  onMounted(() => {
    const missing = missingAdminKeys(root);
    if (missing.length) log.warn(`[console] domain: missing from the root: ${missing.join(", ")}`);
  });
}
