// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/turns.ts — work done one at a time under a name; this host alone makes previews, so nothing is locked on disk. */
import { inTurn as takeTurn } from "@elpis/common";
import type { Places } from "@elpis/common";

const turns = new Map<string, Places>();
export const isHeld = (name: string): boolean => turns.has(name);
/** Something is being done to the preview of this key. */
export const isBusy = (key: string): boolean => [...turns.keys()].some((name) => name.includes(key));

/** Does `work` once what was asked before under this name is over. */
export const inTurn = <T>(name: string, work: () => Promise<T>): Promise<T> => takeTurn(turns, name, work);
