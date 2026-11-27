// SPDX-License-Identifier: MIT
/** packages/sandbox/src/docker-inspect-schema.ts — JSON that `docker inspect` prints for a sandbox container, in the forms Docker gives: its entry options and its pinned-addresses label. */
import { z } from "zod";

/** `{{json .HostConfig.Privileged}}`, `{{json .HostConfig.CapAdd}}`, `{{json .HostConfig.SecurityOpt}}`, one per line (`FORMAT_ENTREE`); Docker prints `null` for an empty list. */
export const entryInspectionSchema = z.tuple([
  z.boolean(),
  z.array(z.string()).nullable(),
  z.array(z.string()).nullable(),
]);
export type EntryInspection = z.infer<typeof entryInspectionSchema>;

/** Label `elpis.resolved`: each domain and the IPv4 addresses pinned for it when the container was created. */
export const pinnedAddressesSchema = z.record(z.string(), z.array(z.string()));
