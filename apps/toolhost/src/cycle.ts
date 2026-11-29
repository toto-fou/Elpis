// SPDX-License-Identifier: MIT
/** apps/toolhost/src/cycle.ts — startup and shutdown of the tool host process (the shared CycleDeVie of @elpis/http, without modes). */
export { CycleDeVie } from "@elpis/http";

/** Arrêt gracieux : `TimeoutStopSec` de l'unité systemd de l'hôte (20 s), moins une marge. */
export const DELAI_ARRET_MS = 15_000;
