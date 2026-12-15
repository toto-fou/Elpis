// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/mascot/scenes.ts — home scenarios: timed lists of acts the mascot plays (rest, greeting, nap, flight, breath, lightning…) and the scenes of the kiki skin's gang. */

export interface Act {
  t: number;
  anim?: readonly string[];
  walk?: boolean;
  x?: string | number;
  from?: string;
  jump?: number;
  speed?: number;
  takes?: boolean;
  putsBack?: boolean;
  returns?: boolean;
  takeDelay?: number;
  side?: string;
  zzz?: boolean;
  target?: number;
  charging?: boolean;
  aura?: boolean;
  thunder?: boolean;
  afterglow?: boolean;
  burst?: boolean;
  aim?: boolean;
  rear?: number;
  sweep?: boolean;
  smoke?: boolean;
  breath?: boolean;
  character?: string | null;
  fade?: boolean;
  pivot?: boolean;
  drawGun?: boolean;
  holster?: boolean;
  refill?: boolean;
  rejoin?: boolean;
  shot?: { target: number; hole: readonly [number, number] };
  slice?: { delay?: number };
}

export interface Scenario {
  hold?: boolean;
  loop?: boolean;
  character?: string | null;
  acts: readonly Act[];
  exit?: readonly Act[];
  exitTo?: Readonly<Record<string, readonly Act[]>>;
}

export const SCENARIOS: Record<string, Scenario> = {
  /** She stays where she is: the normal state between two events. */
  repos: {
    hold: true,
    acts: [{ t: 0.0, anim: ["idle"] }],
  },
  /** She walks to the middle, waves and jumps: when a chat opens. */
  salut: {
    acts: [
      { t: 0.0, anim: ["idle"] },
      { t: 0.8, walk: true, x: "center" },
      { t: 2.8, anim: ["wave", "cheer", "bounce"] },
      { t: 4.8, anim: ["jump"], jump: 7 },
      { t: 6.2, anim: ["cheer", "wave", "dance"] },
      { t: 8.2, anim: ["idle"] },
    ],
  },
  /** She startles and stands up: at the first gesture after the nap. */
  reveil: {
    acts: [
      { t: 0.0, anim: ["wake", "bounce", "idle"] },
      { t: 1.6, anim: ["look", "idle"] },
      { t: 3.0, anim: ["idle"] },
    ],
  },
  /** She moves to the left and sleeps: after minutes without a gesture. */
  sieste: {
    hold: true,
    acts: [
      { t: 0.0, anim: ["idle"] },
      { t: 0.8, walk: true, x: "left" },
      { t: 2.8, anim: ["waiting", "idle"] },
      { t: 4.4, anim: ["sleep"], zzz: true },
    ],
  },
  /** She gets to work under the word: a generation is running. */
  chantier: {
    hold: true,
    acts: [
      { t: 0.0, anim: ["idle"] },
      { t: 0.8, walk: true, x: "underS" },
      { t: 3.0, anim: ["review", "look", "waiting"] },
      { t: 4.8, anim: ["running", "dance", "bounce"] },
    ],
  },
  /** She charges up and lightning strikes the word, three times. */
  foudre: {
    acts: [
      { t: 0.0, anim: ["idle"] },
      { t: 0.9, walk: true, x: "center" },
      { t: 2.6, anim: ["eclair", "waiting", "idle"], charging: true, aura: true },
      { t: 4.0, anim: ["eclair", "cheer", "wave"], thunder: true, target: 1, aura: true },
      { t: 5.1, anim: ["eclair", "cheer", "wave"], thunder: true, target: -1, aura: true },
      { t: 5.9, anim: ["eclair", "cheer", "wave"], thunder: true, target: 0, aura: true },
      { t: 7.0, anim: ["waiting", "idle"], target: 1, afterglow: true, aura: true },
      { t: 8.6, anim: ["cheer", "wave", "bounce"] },
      { t: 10.4, anim: ["idle"] },
    ],
  },
  /** He walks along the word and sweeps it with flames, left to right. */
  souffle: {
    acts: [
      { t: 0.0, anim: ["idle"] },
      { t: 0.9, walk: true, x: "offLeft" },
      { t: 1.6, walk: true, x: "breathSpot", aim: true },
      { t: 3.4, anim: ["feu", "run-right", "idle"], aim: true, rear: -2 },
      { t: 4.2, anim: ["feu", "run-right", "idle"], aim: true, sweep: true },
      { t: 7.4, anim: ["run-right", "idle"], aim: true, walk: true, x: "right" },
      { t: 8.8, anim: ["look", "waiting", "idle"], smoke: true },
      { t: 11.0, anim: ["cheer", "wave", "bounce"] },
      { t: 13.0, anim: ["idle"] },
    ],
  },
  /** She plants herself, charges and releases her power: lightning or fire. */
  pouvoir: {
    acts: [
      { t: 0.0, anim: ["idle"] },
      { t: 0.8, walk: true, x: "center" },
      { t: 2.6, anim: ["waiting", "look", "idle"] },
      { t: 3.8, anim: ["espoir", "eclair", "feu", "cheer", "wave"], burst: true },
      { t: 7.4, anim: ["cheer", "wave", "bounce"] },
      { t: 9.4, anim: ["idle"] },
    ],
  },
  /** She unhooks the S, carries it off and comes back to put it back. */
  vol: {
    acts: [
      { t: 0.0, anim: ["idle"] },
      { t: 0.8, walk: true, x: "underS" },
      { t: 3.0, anim: ["look", "idle"] },
      { t: 4.2, anim: ["jump"], jump: 7, takes: true },
      { t: 5.8, walk: true, x: "right" },
      { t: 8.0, anim: ["look", "waiting", "idle"] },
      { t: 9.6, walk: true, x: "underS" },
      { t: 11.8, anim: ["jump"], jump: 7, putsBack: true },
      { t: 13.4, anim: ["cheer", "wave", "bounce"] },
      { t: 15.4, anim: ["idle"] },
    ],
  },
  /** She inspects the word letter by letter. */
  ronde: {
    acts: [
      { t: 0.0, anim: ["idle"] },
      { t: 0.8, walk: true, x: "underE" },
      { t: 2.6, anim: ["look", "idle"] },
      { t: 4.2, walk: true, x: "underP" },
      { t: 5.8, anim: ["look", "idle"] },
      { t: 7.4, anim: ["jump"], jump: 7 },
      { t: 8.8, walk: true, x: "underS" },
      { t: 10.4, anim: ["waiting", "idle"] },
      { t: 12.2, anim: ["dance", "bounce", "cheer"] },
      { t: 14.4, anim: ["idle"] },
    ],
  },
};

const GANG_SCENARIOS: Record<string, Scenario> = {
  /** The gang settles under the title and waves. */
  arrivee: {
    acts: [
      { t: 0.0, walk: true, x: "center" },
      { t: 3.6, anim: ["salut", "idle"] },
      { t: 4.9, anim: ["idle"] },
    ],
  },

  /** The gang turns to face us and waits, Kiki smokes. */
  attente: {
    hold: true,

    acts: [
      { t: 0.0, walk: true, x: "center", speed: 32 },
      { t: 2.4, anim: ["tourne", "idle"], character: "kiki_face", fade: true },
      { t: 3.6, anim: ["attente", "idle"], character: "kiki_face" },
    ],
    exitTo: {
      fusillade: [
        { t: 0.0, anim: ["retourne", "idle"], character: "kiki_face" },
        { t: 1.05, anim: ["idle"], fade: true },
        { t: 1.5, anim: ["idle"] },
      ],
      patrouille: [
        { t: 0.0, anim: ["retourne", "idle"], character: "kiki_face" },
        { t: 1.05, anim: ["idle"], fade: true },
        { t: 1.5, anim: ["idle"] },
      ],
      arrivee: [
        { t: 0.0, anim: ["retourne", "idle"], character: "kiki_face" },
        { t: 1.05, anim: ["idle"], fade: true },
        { t: 1.5, anim: ["idle"] },
      ],
    },
    exit: [
      { t: 0.0, anim: ["retourne", "idle"], character: "kiki_face" },
      { t: 1.05, anim: ["idle"], fade: true },
      { t: 1.4, walk: true, x: "offRight" },
      { t: 4.8, anim: ["idle"] },
    ],
  },

  /** Kiki draws and shoots holes in the letters, then everyone rests. */
  fusillade: {
    acts: [
      { t: 0.0, walk: true, x: "shootSpot", speed: 32 },
      { t: 2.2, anim: ["idle"] },
      { t: 2.4, anim: ["degaine", "idle"], drawGun: true },
      { t: 3.0, anim: ["vise", "idle"] },
      { t: 3.3, anim: ["tir", "vise", "idle"], shot: { target: 0, hole: [1, 7] } },
      { t: 3.9, anim: ["tir", "vise", "idle"], shot: { target: 1, hole: [5, 1] } },
      { t: 4.4, anim: ["tir", "vise", "idle"], shot: { target: 2, hole: [1, 11] } },
      { t: 5.0, anim: ["tir", "vise", "idle"], shot: { target: 3, hole: [5, 8] } },
      { t: 5.4, anim: ["vise", "idle"] },
      { t: 6.2, anim: ["rengaine", "idle"], holster: true },
      { t: 6.8, anim: ["idle"] },
      { t: 8.2, anim: ["idle"], refill: true },
      { t: 9.6, anim: ["idle"] },
    ],
  },

  /** Warrior Kiki cuts a letter in two and leaves. */
  coupe: {
    character: "kiki_guerriere",
    acts: [
      { t: 0.0, anim: ["idle"], x: "offLeft", from: "offLeft" },
      { t: 0.3, walk: true, x: "cutSpot" },
      { t: 3.6, anim: ["idle"] },
      { t: 4.4, anim: ["attaque", "idle"], slice: { delay: 0.3 } },
      { t: 5.4, anim: ["victoire", "idle"] },
      { t: 7.4, anim: ["idle"] },
      { t: 7.9, walk: true, x: "offRight" },
      { t: 11.4, anim: ["idle"], rejoin: true },
      { t: 12.6, anim: ["idle"] },
    ],
    exit: [
      { t: 0.0, walk: true, x: "offRight" },
      { t: 3.0, anim: ["idle"] },
    ],
  },

  /** Kiki in pajamas falls asleep at the foot of the word. */
  dodo: {
    character: "kiki_dodo",
    hold: true,
    acts: [
      { t: 0.0, anim: ["idle"], x: "offLeft", from: "offLeft" },
      { t: 0.4, walk: true, x: "left" },
      { t: 4.4, anim: ["endort", "idle"] },
      { t: 6.6, anim: ["dort", "sleep", "idle"] },
    ],
    exit: [
      { t: 0.0, anim: ["reveille", "idle"] },
      { t: 1.8, anim: ["idle"] },
      { t: 2.3, walk: true, x: "offRight" },
      { t: 6.0, anim: ["idle"] },
    ],
  },

  /** The gang walks back and forth under the word: a generation is running. */
  patrouille: {
    loop: true,
    hold: true,
    acts: [
      { t: 0.0, walk: true, x: "offRight" },
      { t: 8.0, anim: ["idle"] },
      { t: 8.6, anim: ["idle"] },
    ],
  },
};
Object.assign(SCENARIOS, GANG_SCENARIOS);

export const RANDOM_SCENARIOS = [
  "vol",
  "salut",
  "sieste",
  "chantier",
  "ronde",
  "pouvoir",
  "souffle",
  "foudre",
];
