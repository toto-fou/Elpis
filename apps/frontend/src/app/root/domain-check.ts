// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/domain-check.ts — compile-time proof that the root carries every required key of each domain it provides: the providers read the root by name, so a renamed member fails the build instead of reading `undefined`. */
import type { ListContext, MessageContext } from "../../features/chat/message/types";
import type { ChatModalsDomain } from "../../features/chat/modals/domain";
import type {
  BarDomain,
  ChatDomain,
  ComposerDomain,
  HeaderDomain,
  ImageDomain,
  ModelsDomain,
  PageDomain,
} from "../../features/chat/page/types";
import type { AdminDomain } from "../../features/admin/domain";
import type { EditorDomain } from "../../features/editor/domain";
import type { RoutinesDomain } from "../../features/routines/domain";
import type { SettingsDomain } from "../../features/settings/domain";
import type { SkillsDomain } from "../../features/skills/domain";
import type { StudioDomain } from "../../features/studio/domain";
import type { ChromeDomain, LoginDomain } from "./domain";
import type { createRoot } from "./root";

type Root = ReturnType<typeof createRoot>;
type RequiredKeys<T> = { [K in keyof T]-?: undefined extends T[K] ? never : K }[keyof T];
/** The required keys of a domain the root lacks: `never` when it carries them all. */
type Missing<T> = Exclude<RequiredKeys<T>, keyof Root>;
/** Fails to compile, naming the keys, unless nothing is missing. */
type None<T extends never> = T;

export type RootCarriesItsDomains = [
  None<Missing<ChromeDomain & LoginDomain>>,
  None<Missing<MessageContext & ListContext>>,
  None<
    Missing<ComposerDomain & ChatDomain & HeaderDomain & ImageDomain & BarDomain & ModelsDomain & PageDomain>
  >,
  None<Missing<ChatModalsDomain>>,
  None<Missing<SettingsDomain>>,
  None<Missing<EditorDomain>>,
  None<Missing<RoutinesDomain>>,
  None<Missing<SkillsDomain>>,
  None<Missing<StudioDomain>>,
  None<Missing<AdminDomain>>,
];
