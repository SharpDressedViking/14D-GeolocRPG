import type { AttrId } from '../types';

export type Temperament = 'attack' | 'resistance' | 'healing' | 'support' | 'disruption';

export const TEMPERAMENT_ORDER: readonly Temperament[] = [
  'attack',
  'resistance',
  'healing',
  'support',
  'disruption',
] as const;

export interface BuildRow {
  temperament: Temperament | null;
  stats: readonly AttrId[];
  synergies: readonly string[];
  needs: readonly string[];
}

/**
 * DES-75 — Hidden companion build table.
 * One row for each of the 60 talents in `data/talents.ts`.
 * `synergies` is symmetric: if A names B, B names A.
 * `temperament: null` means never chosen by a build (`lifeOfParty`, `anonymous`).
 */
export const BUILDS: Record<string, BuildRow> = {
  // ---------- Traffic Barbarian ----------
  roadRage: {
    temperament: 'attack',
    stats: ['audacity', 'thickSkin'],
    synergies: ['suvEnergy', 'leadedFuel', 'honkReflex', 'fakeReceipt'],
    needs: [],
  },
  doubleParking: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: ['bullBar', 'securityTagTrap', 'blockedReported', 'ratiod'],
    needs: [],
  },
  bullBar: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: ['doubleParking', 'wellActually', 'commentWar'],
    needs: [],
  },
  towTruck: {
    temperament: 'disruption',
    stats: ['audacity'],
    synergies: ['leadedFuel', 'nameDropper'],
    needs: [],
  },
  insuranceFraud: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: ['placebo', 'touchGrass'],
    needs: [],
  },
  suvEnergy: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: ['roadRage', 'karaoke'],
    needs: [],
  },
  leadedFuel: {
    temperament: 'attack',
    stats: ['audacity'],
    synergies: [
      'roadRage',
      'towTruck',
      'hornBlast',
      'rushHour',
      'unexpectedItem',
      'skipQueue',
      'cartRam',
      'clearanceSale',
      'firstAidKit',
    ],
    needs: [],
  },
  hornBlast: {
    temperament: 'attack',
    stats: ['audacity'],
    synergies: ['leadedFuel', 'nameDropper', 'calendarInvite'],
    needs: [],
  },
  rushHour: {
    temperament: 'attack',
    stats: ['audacity'],
    synergies: ['leadedFuel'],
    needs: [],
  },
  honkReflex: {
    temperament: 'attack',
    stats: ['audacity'],
    synergies: ['roadRage', 'cartRam'],
    needs: [],
  },

  // ---------- Self-Checkout Rogue ----------
  unexpectedItem: {
    temperament: 'attack',
    stats: ['audacity'],
    synergies: ['leadedFuel', 'fiveFinger'],
    needs: [],
  },
  skipQueue: {
    temperament: 'attack',
    stats: ['audacity'],
    synergies: ['leadedFuel', 'fakeReceipt'],
    needs: [],
  },
  cartRam: {
    temperament: 'attack',
    stats: ['reflexes'],
    synergies: ['leadedFuel', 'honkReflex', 'fakeReceipt'],
    needs: [],
  },
  clearanceSale: {
    temperament: 'attack',
    stats: ['reflexes'],
    synergies: ['leadedFuel'],
    needs: [],
  },
  fakeReceipt: {
    temperament: 'attack',
    stats: ['reflexes'],
    synergies: ['roadRage', 'skipQueue', 'cartRam', 'hoodieUp'],
    needs: [],
  },
  loyaltyCard: {
    temperament: 'support',
    stats: [],
    synergies: [],
    needs: [],
  },
  priceTagSwap: {
    temperament: 'support',
    stats: [],
    synergies: ['regularCustomer'],
    needs: [],
  },
  fiveFinger: {
    temperament: 'support',
    stats: [],
    synergies: ['unexpectedItem'],
    needs: ['unexpectedItem'],
  },
  hoodieUp: {
    temperament: 'resistance',
    stats: ['reflexes'],
    synergies: ['fakeReceipt'],
    needs: [],
  },
  securityTagTrap: {
    temperament: 'disruption',
    stats: [],
    synergies: ['doubleParking', 'wellActually', 'commentWar'],
    needs: [],
  },

  // ---------- Ibuprofen Cleric ----------
  takeTwo: {
    temperament: 'healing',
    stats: ['streetSmarts'],
    synergies: ['expiredPrescription'],
    needs: [],
  },
  handSanitizer: {
    temperament: 'healing',
    stats: [],
    synergies: [],
    needs: [],
  },
  firstAidKit: {
    temperament: 'attack',
    stats: ['streetSmarts'],
    synergies: ['leadedFuel', 'expiredPrescription'],
    needs: [],
  },
  sideEffects: {
    temperament: 'disruption',
    stats: ['streetSmarts'],
    synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'],
    needs: [],
  },
  walkItOff: {
    temperament: 'healing',
    stats: ['thickSkin'],
    synergies: [],
    needs: [],
  },
  expiredPrescription: {
    temperament: 'healing',
    stats: ['streetSmarts'],
    synergies: ['takeTwo', 'firstAidKit', 'groupPharmacy', 'happyHour', 'toast'],
    needs: ['takeTwo', 'groupPharmacy', 'toast', 'firstAidKit', 'happyHour'],
  },
  readsLeaflet: {
    temperament: 'support',
    stats: ['streetSmarts'],
    synergies: [],
    needs: [],
  },
  groupPharmacy: {
    temperament: 'healing',
    stats: ['streetSmarts'],
    synergies: ['expiredPrescription', 'macroEnabled'],
    needs: [],
  },
  pharmacyPoints: {
    temperament: 'healing',
    stats: [],
    synergies: [],
    needs: [],
  },
  placebo: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: ['insuranceFraud', 'touchGrass'],
    needs: [],
  },

  // ---------- Aperitivo Bard ----------
  happyHour: {
    temperament: 'support',
    stats: ['streetSmarts'],
    synergies: ['expiredPrescription', 'bottomlessSpritz'],
    needs: [],
  },
  leftOnRead: {
    temperament: 'attack',
    stats: ['smallTalk'],
    synergies: ['keyboardShortcuts', 'pivotTable'],
    needs: [],
  },
  bottomlessSpritz: {
    temperament: 'support',
    stats: [],
    synergies: ['happyHour', 'toast', 'karaoke'],
    needs: ['happyHour', 'toast', 'karaoke'],
  },
  toast: {
    temperament: 'healing',
    stats: ['streetSmarts'],
    synergies: ['expiredPrescription', 'bottomlessSpritz'],
    needs: [],
  },
  karaoke: {
    temperament: 'support',
    stats: ['audacity', 'thickSkin'],
    synergies: ['suvEnergy', 'bottomlessSpritz', 'macroEnabled'],
    needs: [],
  },
  regularCustomer: {
    temperament: 'support',
    stats: [],
    synergies: ['priceTagSwap'],
    needs: [],
  },
  lifeOfParty: {
    temperament: null,
    stats: [],
    synergies: [],
    needs: [],
  },
  anecdote: {
    temperament: 'disruption',
    stats: ['smallTalk'],
    synergies: ['nameDropper'],
    needs: [],
  },
  nameDropper: {
    temperament: 'disruption',
    stats: ['smallTalk'],
    synergies: ['towTruck', 'hornBlast', 'anecdote', 'circularRef', 'mandatoryMeeting'],
    needs: ['anecdote', 'towTruck', 'hornBlast', 'circularRef', 'mandatoryMeeting'],
  },
  compliment: {
    temperament: 'attack',
    stats: ['smallTalk'],
    synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'],
    needs: [],
  },

  // ---------- Excel Wizard ----------
  vlookup: {
    temperament: 'attack',
    stats: ['bureaucratese'],
    synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'],
    needs: [],
  },
  perMyLastEmail: {
    temperament: 'disruption',
    stats: ['bureaucratese'],
    synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'],
    needs: [],
  },
  circularRef: {
    temperament: 'disruption',
    stats: ['smallTalk'],
    synergies: ['nameDropper', 'calendarInvite'],
    needs: [],
  },
  mandatoryMeeting: {
    temperament: 'disruption',
    stats: ['smallTalk'],
    synergies: ['nameDropper', 'macroEnabled'],
    needs: [],
  },
  calendarInvite: {
    temperament: 'disruption',
    stats: [],
    synergies: [
      'hornBlast',
      'sideEffects',
      'compliment',
      'vlookup',
      'perMyLastEmail',
      'circularRef',
      'source',
      'doxxing',
    ],
    needs: [
      'vlookup',
      'perMyLastEmail',
      'circularRef',
      'source',
      'doxxing',
      'sideEffects',
      'hornBlast',
      'compliment',
    ],
  },
  outOfOffice: {
    temperament: 'resistance',
    stats: [],
    synergies: [],
    needs: [],
  },
  keyboardShortcuts: {
    temperament: 'attack',
    stats: ['bureaucratese'],
    synergies: [
      'sideEffects',
      'leftOnRead',
      'compliment',
      'vlookup',
      'perMyLastEmail',
      'replyAll',
      'wellActually',
      'source',
      'wallOfText',
    ],
    needs: [
      'vlookup',
      'perMyLastEmail',
      'replyAll',
      'leftOnRead',
      'compliment',
      'sideEffects',
      'wellActually',
      'source',
      'wallOfText',
    ],
  },
  pivotTable: {
    temperament: 'attack',
    stats: ['bureaucratese'],
    synergies: [
      'sideEffects',
      'leftOnRead',
      'compliment',
      'vlookup',
      'perMyLastEmail',
      'replyAll',
      'wellActually',
      'source',
      'wallOfText',
    ],
    needs: [
      'vlookup',
      'perMyLastEmail',
      'replyAll',
      'leftOnRead',
      'compliment',
      'sideEffects',
      'wellActually',
      'source',
      'wallOfText',
    ],
  },
  replyAll: {
    temperament: 'attack',
    stats: ['bureaucratese'],
    synergies: ['keyboardShortcuts', 'pivotTable', 'macroEnabled'],
    needs: [],
  },
  macroEnabled: {
    temperament: 'attack',
    stats: [],
    synergies: ['groupPharmacy', 'karaoke', 'mandatoryMeeting', 'replyAll'],
    needs: [],
  },

  // ---------- Keyboard Warrior ----------
  wellActually: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: [
      'bullBar',
      'securityTagTrap',
      'keyboardShortcuts',
      'pivotTable',
      'commentWar',
      'blockedReported',
      'ratiod',
    ],
    needs: [],
  },
  source: {
    temperament: 'disruption',
    stats: ['bureaucratese'],
    synergies: ['calendarInvite', 'keyboardShortcuts', 'pivotTable'],
    needs: [],
  },
  wallOfText: {
    temperament: 'attack',
    stats: ['bureaucratese'],
    synergies: ['keyboardShortcuts', 'pivotTable'],
    needs: [],
  },
  commentWar: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: ['bullBar', 'securityTagTrap', 'wellActually', 'blockedReported', 'ratiod'],
    needs: [],
  },
  doxxing: {
    temperament: 'disruption',
    stats: [],
    synergies: ['calendarInvite'],
    needs: [],
  },
  blockedReported: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: ['doubleParking', 'wellActually', 'commentWar'],
    needs: [],
  },
  neverWrong: {
    temperament: 'resistance',
    stats: [],
    synergies: [],
    needs: [],
  },
  touchGrass: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: ['insuranceFraud', 'placebo'],
    needs: [],
  },
  ratiod: {
    temperament: 'resistance',
    stats: ['thickSkin'],
    synergies: ['doubleParking', 'wellActually', 'commentWar'],
    needs: [],
  },
  anonymous: {
    temperament: null,
    stats: [],
    synergies: [],
    needs: [],
  },
};
