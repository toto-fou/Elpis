// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/domains.ts — typed injection by useDomain of the chat components; during coexistence the legacy root provides each useDomain. */
import { inject, onMounted, provide } from "vue";
import type { InjectionKey } from "vue";

import type { ListContext, MessageContext } from "../message/types";
import { log } from "../../../platform/log";
import { DOMAIN_KEYS } from "./keys";
import type {
  ComposerDomain,
  ChatDomain,
  HeaderDomain,
  BarDomain,
  ImageDomain,
  ModelsDomain,
  PageDomain,
} from "./types";

export const THREAD_DOMAIN_KEY: InjectionKey<MessageContext> = Symbol("elpis:chat:fil");
export const LIST_DOMAIN_KEY: InjectionKey<ListContext> = Symbol("elpis:chat:liste");
export const HEADER_DOMAIN_KEY: InjectionKey<HeaderDomain> = Symbol("elpis:chat:entete");
export const CHAT_DOMAIN_KEY: InjectionKey<ChatDomain> = Symbol("elpis:chat:conversation");
export const COMPOSER_DOMAIN_KEY: InjectionKey<ComposerDomain> = Symbol("elpis:chat:composeur");
export const MODELS_DOMAIN_KEY: InjectionKey<ModelsDomain> = Symbol("elpis:chat:modeles");
export const IMAGE_DOMAIN_KEY: InjectionKey<ImageDomain> = Symbol("elpis:chat:image");
export const BAR_DOMAIN_KEY: InjectionKey<BarDomain> = Symbol("elpis:chat:barre");
export const PAGE_DOMAIN_KEY: InjectionKey<PageDomain> = Symbol("elpis:chat:page");

/** Domains the root provides (key → type), to extend with each converted component. */
const DOMAINS = {
  thread: THREAD_DOMAIN_KEY,
  list: LIST_DOMAIN_KEY,
  header: HEADER_DOMAIN_KEY,
  conversation: CHAT_DOMAIN_KEY,
  composer: COMPOSER_DOMAIN_KEY,
  models: MODELS_DOMAIN_KEY,
  image: IMAGE_DOMAIN_KEY,
  bar: BAR_DOMAIN_KEY,
  page: PAGE_DOMAIN_KEY,
} as const;

/** Reads a useDomain provided by an ancestor; its absence is a mount error, not a silent case. */
export function useDomain<T>(key: InjectionKey<T>): T {
  const value = inject(key, null);
  if (value === null) throw new Error(`chat domain not provided: ${String(key.description)}`);
  return value;
}

/** Keys of a useDomain the root does not expose: the cast in `provideChatDomains` would read `undefined` silently. */
export function missingKeys(root: object): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [name, keys] of Object.entries(DOMAIN_KEYS)) {
    const missing = Object.keys(keys).filter((k) => !(k in root));
    if (missing.length) out[name] = missing;
  }
  return out;
}

/** Provides all domains from one same object (the legacy root); to call in a `setup`. */
export function provideChatDomains(root: object): void {
  for (const key of Object.values(DOMAINS)) provide(key as InjectionKey<object>, root);
  onMounted(() => {
    for (const [name, missing] of Object.entries(missingKeys(root)))
      log.warn(`[chat] domain "${name}": missing from the root: ${missing.join(", ")}`);
  });
}
