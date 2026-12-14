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
  ],
  zoneClearing: [
    'Hostile Zones pop up somewhere new every day. Find one and clear it, boss included. Bring sensible shoes.',
    'The regulars say the neighbourhood is "not what it used to be". Clear a Hostile Zone to restore order.',
  ],
  errands: [
    'Your aunt needs things from {N} different {T}s. Don\'t ask why. Just visit them.',
    'A loyalty card needs stamps from {N} different {T}s. The prize is a mug. Probably.',
  ],
};

export const QUEST_TITLES = {
  delivery: 'Delivery',
  pestControl: 'Pest Control',
  zoneClearing: 'Zone Clearing',
  errands: 'Errands',
};
