import type { PlaceType } from '../types';

/**
 * Main quest campaign "Out of Order" (design doc "Campagna principale", decided 18-19/12).
 * 4 acts (one per enemy tier) x 6 steps. An act opens at its minimum level, and only
 * STEPS_PER_DAY steps can be completed per day (the act's `pause` lines explain why, in the story). Story places are picked around the player's Base.
 * Only Act I is written so far.
 */

export type StoryStepKind =
  | 'visit' // reach a fixed place
  | 'errands' // visit N different kinds of places, anywhere
  | 'walk' // walk N metres (counted like the daily goals)
  | 'defeat' // win against N enemies, anywhere
  | 'fight' // a fixed place guarded by a story mini-boss
  | 'zone'; // a fixed story zone: waves, then the act boss

export interface StoryReply {
  text: string;
  /** What comes back: one line, flavour only. */
  answer: string;
}

export interface StoryStep {
  title: string;
  kind: StoryStepKind;
  /** Objective shown in the Story panel. {P} = the step's place, {N} = the count. */
  text: string;
  /** visit / fight / zone: preferred kind of place, then the fallback. Anything else, then a spot, if neither is near. */
  place?: { primary: PlaceType; secondary: PlaceType };
  count?: number;
  /** fight: enemy ids (the first is the mini-boss). zone: the boss of the last wave. */
  enemies?: string[];
  /** zone: name and how many waves (the last one is the boss). */
  zoneName?: string;
  waves?: number;
  /** 2-3 lines read when the step is done. */
  outro: string[];
}

export interface StoryAct {
  title: string;
  /** Opens at this player level. */
  minLevel: number;
  intro: string[];
  /** Light dialogue at the start of the act: 2-3 replies, flavour only. */
  introReplies: StoryReply[];
  steps: StoryStep[];
  /** Read after the boss, before the choice. */
  bossLines: string[];
  /** The spared boss (data/uniques.ts) or their One of a Kind item (data/items.ts). */
  spare: { unique: string; label: string; answer: string };
  item: { id: string; affixes: string[]; label: string; answer: string };
  /** XP for each party member when the act ends. */
  xpPerLevel: number;
  /** Why the story has to wait for tomorrow, once the day's steps are done (in-story reason). */
  pause: string[];
}

/** Story places are picked within this distance of the Base (or of the player, without a Base). */
export const STORY_RADIUS = 1000;
/** A story place is reached within this distance. */
export const STORY_RANGE = 35;
/** Small reward for every step: coins + XP per player level. */
export const STEP_REWARD = { coinsBase: 15, coinsPerLevel: 5, xpPerLevel: 12 };
/** Story steps that can be completed in one local day (was 1; user 20/12: two). */
export const STEPS_PER_DAY = 2;

export const ACTS: StoryAct[] = [
  {
    title: 'Act I · The Street Committee',
    minLevel: 1, // opens when the tutorial ends (user, 19/12)
    intro: [
      'Tuesday, 7:42. The coffee machine at the corner bar says OUT OF ORDER. So does the bus stop. So, apparently, does the bus driver.',
      'Your phone buzzes. A message in the neighbourhood group: "Due to the Great Disservice, everything is out of order until further notice. Do not reply to this message."',
    ],
    introReplies: [
      { text: 'Reply anyway.', answer: 'Your message is deleted before you finish typing it. Someone is watching.' },
      { text: 'Mute the group for 8 hours.', answer: 'The mute button says OUT OF ORDER.' },
      { text: 'Go and ask somebody official.', answer: 'Sensible. Terrifying, but sensible.' },
    ],
    steps: [
      {
        title: 'Ask the Clerk',
        kind: 'visit',
        place: { primary: 'guild', secondary: 'tavern' },
        text: 'Somebody at {P} must know who prints these signs. Clerks know everything and say nothing.',
        outro: [
          'The clerk slides something under the glass: an OUT OF ORDER sign, still warm from the printer.',
          '"They arrive every morning. From the Street Committee," she whispers. "Ask around. Quietly."',
        ],
      },
      {
        title: 'Ask Around',
        kind: 'errands',
        count: 3,
        text: 'Visit {N} different kinds of places and ask what they know about the Street Committee.',
        outro: [
          'Three places, three theories. The barista blames the council, the pharmacist blames the weather, the shopkeeper blames you.',
          'They all agree on one thing: the signs appear after the Committee meets. Nobody has ever seen it meet.',
        ],
      },
      {
        title: 'Follow the Signs',
        kind: 'walk',
        count: 1000,
        text: 'Fresh OUT OF ORDER signs dot the pavement like breadcrumbs. Follow them: walk {N}.',
        outro: [
          'The trail ends on a lamppost. The last sign reads: "OUT OF ORDER. Including you."',
          'It is stamped with a tiny ballot box. Committee business.',
        ],
      },
      {
        title: 'Sign Carriers',
        kind: 'defeat',
        count: 5,
        text: 'Some locals carry the signs around and stick them on everything. Win {N} fights to collect the signs.',
        outro: [
          'You now own a stack of signs and a strong opinion.',
          'On the back of each one, in tiny print: "Printed by the Sign Guy. Approved by the Chair."',
        ],
      },
      {
        title: 'The Sign Guy',
        kind: 'fight',
        place: { primary: 'travel', secondary: 'emporium' },
        enemies: ['signGuy'],
        text: 'The Sign Guy is sticking signs at {P} right now. Catch him in the act.',
        outro: [
          'The Sign Guy drops his sticker gun. "I only print them! The Chair sends me the list!"',
          'The list has tonight\'s date, a time and a place. Under "Agenda": you.',
        ],
      },
      {
        title: 'Any Other Business',
        kind: 'zone',
        place: { primary: 'tavern', secondary: 'guild' },
        zoneName: 'Extraordinary Meeting of the Street Committee',
        waves: 3,
        enemies: ['committeeChair'],
        text: 'The Street Committee meets at {P}. Two rounds of members, then the Chair. No rest in between.',
        outro: [],
      },
    ],
    bossLines: [
      'The Chair rings the desk bell one last time. Nobody comes to order. "I only wanted people to follow the rules," they sigh.',
      '"The signs come from above. The Condo Federation sends the order, I just forward it. I always forward it."',
    ],
    spare: {
      unique: 'committeeChair',
      label: 'Spare them: "You\'re in my group now."',
      answer: 'The Chair straightens their lanyard. "Motion to join you. Seconded. Carried." They are a companion now.',
    },
    item: {
      id: 'chairBell',
      affixes: ['officious', 'chatty', 'pushy'],
      label: 'Take the desk bell. Meeting adjourned.',
      answer: 'You pocket the desk bell. Without it, the Committee will never come to order again.',
    },
    xpPerLevel: 40,
    pause: [
      'The trail goes cold. Every clue on the street was printed this morning, and you have followed them all.',
      'The Committee only prints at night. Tomorrow morning a fresh batch of OUT OF ORDER signs will be out, still warm: then you can pick up the trail again.',
    ],
  },
];
