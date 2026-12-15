// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/more-pages-menu.ts — "More" submenu of the side panel: secondary pages (image Library, Studio, Agents) per account rights, and its position to the right of the panel. */
import type { TextKey } from "../../../platform/i18n";

/** Page listed under "More". */
export interface MorePage {
  readonly view: "bibliotheque" | "studio" | "agents";
  readonly label: TextKey;
  readonly title: TextKey;
  readonly icon: string;
}

/** Rights that show a submenu page. */
interface MoreRights {
  /** Image generation available: the Library opens the account's image gallery. */
  readonly images: boolean;
  /** Sub-agents allowed on the instance (`features.agents`). */
  readonly agents: boolean;
}

/** The submenu pages, in display order. */
export const MORE_PAGES: readonly MorePage[] = [
  {
    view: "bibliotheque",
    label: "chat:page.more_pages.library",
    title: "chat:page.more_pages.library_title",
    icon: "ph-images",
  },
  {
    view: "studio",
    label: "chat:page.more_pages.studio",
    title: "chat:page.more_pages.studio_title",
    icon: "ph-bounding-box",
  },
  {
    view: "agents",
    label: "chat:page.more_pages.agents",
    title: "chat:page.more_pages.agents_title",
    icon: "ph-robot",
  },
];

/** Pages visible for this account: Library with images, Agents if sub-agents are allowed, Studio always. */
export function morePages(d: MoreRights): MorePage[] {
  const visible: Record<MorePage["view"], boolean> = {
    bibliotheque: d.images,
    studio: true,
    agents: d.agents,
  };
  return MORE_PAGES.filter((p) => visible[p.view]);
}

/** Submenu page shown right now, or null. */
export function activeMorePage(view: string, pages: readonly MorePage[]): MorePage | null {
  return pages.find((p) => p.view === view) ?? null;
}

/** Submenu position: right of the panel, first entry aligned on the trigger, kept inside the window. */
export function moreMenuPosition(
  triggerTop: number,
  panelEdge: number,
  menuHeight: number,
  windowHeight: number,
): { left: number; top: number } {
  const top = Math.max(8, Math.min(triggerTop - 5, windowHeight - menuHeight - 8));
  return { left: panelEdge + 6, top };
}

/** Submenu position for this trigger: right edge of the panel that contains it, window height. */
export function placeMoreMenu(trigger: HTMLElement, menuHeight: number): { left: number; top: number } {
  const r = trigger.getBoundingClientRect();
  const edge = trigger.closest("aside")?.getBoundingClientRect().right ?? r.right;
  return moreMenuPosition(r.top, edge, menuHeight, window.innerHeight);
}

/** Listens for pointer down (capture) and window resize; returns the function that removes the listeners. */
export function listenForClose(onPointer: (e: Event) => void, onResize: () => void): () => void {
  document.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("resize", onResize);
  return () => {
    document.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("resize", onResize);
  };
}

/** True if focus is lost (on the page body or nowhere). */
export function isFocusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}
