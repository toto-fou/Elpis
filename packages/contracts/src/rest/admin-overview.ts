// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-overview.ts — console: home page, state of the restart, recent logs. */
import { z } from "zod";

import { horodatage } from "./commun";

const consoleAlertSchema = z.object({
  id: z.string(),
  level: z.enum(["info", "warn", "danger"]),
  title: z.string(),
  detail: z.string(),
  /** Page that handles it; empty for the restart. */
  page: z.string(),
  /** Settings that wait for a restart (alert `restart`). */
  paths: z.array(z.string()).optional(),
});
const consoleServiceSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** Its address, without the path. */
  target: z.string(),
  /** `unknown`: nothing to measure, or no answer in time. */
  state: z.enum(["ok", "warn", "down", "off", "unknown"]),
  /** How it is doing, in a few words. */
  detail: z.string(),
  page: z.string(),
});

/** `setup`: what is done of the first steps, `null` once somebody has talked to the assistant or nothing is left to do. */
export const overviewSchema = z.object({
  generated_at: horodatage,
  alerts: z.array(consoleAlertSchema),
  services: z.array(consoleServiceSchema),
  backup: z.object({ at: horodatage.nullable() }),
  setup: z
    .object({
      engine: z.boolean(),
      https: z.boolean(),
      passwords: z.boolean(),
      accounts: z.boolean(),
      backup: z.boolean(),
    })
    .nullable(),
  restart: z.object({ pending: z.array(z.string()) }),
});
export type Overview = z.infer<typeof overviewSchema>;

/** `paths`: settings read once at startup; `pending`: those changed since. */
export const restartStatusSchema = z.object({
  paths: z.array(z.string()),
  pending: z.array(z.string()),
});

/** `events`: lines of the shared log, whose fields are free (`ts`, `service`, `level`, `category`…). */
export const recentLogsSchema = z.object({
  logs: z.array(z.object({ id: horodatage, message: z.string(), level: z.string() })),
  events: z.array(z.looseObject({})),
  available_services: z.array(z.string()),
  available_levels: z.array(z.string()),
  available_categories: z.array(z.string()),
});
