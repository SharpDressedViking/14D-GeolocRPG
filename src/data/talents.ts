import type { AttrId, ClassId } from '../types';

/**
 * Talent cones (design doc "Progressione dei personaggi").
 * Each class has a cone of 10 talents in rings of 1/2/3/4. A ring opens once any one talent
 * of the ring before it (same cone) is learned; `parent` is only the drawn link, not a requirement.
 * Actives are abilities usable in combat; passives are always on.
 */

export type AbilityTarget = 'enemy' | 'allEnemies' | 'ally' | 'allAllies' | 'self';

export interface AbilityDef {
  id: string;
  name: string;
  cost: { caffeine?: number; patience?: number; dignityPct?: number; dignity?: { base: number; perLevel: number } };
  target: AbilityTarget;
  /** Damage type: physical (Audacity-style) or mental. Support abilities have none. */
  type?: 'physical' | 'mental';
  /** Stat that scales the ability's damage or healing. */
  scale?: AttrId;
  desc: string;
}

export interface TalentDef {
  id: string;
  name: string;
  cone: ClassId;
  ring: 1 | 2 | 3 | 4;
  parent?: string;
  kind: 'active' | 'passive';
  desc: string;
  /** Actives only. */
  ability?: Omit<AbilityDef, 'id' | 'name' | 'desc'>;
}

/** Hexagon order, clockwise. Each class has two neighbours and one opposite. */
export const HEX: ClassId[] = ['barbarian', 'rogue', 'cleric', 'bard', 'wizard', 'warrior'];

/** The class across the hexagon (the tutorial's free companion is of this class: user, 19/12). */
export function oppositeClass(c: ClassId): ClassId {
  return HEX[(HEX.indexOf(c) + 3) % HEX.length];
}

export function hexDistance(a: ClassId, b: ClassId): number {
  const d = Math.abs(HEX.indexOf(a) - HEX.indexOf(b));
  return Math.min(d, 6 - d);
}

/** Talent point cost of a talent in `cone` for a character of class `own`; null = forbidden. */
export function coneCost(own: ClassId, cone: ClassId): number | null {
  const d = hexDistance(own, cone);
  return d <= 1 ? 1 : d === 2 ? 2 : null;
}

const T = (
  cone: ClassId,
  ring: 1 | 2 | 3 | 4,
  parent: string | undefined,
  id: string,
  name: string,
  desc: string,
  ability?: TalentDef['ability'],
): TalentDef => ({ id, name, cone, ring, parent, kind: ability ? 'active' : 'passive', desc, ability });

// Listed depth-first: left branch before right branch, as in the design doc.
const LIST: TalentDef[] = [
  // ---------- Traffic Barbarian (left: Thick Skin, toward Warrior; right: Audacity, toward Rogue)
  T('barbarian', 1, undefined, 'roadRage', 'Road Rage', 'Huge damage. Costs Dignity, refunded if it knocks the enemy out.', { cost: { caffeine: 15, dignity: { base: 8, perLevel: 1.3 } }, target: 'enemy', type: 'physical', scale: 'audacity' }),
  T('barbarian', 2, 'roadRage', 'doubleParking', 'Double Parking', 'Draws most enemy attacks and takes 60% less damage until the end of your 2nd turn after this one.', { cost: { caffeine: 10 }, target: 'self' }),
  T('barbarian', 3, 'doubleParking', 'bullBar', 'Bull Bar', 'Enemies that hit you take a little damage back.'),
  T('barbarian', 4, 'bullBar', 'towTruck', 'Tow Truck', 'Some damage; the enemy is towed away and loses its next turn (80%).', { cost: { caffeine: 14 }, target: 'enemy', type: 'physical', scale: 'audacity' }),
  T('barbarian', 3, 'doubleParking', 'insuranceFraud', 'Insurance Fraud', 'Below 25% Dignity you take 20% less damage.'),
  T('barbarian', 4, 'insuranceFraud', 'suvEnergy', 'SUV Energy', '+15% max Dignity.'),
  T('barbarian', 2, 'roadRage', 'leadedFuel', 'Leaded Fuel', '+10% physical damage.'),
  T('barbarian', 3, 'leadedFuel', 'hornBlast', 'Horn Blast', 'Damage, 30% chance of Exhaustion.', { cost: { caffeine: 6 }, target: 'enemy', type: 'physical', scale: 'audacity' }),
  T('barbarian', 4, 'hornBlast', 'rushHour', 'Rush Hour', 'Physical damage to every enemy.', { cost: { caffeine: 18 }, target: 'allEnemies', type: 'physical', scale: 'audacity' }),
  T('barbarian', 4, 'hornBlast', 'honkReflex', 'Honk Reflex', 'Your first hit in every fight is critical.'),

  // ---------- Self-Checkout Rogue (left: Audacity, toward Barbarian; right: Commuter Reflexes, toward Cleric)
  T('rogue', 1, undefined, 'unexpectedItem', 'Unexpected Item in Bagging Area', 'Light damage, restores 4% max Dignity, and steals a few coins (sometimes an item).', { cost: { caffeine: 6 }, target: 'enemy', type: 'physical', scale: 'audacity' }),
  T('rogue', 2, 'unexpectedItem', 'skipQueue', 'Skip the Queue', 'Quick hit, then act again right away (not from the extra turn itself).', { cost: { caffeine: 10 }, target: 'enemy', type: 'physical', scale: 'audacity' }),
  T('rogue', 3, 'skipQueue', 'cartRam', 'Shopping Cart Ram', 'Heavy hit based on Commuter Reflexes, high critical chance.', { cost: { caffeine: 14 }, target: 'enemy', type: 'physical', scale: 'reflexes' }),
  T('rogue', 4, 'cartRam', 'clearanceSale', 'Clearance Sale', 'Hits every enemy, harder the more they are already hurt.', { cost: { caffeine: 16 }, target: 'allEnemies', type: 'physical', scale: 'reflexes' }),
  T('rogue', 4, 'cartRam', 'fakeReceipt', 'Fake Receipt', 'After you dodge, your next hit is critical.'),
  T('rogue', 2, 'unexpectedItem', 'loyaltyCard', 'Loyalty Card', '+15% coins from fights.'),
  T('rogue', 3, 'loyaltyCard', 'priceTagSwap', 'Price Tag Swap', 'Shops cost 10% less.'),
  T('rogue', 4, 'priceTagSwap', 'fiveFinger', 'Five-Finger Discount', 'Steals can grab a weapon or accessory.'),
  T('rogue', 3, 'loyaltyCard', 'hoodieUp', 'Hoodie Up', '+15% dodge in the first round of a fight.'),
  T('rogue', 4, 'hoodieUp', 'securityTagTrap', 'Security Tag Trap', 'For 2 turns, the next enemy that attacks you gets stuck and loses its turn.', { cost: { caffeine: 8 }, target: 'self' }),

  // ---------- Ibuprofen Cleric (left: Commuter Reflexes, toward Rogue; right: Street Smarts, toward Bard)
  T('cleric', 1, undefined, 'takeTwo', 'Take Two With Water', 'Heals one ally and removes their status effects.', { cost: { patience: 18 }, target: 'ally', scale: 'streetSmarts' }),
  T('cleric', 2, 'takeTwo', 'handSanitizer', 'Hand Sanitizer', 'One ally is immune to status effects for 2 turns.', { cost: { patience: 8 }, target: 'ally' }),
  T('cleric', 3, 'handSanitizer', 'firstAidKit', 'First Aid Kit Throw', 'Damage based on Street Smarts and a small heal for you.', { cost: { patience: 10 }, target: 'enemy', type: 'physical', scale: 'streetSmarts' }),
  T('cleric', 4, 'firstAidKit', 'sideEffects', 'Side Effects', 'Exhaustion and damage over 3 turns.', { cost: { patience: 12 }, target: 'enemy', type: 'mental', scale: 'streetSmarts' }),
  T('cleric', 4, 'firstAidKit', 'walkItOff', 'Walk It Off', 'After every fight you recover 10% Dignity.'),
  T('cleric', 2, 'takeTwo', 'expiredPrescription', 'Expired Prescription', 'Your heals have a 20% chance to heal double.'),
  T('cleric', 3, 'expiredPrescription', 'readsLeaflet', 'Reads the Leaflet', '+20% status resistance for the whole party.'),
  T('cleric', 4, 'readsLeaflet', 'groupPharmacy', 'Group Prescription', 'Heals the whole party.', { cost: { patience: 18 }, target: 'allAllies', scale: 'streetSmarts' }),
  T('cleric', 3, 'expiredPrescription', 'pharmacyPoints', 'Pharmacy Points', 'Items you use restore 25% more.'),
  T('cleric', 4, 'pharmacyPoints', 'placebo', 'Placebo', 'Once per fight, a hit that would KO you leaves you at 1 Dignity.'),

  // ---------- Aperitivo Bard (left: Street Smarts, toward Cleric; right: Small Talk, toward Wizard)
  T('bard', 1, undefined, 'happyHour', 'Happy Hour', 'The party recovers Dignity and deals +30% damage for 3 turns.', { cost: { patience: 10 }, target: 'allAllies', scale: 'streetSmarts' }),
  T('bard', 2, 'happyHour', 'leftOnRead', 'Left on Read', 'Mental damage based on Small Talk.', { cost: { patience: 7 }, target: 'enemy', type: 'mental', scale: 'smallTalk' }),
  T('bard', 3, 'leftOnRead', 'bottomlessSpritz', 'Bottomless Spritz', "The Bard's buffs last one turn longer."),
  T('bard', 4, 'bottomlessSpritz', 'regularCustomer', 'Regular Customer', 'Tavern rests and companions cost 15% less.'),
  T('bard', 4, 'bottomlessSpritz', 'lifeOfParty', 'Life of the Party', 'One more companion in the party.'),
  T('bard', 3, 'leftOnRead', 'toast', 'Toast to Friendship', 'Light heal and -25% damage taken for the party, 3 turns.', { cost: { patience: 12 }, target: 'allAllies', scale: 'streetSmarts' }),
  T('bard', 4, 'toast', 'karaoke', 'Karaoke Night', 'The party deals +40% damage for 3 turns. Costs Dignity.', { cost: { caffeine: 16, dignityPct: 10 }, target: 'allAllies' }),
  T('bard', 2, 'happyHour', 'anecdote', 'Unsolicited Anecdote', 'Light mental damage; 50% chance the enemy loses its next 2 turns (1 for bosses).', { cost: { caffeine: 8 }, target: 'enemy', type: 'mental', scale: 'smallTalk' }),
  T('bard', 3, 'anecdote', 'nameDropper', 'Name Dropper', 'Your distractions and debuffs succeed 20% more often.'),
  T('bard', 4, 'nameDropper', 'compliment', 'Passive-Aggressive Compliment', 'Heavy damage based on Small Talk; the enemy loses its defence for 3 turns.', { cost: { patience: 15 }, target: 'enemy', type: 'mental', scale: 'smallTalk' }),

  // ---------- Excel Wizard (left: Small Talk, toward Bard; right: Bureaucratese, toward Warrior)
  T('wizard', 1, undefined, 'vlookup', 'VLOOKUP', 'Mental damage that ignores defence; the enemy stays exposed for 2 turns.', { cost: { patience: 5 }, target: 'enemy', type: 'mental', scale: 'bureaucratese' }),
  T('wizard', 2, 'vlookup', 'perMyLastEmail', 'Per My Last Email', 'Mental damage; the enemy deals 50% less damage for 3 turns.', { cost: { patience: 8 }, target: 'enemy', type: 'mental', scale: 'bureaucratese' }),
  T('wizard', 3, 'perMyLastEmail', 'circularRef', 'Circular Reference', 'The enemy is confused for 3 turns (90%) and may hit itself (80%).', { cost: { patience: 12 }, target: 'enemy' }),
  T('wizard', 4, 'circularRef', 'mandatoryMeeting', 'Mandatory Meeting', 'Every enemy loses its next turn (bosses 50%). Costs a lot of Patience.', { cost: { patience: 30 }, target: 'allEnemies' }),
  T('wizard', 3, 'perMyLastEmail', 'calendarInvite', 'Calendar Invite', 'Your debuffs last one turn longer.'),
  T('wizard', 4, 'calendarInvite', 'outOfOffice', 'Out of Office', 'Once per fight, you completely avoid an attack.'),
  T('wizard', 2, 'vlookup', 'keyboardShortcuts', 'Keyboard Shortcuts', 'Mental abilities cost 30% less.'),
  T('wizard', 3, 'keyboardShortcuts', 'pivotTable', 'Pivot Table', '+20% mental damage.'),
  T('wizard', 4, 'pivotTable', 'replyAll', 'Reply All', 'Mental damage to every enemy.', { cost: { patience: 18 }, target: 'allEnemies', type: 'mental', scale: 'bureaucratese' }),
  T('wizard', 4, 'pivotTable', 'macroEnabled', 'Macro Enabled', '20% of the time an ability costs nothing.'),

  // ---------- Keyboard Warrior (left: Bureaucratese, toward Wizard; right: Thick Skin, toward Barbarian)
  T('warrior', 1, undefined, 'wellActually', 'Well, Actually', 'Mental damage based on Thick Skin; draws most enemy attacks until the end of your next turn.', { cost: { caffeine: 6 }, target: 'enemy', type: 'mental', scale: 'thickSkin' }),
  T('warrior', 2, 'wellActually', 'source', 'Source?', 'Small mental damage + Embarrassed (takes +25% damage).', { cost: { patience: 8 }, target: 'enemy', type: 'mental', scale: 'bureaucratese' }),
  T('warrior', 3, 'source', 'wallOfText', 'Wall of Text', 'Mental damage that grows every time you repeat it in a fight.', { cost: { caffeine: 12 }, target: 'enemy', type: 'mental', scale: 'bureaucratese' }),
  T('warrior', 4, 'wallOfText', 'commentWar', 'Comment Section War', 'Draws most enemy attacks until the end of your 2nd turn after this one; -7.5% damage taken per enemy (max -40%).', { cost: { caffeine: 16 }, target: 'self' }),
  T('warrior', 4, 'wallOfText', 'doxxing', 'Doxxing Threat', 'The enemy deals 50% less damage for 4 turns.', { cost: { patience: 8 }, target: 'enemy' }),
  T('warrior', 2, 'wellActually', 'blockedReported', 'Blocked & Reported', '-28% damage taken.'),
  T('warrior', 3, 'blockedReported', 'neverWrong', 'Never Wrong', 'Immune to Exhaustion and Embarrassed.'),
  T('warrior', 4, 'neverWrong', 'touchGrass', 'Touch Grass Immunity', 'Below 25% Dignity your abilities cost half.'),
  T('warrior', 3, 'blockedReported', 'ratiod', "Ratio'd", 'When hit, you deal 15% of the damage back as mental damage.'),
  T('warrior', 4, 'ratiod', 'anonymous', 'Anonymous Account', 'Lose half as many coins when defeated.'),
];

export const TALENTS: Record<string, TalentDef> = Object.fromEntries(LIST.map((t) => [t.id, t]));
export const TALENT_IDS = LIST.map((t) => t.id);

export function coneTalents(cone: ClassId): TalentDef[] {
  return LIST.filter((t) => t.cone === cone);
}
export function coneRoot(cone: ClassId): TalentDef {
  return LIST.find((t) => t.cone === cone && t.ring === 1)!;
}

/**
 * Abilities of unique companions (spared campaign bosses, data/uniques.ts). Not in any cone:
 * they come with the companion's fixed progression and nobody else can learn them.
 */
export const UNIQUE_ABILITIES: AbilityDef[] = [
  { id: 'pointOfOrder', name: 'Point of Order!', cost: { caffeine: 12 }, target: 'enemy', type: 'mental', scale: 'bureaucratese',
    desc: 'Mental damage; 60% chance the enemy loses its next turn (less on bosses).' },
  { id: 'motionCarried', name: 'Motion Carried', cost: { patience: 12 }, target: 'allAllies',
    desc: 'The party recovers Dignity and takes 25% less damage for 3 turns.' },
  { id: 'readMinutes', name: 'Reading of the Minutes', cost: { caffeine: 18 }, target: 'allEnemies', type: 'mental', scale: 'bureaucratese',
    desc: 'Mental damage to every enemy, 30% chance each of Exhaustion.' },
  { id: 'secondCall', name: 'Second Call', cost: { patience: 14 }, target: 'self',
    desc: 'Once per fight: a knocked-out party member gets back up with 30% Dignity.' },
  { id: 'adjourned', name: 'Meeting Adjourned', cost: { caffeine: 16 }, target: 'allEnemies',
    desc: 'Once per fight: 90% chance each enemy loses its next turn (70% for bosses).' },
];

/** Every active talent as a combat ability, plus the unique companions' own. */
export const ABILITIES: Record<string, AbilityDef> = Object.fromEntries([
  ...LIST.filter((t) => t.ability).map((t) => [t.id, { id: t.id, name: t.name, desc: t.desc, ...t.ability! }]),
  ...UNIQUE_ABILITIES.map((a) => [a.id, a]),
]);
