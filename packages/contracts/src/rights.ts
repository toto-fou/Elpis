// SPDX-License-Identifier: MIT
/** packages/contracts/src/rights.ts — what an account may do: the rule of each right, its own, those of its groups and that of everyone, and what they give together; the core applies it, the console shows it. */
import { z } from "zod";

/** In a right that names several things, all of them, those added later included. */
export const EVERY = "*";
/** Holder of the rules that apply without any other; a group is `group:<id>`, an account `user:<id>`. */
export const EVERYONE = "everyone";

const names = z.array(z.string().trim().min(1).max(200)).max(200);
const kinds = {
  /** Inference servers: `builtin`, `conn:<id>`. */
  engines: names,
  /** Loading and unloading the models. */
  manage_models: z.boolean(),
  images: z.boolean(),
  routines: z.boolean(),
  /** Network profile of the sandbox; empty: the account chooses. */
  network: z.string().trim().max(100),
  /** Megabytes of the sandbox; 0: no limit. */
  disk: z.int().min(0),
  /** Machines the assistant drives. */
  machines: names,
  model_choice: z.boolean(),
  /** Providers the account may add with its own key. */
  own_keys: names,
  office: z.boolean(),
};
type Kinds = typeof kinds;

export const rightsSchema = z.object(kinds);
export type Rights = z.infer<typeof rightsSchema>;
export type Right = keyof Rights;
export type Rules = Partial<Rights>;
export const RIGHTS = Object.keys(kinds) as Right[];

/** Rules to change; `null` takes one away. */
export const rulesChangeSchema = z.strictObject(
  Object.fromEntries(Object.entries(kinds).map(([right, kind]) => [right, kind.nullable().optional()])) as {
    [R in Right]: z.ZodOptional<z.ZodNullable<Kinds[R]>>;
  },
);
export type RulesChange = z.infer<typeof rulesChangeSchema>;

/** A list of names covers one, by itself or because it covers them all. */
export const covers = (list: readonly string[], name: string): boolean =>
  list.includes(EVERY) || list.includes(name);

/** What administrators have whatever the rules say. */
const ADMIN: Rules = {
  engines: [EVERY],
  manage_models: true,
  images: true,
  routines: true,
  machines: [EVERY],
  model_choice: true,
  own_keys: [EVERY],
  office: true,
};

/** The rules that reach an account. */
export interface AccountRules {
  readonly admin: boolean;
  readonly own: Rules;
  readonly groups: readonly Rules[];
  readonly everyone: Rights;
}
/** Where the value of a right comes from. */
export type RightSource = "admin" | "user" | "group" | "everyone";

/** Every rule by its holder; those of everyone say it all. */
export type RulesByHolder = Record<string, Rules> & { [EVERYONE]: Rights };

/** The rules that reach an account, out of all of them. */
export const rulesOf = (
  all: RulesByHolder,
  account: { id: number; is_admin: number | null; group_ids: readonly number[] },
): AccountRules => ({
  admin: account.is_admin === 1,
  own: all[`user:${account.id}`] ?? {},
  groups: account.group_ids.map((id) => all[`group:${id}`] ?? {}),
  everyone: all[EVERYONE],
});

type Value = Rights[Right];
/** The most open of the values several groups give; `networks`: ids of the network profiles, the most open first. */
function widest(values: readonly Value[], networks: readonly string[]): Value {
  const [first = ""] = values;
  if (typeof first === "boolean") return values.includes(true);
  if (typeof first === "number") return values.includes(0) ? 0 : Math.max(...(values as number[]));
  if (typeof first === "string") return ["", ...networks].find((id) => values.includes(id)) ?? first;
  const all = [...new Set((values as string[][]).flat())];
  return all.includes(EVERY) ? [EVERY] : all;
}

/** What an account gets of a right: its own rule, else the most open of its groups, else that of everyone. An administrator has every right, chooses its network and follows the rules for its disk. */
export function resolveRight<R extends Right>(
  right: R,
  { admin, own, groups, everyone }: AccountRules,
  networks: readonly string[] = [],
): { readonly value: Rights[R]; readonly source: RightSource } {
  const said = (source: RightSource, value: Value | undefined) => ({ source, value: value as Rights[R] });
  if (admin && ADMIN[right] !== undefined) return said("admin", ADMIN[right]);
  if (own[right] !== undefined) return said("user", own[right]);
  if (admin && right === "network") return said("admin", "");
  const given = groups.map((rules) => rules[right]).filter((value) => value !== undefined);
  return given.length ? said("group", widest(given, networks)) : said("everyone", everyone[right]);
}
