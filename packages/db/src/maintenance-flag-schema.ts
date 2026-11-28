// SPDX-License-Identifier: MIT
/** packages/db/src/maintenance-flag-schema.ts — the `.db_maintenance` switchover flag: `generation` (a safe non-negative integer) and `published` (the boolean true), the only two keys its readers use. */
import { warnThrottled } from "@elpis/common";
import { z } from "zod";

export interface MaintenanceFlag {
  readonly generation: number;
  readonly published: boolean;
}

const generationSchema = z.number().int().nonnegative().refine(Number.isSafeInteger);
const publishedSchema = z.literal(true);

/** The decoded flag, key by key: a key that is not written as the switchover writes it (a text or a fraction as generation, anything but `true` as published) reads as 0 and as not published, with one warning naming the key. An unreadable flag blocks no write and publishes nothing; the published generation then comes from config.json alone. */
export function parseMaintenanceFlag(raw: unknown): MaintenanceFlag {
  const o =
    typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const own = (key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
  const generation = own("generation");
  const published = own("published");
  const g = generationSchema.safeParse(generation);
  if (generation !== undefined && !g.success)
    warnThrottled("[db] maintenance flag: generation unreadable, taken as 0", new Error("generation"));
  const p = publishedSchema.safeParse(published);
  if (published !== undefined && !p.success)
    warnThrottled("[db] maintenance flag: published unreadable, taken as false", new Error("published"));
  return { generation: g.success ? g.data : 0, published: p.success };
}
