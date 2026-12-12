import type { ResourceId } from '../types';

export interface EventChoice {
  label: string;
  outcome: string;
  effects: Partial<Record<ResourceId | 'coins', number>>;
  /** Optional gamble: chance of the good outcome, otherwise `fail` applies. */
  chance?: number;
  fail?: { outcome: string; effects: Partial<Record<ResourceId | 'coins', number>> };
}

export interface TravelEvent {
  id: string;
  title: string;
  text: string;
  choices: EventChoice[];
}

export const TRAVEL_EVENTS: TravelEvent[] = [
  {
    id: 'lateBus',
    title: 'The Bus Is "Arriving"',
    text: 'The display says 2 minutes. It has said 2 minutes for 14 minutes.',
    choices: [
      { label: 'Wait stoically', outcome: 'It never comes. You have grown as a person.', effects: { patience: -15, dignity: 10 } },
      {
        label: 'Run to the next stop',
        outcome: 'You make it, sweaty but victorious.',
        effects: { caffeine: -15, dignity: 5 },
        chance: 0.6,
        fail: { outcome: 'The bus passes you mid-sprint. The driver waves.', effects: { caffeine: -15, dignity: -15 } },
      },
      { label: 'Give up, get a coffee', outcome: 'The vending machine works, for once.', effects: { coins: -5, caffeine: 25 } },
    ],
  },
  {
    id: 'ticketInspector',
    title: 'Ticket Inspection',
    text: 'A man in a vest blocks the exit. "Tickets, please."',
    choices: [
      { label: 'Show your ticket', outcome: 'He seems almost disappointed.', effects: { patience: -5 } },
      {
        label: 'Pretend to be a tourist',
        outcome: '"Ah, no problem." Your accent was flawless.',
        effects: { dignity: -5 },
        chance: 0.5,
        fail: { outcome: 'He answers in your own dialect. Fine paid.', effects: { coins: -20, dignity: -15 } },
      },
    ],
  },
  {
    id: 'flyer',
    title: 'Flyer Ambush',
    text: 'A cheerful volunteer approaches with a clipboard and unbreakable eye contact.',
    choices: [
      { label: 'Listen politely', outcome: 'Ten minutes later you support a cause you cannot name.', effects: { patience: -20, coins: 5 } },
      { label: 'Fake a phone call', outcome: 'Classic. Effective. A little shameful.', effects: { dignity: -5, caffeine: -5 } },
      { label: 'Cross the street', outcome: 'There is another volunteer on the other side.', effects: { caffeine: -10, patience: -10 } },
    ],
  },
  {
    id: 'lostTourist',
    title: 'A Lost Tourist',
    text: 'Someone holding a map upside down asks for directions to "the famous fountain".',
    choices: [
      { label: 'Help them properly', outcome: 'They tip you with a coin and a blessing.', effects: { patience: -10, coins: 15, dignity: 10 } },
      { label: 'Point vaguely and walk away', outcome: 'You will think about this at 3 a.m.', effects: { dignity: -10 } },
    ],
  },
  {
    id: 'benchPhilosopher',
    title: 'The Bench Philosopher',
    text: 'An old man on the bench says: "Young people today don\'t even know what a token is."',
    choices: [
      { label: 'Sit and listen', outcome: 'An hour of wisdom about 1974. Surprisingly calming.', effects: { patience: 20, caffeine: -10 } },
      {
        label: 'Argue about it',
        outcome: 'You win the argument. He respects you now.',
        effects: { dignity: 15, patience: -10 },
        chance: 0.4,
        fail: { outcome: 'He wins. Using a story about his cousin.', effects: { dignity: -15, patience: -10 } },
      },
    ],
  },
];
