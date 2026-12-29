// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/domains.ts — keys of the domains the chat components read; the root of the page provides them all. */
import type { InjectionKey } from "vue";

import type { ListContext, MessageContext } from "../message/types";
import type { ComposerDomain, ChatDomain, HeaderDomain, BarDomain, ModelsDomain, PageDomain } from "./types";

export { useDomain } from "../../../utils/domain";

export const THREAD_DOMAIN_KEY: InjectionKey<MessageContext> = Symbol("elpis:chat:fil");
export const LIST_DOMAIN_KEY: InjectionKey<ListContext> = Symbol("elpis:chat:liste");
export const HEADER_DOMAIN_KEY: InjectionKey<HeaderDomain> = Symbol("elpis:chat:entete");
export const CHAT_DOMAIN_KEY: InjectionKey<ChatDomain> = Symbol("elpis:chat:conversation");
export const COMPOSER_DOMAIN_KEY: InjectionKey<ComposerDomain> = Symbol("elpis:chat:composeur");
export const MODELS_DOMAIN_KEY: InjectionKey<ModelsDomain> = Symbol("elpis:chat:modeles");
export const BAR_DOMAIN_KEY: InjectionKey<BarDomain> = Symbol("elpis:chat:barre");
export const PAGE_DOMAIN_KEY: InjectionKey<PageDomain> = Symbol("elpis:chat:page");

/** Every domain of the chat page, for the root that provides them. */
export const CHAT_DOMAIN_KEYS = [
  THREAD_DOMAIN_KEY,
  LIST_DOMAIN_KEY,
  HEADER_DOMAIN_KEY,
  CHAT_DOMAIN_KEY,
  COMPOSER_DOMAIN_KEY,
  MODELS_DOMAIN_KEY,
  BAR_DOMAIN_KEY,
  PAGE_DOMAIN_KEY,
] as const;
