// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/welcome-phrases.ts — the question a new chat asks, drawn among those that suit the hour, the day and the time of year of the browser. */
import { readLocal, writeLocal } from "../../../platform/browser-storage";
import { createPhrasePool } from "../../../platform/phrase-pool";

export const QUESTIONS = createPhrasePool([
  "chat:page.welcome.question.any.p01",
  "chat:page.welcome.question.any.p02",
  "chat:page.welcome.question.any.p03",
  "chat:page.welcome.question.any.p04",
  "chat:page.welcome.question.any.p05",
  "chat:page.welcome.question.morning.p01",
  "chat:page.welcome.question.morning.p02",
  "chat:page.welcome.question.afternoon.p01",
  "chat:page.welcome.question.afternoon.p02",
  "chat:page.welcome.question.evening.p01",
  "chat:page.welcome.question.evening.p02",
  "chat:page.welcome.question.night.p01",
  "chat:page.welcome.question.night.p02",
  "chat:page.welcome.question.monday.p01",
  "chat:page.welcome.question.friday.p01",
  "chat:page.welcome.question.friday.p02",
  "chat:page.welcome.question.weekend.p01",
  "chat:page.welcome.question.weekend.p02",
  "chat:page.welcome.question.spring.p01",
  "chat:page.welcome.question.summer.p01",
  "chat:page.welcome.question.september.p01",
  "chat:page.welcome.question.year_end.p01",
  "chat:page.welcome.question.year_end.p02",
  "chat:page.welcome.question.new_year.p01",
]);

/** The moments of a date, named as in the catalogue: always "any" and the hour, then the day and the time of year when they have phrases. */
export function moments(date: Date): string[] {
  const hour = date.getHours();
  const weekday = date.getDay();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const found = ["any"];
  found.push(hour < 5 || hour >= 23 ? "night" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening");
  if (weekday === 1) found.push("monday");
  if (weekday === 5) found.push("friday");
  if (weekday === 0 || weekday === 6) found.push("weekend");
  if ((month === 3 && day >= 20) || month === 4) found.push("spring");
  if (month === 7 || month === 8) found.push("summer");
  if (month === 9 && day <= 20) found.push("september");
  if (month === 12 && day >= 20) found.push("year_end");
  if (month === 1 && day <= 15) found.push("new_year");
  return found;
}

// The day of the last question, then the last three questions, newest first.
const STORAGE_KEY = "elpis.welcomeQuestions";

/** The key of the question a new chat asks: it stays for the day while it suits the hour; the next one is none of the last three. */
export function welcomeQuestion(date = new Date()) {
  const now = moments(date);
  const suits = (key: string): boolean => now.includes(key.split(".")[3] as string);
  const today = [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
  const [day, ...shown] = (readLocal(STORAGE_KEY) ?? "").split(" ");
  const kept = day === today ? QUESTIONS.keys.find((key) => key === shown[0] && suits(key)) : undefined;
  if (kept) return kept;
  const question = QUESTIONS.draw((key) => suits(key) && !shown.includes(key));
  writeLocal(STORAGE_KEY, [today, question, ...shown.slice(0, 2)].join(" "));
  return question;
}
