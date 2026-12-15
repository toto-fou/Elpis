// SPDX-License-Identifier: MIT
/** apps/frontend/test/index.ts — the `@elpis/web/test` entry: the console network view and the vendor table, for the core tests that check them against the server. */
export {
  METADATA_RANGES,
  LOCAL_RANGES,
  HOST_BROADCASTS,
  SANDBOX_NETWORK,
  FALLBACK_DNS,
  PORTS_PER_RULE,
  IPV4,
  VERDICTS,
  VERDICT_LABELS,
  VERDICT_ICONS,
  viewProtections,
  isFilteredProfile,
  isHardenedProfile,
  canonicalIpv4,
  domainsWithoutAddress,
  containerResolvers,
  pinnedHosts,
  refusedRanges,
  appliedRules,
  judgeAddress,
  viewDestinations,
  sourceView,
} from "../src/features/admin/network-view";
export type {
  ProtectionKey,
  Verdict,
  ServerState,
  ProfileView,
  MachineView,
  ViewContext,
  RulesView,
  ViewRow,
} from "../src/features/admin/network-view";
export { VENDOR_NPM } from "../vendor.config.mjs";
