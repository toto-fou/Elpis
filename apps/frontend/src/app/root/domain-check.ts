// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/domain-check.ts — compile-time proof that each page root carries every required key of the domains it provides: the providers read the root by name, so a renamed member fails the build instead of reading `undefined`. */
import type { ListContext, MessageContext } from "../../features/chat/message/types";
import type { ChatModalsDomain, CommonModalsDomain } from "../../features/chat/modals/domain";
import type {
  BarDomain,
  ChatDomain,
  ComposerDomain,
  HeaderDomain,
  ModelsDomain,
  PageDomain,
} from "../../features/chat/page/types";
import type { EditorDomain } from "../../features/editor/domain";
import type { RoutinesDomain } from "../../features/routines/domain";
import type { SettingsDomain } from "../../features/settings/domain";
import type { SkillsDomain } from "../../features/skills/domain";
import type { StudioDomain } from "../../features/studio/domain";
import type { createConsoleRoot } from "./console-root";
import type { MenuDomain } from "./context-menu";
import type { ChromeDomain, LoginDomain } from "./domain";
import type { createRoot } from "./root";

type RequiredKeys<T> = { [K in keyof T]-?: undefined extends T[K] ? never : K }[keyof T];
/** The required keys of a domain the root lacks: `never` when it carries them all. */
type Missing<T, Root> = Exclude<RequiredKeys<T>, keyof Root>;
/** Fails to compile, naming the keys, unless nothing is missing. */
type None<T extends never> = T;

type Chat = ReturnType<typeof createRoot>;
export type ChatCarriesItsDomains = [
  None<Missing<ChromeDomain & LoginDomain & MenuDomain, Chat>>,
  None<Missing<MessageContext & ListContext, Chat>>,
  None<Missing<ComposerDomain & ChatDomain & HeaderDomain & BarDomain & ModelsDomain & PageDomain, Chat>>,
  None<Missing<ChatModalsDomain, Chat>>,
  None<Missing<SettingsDomain, Chat>>,
  None<Missing<EditorDomain, Chat>>,
  None<Missing<RoutinesDomain, Chat>>,
  None<Missing<SkillsDomain, Chat>>,
  None<Missing<StudioDomain, Chat>>,
];

export type ConsoleCarriesItsDomains = None<
  Missing<ChromeDomain & LoginDomain & CommonModalsDomain, ReturnType<typeof createConsoleRoot>>
>;
