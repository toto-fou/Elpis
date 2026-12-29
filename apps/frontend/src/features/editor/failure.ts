// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/failure.ts — editor: the usual advice after a failure message. */
import { t } from "../../platform/i18n";

/** A failure message followed by the usual advice: try again, or ask the administrator. */
export const withAdvice = (message: string): string => t("editor:errors.advice", { message });
