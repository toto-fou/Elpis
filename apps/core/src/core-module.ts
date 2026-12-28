// SPDX-License-Identifier: MIT
/** apps/core/src/core-module.ts — a feature of the core as one object: what it wires at boot, which extensions and route families it mounts, and the context it receives. */
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import type { Base } from "@elpis/db";

import type { Extension } from "./app";
import type { CycleDeVie } from "./cycle";
import type { Evenements } from "./events";
import type { OutboundOptions } from "./identity/outbound";
import type { lecteurActifs } from "./identity/fraicheur";
import type { ServiceJobs } from "./jobs/service";
import type { Journal } from "./journal";
import type { ModeApp } from "./mode";
import type { Famille } from "./routes";

export interface OptionsComposition {
  /** Process lifecycle: stopping streams, main fingerprint, relay closing; absent, a lifecycle that never starts. */
  readonly cycle?: CycleDeVie;
  /** Resolution, judge and authorities of the SSO outbound client; tests slip in a fake provider. */
  readonly oidcOutbound?: OutboundOptions;
  /** Modules to compose; absent, those of the process (`modules-main.ts`, `modules-admin.ts`). */
  readonly modules?: readonly CoreModule[];
}

/** Boot stages, in order; the base builds the event bus just before "bus". */
export type WireStage = "auth" | "scheduler" | "relay" | "bus" | "jobs";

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
  /** Main only: closes the relayed terminals of an account (`null`: all of them), of one session with `sid`; number closed. */
  readonly closeTerminals?: (uid: number | null, sid?: string) => number;
}

/** Everything a module may use. */
export interface CoreContext {
  readonly mode: ModeApp;
  readonly base: Base;
  readonly journal: Journal;
  readonly auth: DependancesAuth & DependancesJetons;
  readonly cycle: CycleDeVie;
  readonly isLocalLoginAdminsOnly: () => boolean;
  readonly activeProviders: ReturnType<typeof lecteurActifs>;
  /** Available from the "bus" stage; throws before. */
  readonly events: Evenements;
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
  /** Boot wiring, run synchronously when the base reaches the stage; modules run in the order of their list. */
  readonly wire?: Readonly<Partial<Record<WireStage, (ctx: CoreContext) => void>>>;
  /** Contribution to the event bus, read before the bus is built. */
  readonly busHooks?: (ctx: CoreContext) => BusHooks;
  /** Extensions installed before the routes, after the base ones. */
  readonly extensions?: (ctx: CoreContext) => readonly Extension[];
  readonly routes?: (ctx: CoreContext) => Famille | readonly Famille[];
  /** Cuts what the account does in this feature (turns, runs, tasks); the number of executions stopped. */
  readonly stopAccount?: (ctx: CoreContext, uid: number) => number;
}

/** The background jobs of the conversations, published by the chat process alone. */
export const JOBS = memoKey<ServiceJobs>("jobs");

/** Refuses a module list whose members cannot be told apart. */
export function validateModules(modules: readonly CoreModule[]): void {
  const names = new Set<string>();
  for (const m of modules) {
    if (names.has(m.name)) throw new Error(`core module '${m.name}' is listed twice`);
    names.add(m.name);
  }
}

export function wireModules(modules: readonly CoreModule[], ctx: CoreContext, stage: WireStage): void {
  for (const m of modules) {
    try {
      m.wire?.[stage]?.(ctx);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      throw new Error(`${m.name} at ${stage}: ${message}`, { cause: e });
    }
  }
}

/** Hooks of every module merged; two modules giving the same hook is a defect. */
export function moduleBusHooks(modules: readonly CoreModule[], ctx: CoreContext): BusHooks {
  const merged: { -readonly [K in keyof BusHooks]: BusHooks[K] } = {};
  for (const m of modules) {
    const hooks = m.busHooks?.(ctx) ?? {};
    for (const key of Object.keys(hooks) as (keyof BusHooks)[]) {
      if (merged[key] !== undefined) throw new Error(`bus hook '${key}' given twice (module '${m.name}')`);
      Object.assign(merged, { [key]: hooks[key] });
    }
  }
  return merged;
}

export function moduleExtensions(modules: readonly CoreModule[], ctx: CoreContext): Extension[] {
  return modules.flatMap((m) => m.extensions?.(ctx) ?? []);
}

export function moduleRoutes(modules: readonly CoreModule[], ctx: CoreContext): Famille[] {
  return modules.flatMap((m) => {
    const r = m.routes?.(ctx);
    return r === undefined ? [] : Array.isArray(r) ? [...r] : [r as Famille];
  });
}

/** Executions cut for the account, summed over the modules in order. */
export function stopAccountEverywhere(modules: readonly CoreModule[], ctx: CoreContext, uid: number): number {
  let stopped = 0;
  for (const m of modules) stopped += m.stopAccount?.(ctx, uid) ?? 0;
  return stopped;
}
