// SPDX-License-Identifier: MIT
/** packages/common/src/network-ranges.ts — addresses behind the protections of a network profile, for the host that judges and the console that draws them (no Node import). */

/** Refused by the "metadata" protection: link-local (metadata services of the clouds), those of Alibaba Cloud and Azure. */
export const METADATA_RANGES: readonly string[] = [
  "169.254.0.0/16",
  "100.100.100.200/32",
  "168.63.129.16/32",
];
/** What the console draws as local network: private, shared, link-local, multicast and reserved addresses; the host refuses more, whatever it cannot place on the internet. */
export const LOCAL_RANGES: readonly string[] = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "169.254.0.0/16",
  "224.0.0.0/4",
  "240.0.0.0/4",
];
