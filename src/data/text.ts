// Name pools and quest flavour text. {A}, {B}, {Z}, {N}, {T} are placeholders.

export const FIRST_NAMES = [
  'Gianni', 'Marta', 'Ugo', 'Pina', 'Dario', 'Wanda', 'Ezio', 'Rita', 'Bruno', 'Tina',
  'Franco', 'Lella', 'Sandro', 'Nives', 'Osvaldo', 'Gemma', 'Lino', 'Carla',
];
export const EPITHETS = [
  'the Punctual', 'of the Long Queue', 'Never on Time', 'the Overcaffeinated', 'the Unbothered',
  'of the Group Chat', 'the Reply-Guy', 'Who Knows a Guy', 'the Sighing', 'of the Third Floor',
];

export const QUEST_TEXTS = {
  delivery: [
    'A mysterious package waits at {A}. Someone at {B} "really needs it today". Do not shake it.',
    'Pick up a tray of pastries at {A} and bring it to {B}. Eating one counts as theft. Two counts as lunch.',
    'Grab the forms at {A} and deliver them to {B}, in triplicate, before the stamp dries.',
  ],
  pestControl: [
    'The neighbourhood is overrun by {T}. Defeat {N} of them. Nobody else is going to do it.',
    'A local committee demands action against {T}. Defeat {N}. Minutes will be taken.',
    'Three anonymous complaints, all in capital letters, about {T}. Defeat {N} and the complaints will stop. Probably.',
  ],
  zoneClearing: [
    'Hostile Zones pop up somewhere new every day. Find one and clear it, boss included. Bring sensible shoes.',
    'The regulars say the neighbourhood is "not what it used to be". Clear a Hostile Zone to restore order.',
  ],
  errands: [
    'Your aunt needs things from {N} different {T}s. Don\'t ask why. Just visit them.',
    'A loyalty card needs stamps from {N} different {T}s. The prize is a mug. Probably.',
    'A survey on "urban liveability" needs someone to visit {N} different {T}s and rate the vibe from 1 to "meh".',
  ],
  bounty: [
    'The Neighbourhood Watch is short-staffed. Defeat {N} troublemakers of any kind. Hi-vis vest not included.',
    'A sign at the bus stop reads "WANTED: anyone who can deal with all this". Defeat {N} enemies.',
  ],
  patrol: [
    'Your step counter is judging you. Walk {D} today and make it stop.',
    'The block association wants a "visible presence" on the streets. Walk {D}. Look stern.',
    'Your doctor said "more walking". Walk {D} and bring proof, in the form of mild leg pain.',
  ],
};

export const QUEST_TITLES = {
  delivery: 'Delivery',
  pestControl: 'Pest Control',
  zoneClearing: 'Zone Clearing',
  errands: 'Errands',
  bounty: 'Neighbourhood Watch',
  patrol: 'Step Count',
};
