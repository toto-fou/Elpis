// SPDX-License-Identifier: MIT
/** apps/core/src/core-module.ts — a feature of the core as one object: what it wires at boot, which extensions and route families it mounts, and the context it receives. */
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import type { Base } from "@elpis/db";

import type { Extension } from "./app";
import type { CycleDeVie } from "./cycle";
import type { Evenements } from "./evenements";
import type { OptionsSortant } from "./identite/sortant";
import type { lecteurActifs } from "./identite/fraicheur";
import type { ServiceJobs } from "./jobs/service";
import type { Journal } from "./journal";
import type { ModeApp } from "./mode";
import type { Relais } from "./relais";
import type { Famille } from "./routes";
import type { Planificateur } from "./routines/planificateur";

export interface OptionsComposition {
  /** Process lifecycle: stopping streams, main fingerprint, relay closing; absent, a lifecycle that never starts. */
  readonly cycle?: CycleDeVie;
  /** Resolution, judge and authorities of the SSO outbound client; tests slip in a fake provider. */
  readonly sortantOidc?: OptionsSortant;
  /** Modules to compose; absent, the core modules of `modules.ts`. */
  readonly modules?: readonly CoreModule[];
}

/** Boot milestones of the base, in order: a module wires "after X" when the base has just finished X. */
export const WIRE_STAGES = ["auth", "scheduler", "relay", "bus", "jobs"] as const;
export type WireStage = (typeof WIRE_STAGES)[number];

/** Typed key of a per-composition object (see `CoreContext.memo` and `CoreContext.provide`). */
export interface MemoKey<T> {
  readonly id: symbol;
  readonly phantom?: T;
}

export function memoKey<T>(name: string): MemoKey<T> {
  return { id: Symbol(name) };
}

/** What a module contributes to the event bus before it is built. */
export interface BusHooks {
  readonly canSeeModels?: (uid: number) => boolean;
  /** Main only: opening of a system-events stream or of the admin channel. */
  readonly onStreamOpen?: () => void;
  /** Main only: refresh of the model status a staff stream reads. */
  readonly onModelsRefresh?: () => void;
}

/** Everything a module may use; the fields built by the base late in the boot throw when read before their stage. */
export interface CoreContext {
  readonly mode: ModeApp;
  readonly base: Base;
  readonly journal: Journal;
  readonly root: string;
  readonly auth: DependancesAuth & DependancesJetons;
  readonly cycle: CycleDeVie;
  readonly isLocalLoginAdminsOnly: () => boolean;
  readonly activeProviders: ReturnType<typeof lecteurActifs>;
  /** Available from the "scheduler" stage. */
  readonly scheduler: Planificateur;
  /** Available from the "relay" stage; only main has one. */
  readonly relay: Relais | undefined;
  /** Available from the "bus" stage. */
  readonly events: Evenements;
  /** Available from the "jobs" stage; only main has one. */
  readonly jobs: ServiceJobs | null;
  /** One instance per composition, built on first use: only for objects whose construction has no side effect. */
  memo<T>(key: MemoKey<T>, make: () => T): T;
  /** Publishes an object built by a wiring step, once per key. */
  provide<T>(key: MemoKey<T>, value: T): void;
  /** The object a wiring step published; throws when it has not run. */
  require<T>(key: MemoKey<T>): T;
  /** The optional object a caller of the composition published, or undefined. */
  find<T>(key: MemoKey<T>): T | undefined;
}

export interface CoreModule {
  readonly name: string;
  /** Process modes that load the module (wiring and mounting); absent, all of them. */
  readonly modes?: readonly ModeApp[];
  /** Boot wiring, run synchronously when the base reaches the stage; modules run in the order of `modules.ts`. */
  readonly wire?: Readonly<Partial<Record<WireStage, (ctx: CoreContext) => void>>>;
  /** Contribution to the event bus, read before the bus is built. */
  readonly busHooks?: (ctx: CoreContext) => BusHooks;
  /** Extensions installed before the routes, after the base ones. */
  readonly extensions?: (ctx: CoreContext) => readonly Extension[];
  readonly routes?: (ctx: CoreContext) => Famille | readonly Famille[];
  /** Cuts what the account does in this feature (turns, runs, tasks); the number of executions stopped. */
  readonly stopAccount?: (ctx: CoreContext, uid: number) => number;
}

function loaded(modules: readonly CoreModule[], mode: ModeApp): readonly CoreModule[] {
  return modules.filter((m) => m.modes === undefined || m.modes.includes(mode));
}

/** Refuses a module list that cannot be told apart or that no mode would load. */
export function validateModules(modules: readonly CoreModule[]): void {
  const names = new Set<string>();
  for (const m of modules) {
    if (names.has(m.name)) throw new Error(`core module '${m.name}' is listed twice`);
    names.add(m.name);
    if (m.modes !== undefined && m.modes.length === 0)
      throw new Error(`core module '${m.name}' has an empty modes list`);
  }
}

export function wireModules(modules: readonly CoreModule[], ctx: CoreContext, stage: WireStage): void {
  for (const m of loaded(modules, ctx.mode)) {
    try {
      m.wire?.[stage]?.(ctx);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      throw new Error(`${m.name} at ${stage}: ${message}`, { cause: e });
    }
  }
}

/** Hooks of every loaded module merged; two modules giving the same hook is a defect. */
export function moduleBusHooks(modules: readonly CoreModule[], ctx: CoreContext): BusHooks {
  const merged: { -readonly [K in keyof BusHooks]: BusHooks[K] } = {};
  for (const m of loaded(modules, ctx.mode)) {
    const hooks = m.busHooks?.(ctx) ?? {};
    for (const key of Object.keys(hooks) as (keyof BusHooks)[]) {
      if (merged[key] !== undefined) throw new Error(`bus hook '${key}' given twice (module '${m.name}')`);
      Object.assign(merged, { [key]: hooks[key] });
    }
  }
  return merged;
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

/** Executions cut for the account, summed over the modules in order. */
export function stopAccountEverywhere(modules: readonly CoreModule[], ctx: CoreContext, uid: number): number {
  let stopped = 0;
  for (const m of loaded(modules, ctx.mode)) stopped += m.stopAccount?.(ctx, uid) ?? 0;
  return stopped;
}

/** The jobs service of a main-only module: its absence in main is a boot defect, never an empty default. */
export function jobsOf(ctx: CoreContext): ServiceJobs {
  if (ctx.jobs === null) throw new Error(`jobs service missing in mode ${ctx.mode}`);
  return ctx.jobs;
}
