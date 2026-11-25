// SPDX-License-Identifier: MIT
/** apps/core/src/core-module.ts — a feature of the core as one object: what it wires at boot, which extensions and route families it mounts, and the context it receives. */
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import type { Base } from "@elpis/db";

import type { Extension } from "./app";
import type { CycleDeVie } from "./cycle";
import type { Evenements } from "./evenements";
import type { ServiceJobs } from "./jobs/service";
import type { Journal } from "./journal";
import type { ModeApp } from "./mode";
import type { Relais } from "./relais";
import type { Famille } from "./routes";
import type { Planificateur } from "./routines/planificateur";
import type { OptionsSortant } from "./identite/sortant";
import type { lecteurActifs } from "./identite/fraicheur";

export interface OptionsComposition {
  /** Process lifecycle: stopping streams, main fingerprint, relay closing; absent, a lifecycle that never starts. */
  readonly cycle?: CycleDeVie;
  /** Resolution, judge and authorities of the SSO outbound client; tests slip in a fake provider. */
  readonly sortantOidc?: OptionsSortant;
}

/** Boot milestones of the base, in order: a module wires "after X" when the base has just finished X. */
export const WIRE_STAGES = ["auth", "scheduler", "relay", "bus", "jobs"] as const;
export type WireStage = (typeof WIRE_STAGES)[number];

/** Typed key of a per-composition memoised object (see `CoreContext.memo`). */
export interface MemoKey<T> {
  readonly id: symbol;
  readonly phantom?: T;
}

export function memoKey<T>(name: string): MemoKey<T> {
  return { id: Symbol(name) };
}

/** Everything a module may use; the fields built by the base late in the boot throw when read before their stage. */
export interface CoreContext {
  readonly mode: ModeApp;
  readonly base: Base;
  readonly journal: Journal;
  readonly racine: string;
  readonly auth: DependancesAuth & DependancesJetons;
  readonly cycle: CycleDeVie;
  readonly options: OptionsComposition;
  readonly localReserveAuxAdmins: () => boolean;
  readonly fournisseursActifs: ReturnType<typeof lecteurActifs>;
  /** Available from the "scheduler" stage. */
  readonly planificateur: Planificateur;
  /** Available from the "relay" stage; only main has one. */
  readonly relais: Relais | undefined;
  /** Available from the "bus" stage. */
  readonly evenements: Evenements;
  /** Available from the "jobs" stage; only main has one. */
  readonly jobs: ServiceJobs | null;
  /** One instance per composition, built on first use: lets the wiring and the routes of a feature share an object. */
  memo<T>(key: MemoKey<T>, make: () => T): T;
}

export interface CoreModule {
  readonly name: string;
  /** Process modes that load the module (wiring and mounting); absent, all of them. */
  readonly modes?: readonly ModeApp[];
  /** Boot wiring, run when the base reaches the stage; modules run in the order of `modules.ts`. */
  readonly wire?: Readonly<Partial<Record<WireStage, (ctx: CoreContext) => void | Promise<void>>>>;
  /** Extensions installed before the routes, after the base ones. */
  readonly extensions?: (ctx: CoreContext) => readonly Extension[];
  readonly routes?: (ctx: CoreContext) => Famille | readonly Famille[];
}

function loaded(modules: readonly CoreModule[], mode: ModeApp): readonly CoreModule[] {
  return modules.filter((m) => m.modes === undefined || m.modes.includes(mode));
}

export async function wireModules(
  modules: readonly CoreModule[],
  ctx: CoreContext,
  stage: WireStage,
): Promise<void> {
  for (const m of loaded(modules, ctx.mode)) await m.wire?.[stage]?.(ctx);
}

export function moduleExtensions(modules: readonly CoreModule[], ctx: CoreContext): Extension[] {
  return loaded(modules, ctx.mode).flatMap((m) => m.extensions?.(ctx) ?? []);
}

export function moduleRoutes(modules: readonly CoreModule[], ctx: CoreContext): Famille[] {
  return loaded(modules, ctx.mode).flatMap((m) => {
    const r = m.routes?.(ctx);
    return r === undefined ? [] : Array.isArray(r) ? [...r] : [r as Famille];
  });
}

/** The jobs service of a main-only module: its absence in main is a boot defect, never an empty default. */
export function jobsOf(ctx: CoreContext): ServiceJobs {
  if (ctx.jobs === null) throw new Error(`jobs service missing in mode ${ctx.mode}`);
  return ctx.jobs;
}
