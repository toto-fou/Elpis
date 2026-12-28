// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/address.ts — address of each page of the application: `/`, `/chat/<id>`, `/projects/<id>`, `/routines`, `/studio`, `/agents`; the address kept while an outside sign-in leaves the page. */
import { APP_PAGES } from "@elpis/contracts";

import { log } from "./log";

const RETURN_KEY = "elpis:return-address";
const CHAT = /^\/chat\/([\w-]+)$/;
const PAGE = new RegExp(`^/(${APP_PAGES.join("|")})$`);
const PROJECT = /^\/projects\/([\w-]+)$/;

export interface Address {
  /** Value of `currentView`. */
  readonly view: string;
  readonly chat: string | null;
  readonly project: string | null;
}

export const HOME: Address = { view: "chat", chat: null, project: null };

/** What a path opens; an unknown one is the new chat. */
export function readAddress(path: string): Address {
  const chat = CHAT.exec(path)?.[1];
  if (chat) return { ...HOME, chat };
  const project = PROJECT.exec(path)?.[1];
  if (project) return { view: "projects", chat: null, project };
  return { ...HOME, view: PAGE.exec(path)?.[1] ?? "chat" };
}

export function addressPath(a: Address): string {
  if (a.view === "chat") return a.chat === null ? "/" : `/chat/${a.chat}`;
  return a.view === "projects" && a.project !== null ? `/projects/${a.project}` : `/${a.view}`;
}

/** Before an outside sign-in, which comes back to `/`: the page asked for, in this tab only. */
export function keepReturnAddress(path: string): void {
  try {
    // A failed sign-in comes back to `/`: the page asked for first is still the one wanted.
    if (addressPath(readAddress(path)) !== "/") sessionStorage.setItem(RETURN_KEY, path);
  } catch (err) {
    log.debug("[address] return address not kept", err);
  }
}

/** The address kept before the sign-in, once. */
export function takeReturnAddress(): string {
  try {
    const path = sessionStorage.getItem(RETURN_KEY) ?? "/";
    sessionStorage.removeItem(RETURN_KEY);
    return path;
  } catch (err) {
    log.debug("[address] return address not read", err);
    return "/";
  }
}
