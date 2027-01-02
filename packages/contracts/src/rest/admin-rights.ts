// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-rights.ts — console: what everyone, each group and each account may do, and what each right can be given. */
import { z } from "zod";

import { EVERYONE, rightsSchema, rulesChangeSchema } from "../rights";

const holder = z.string().regex(/^(?:everyone|(?:group|user):[1-9][0-9]{0,8})$/u);

export const rightsViewSchema = z.object({
  /** Rules of everyone, then of the groups and the accounts that have some. */
  rules: z.object({ [EVERYONE]: rightsSchema }).catchall(rightsSchema.partial()),
  options: z.object({
    /** Inference servers: the built-in one, then the shared ones. */
    engines: z.array(z.object({ key: z.string(), label: z.string() })),
    /** Network profiles, the most open first. */
    networks: z.array(z.object({ id: z.string(), name: z.string(), mode: z.string() })),
    machines: z.array(z.string()),
    /** Providers an account may bring its own key for. */
    providers: z.array(z.object({ type: z.string(), label: z.string() })),
  }),
});
export type RightsView = z.infer<typeof rightsViewSchema>;

/** Rules to change, by holder; `null`: inherited again (for everyone, the value of a new installation). */
export const rightsChangeBodySchema = z.object({ rules: z.record(holder, rulesChangeSchema) });
export type RightsChange = z.infer<typeof rightsChangeBodySchema>["rules"];
