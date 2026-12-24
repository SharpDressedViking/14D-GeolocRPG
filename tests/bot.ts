import {
  abilityCost,
  act,
  alive,
  canAfford,
  current,
  hp,
  maxHp,
  stepAuto,
  type Battle,
  type Combatant,
} from '../src/combat';
type PlayerAction = Parameters<typeof act>[2];
import {
  attackPower,
  canLearn,
  hasTalent,
  learnTalent,
  scaleMult,
  spendPoint,
  unlockedAbilities,
} from '../src/character';
import { CLASSES } from '../src/data/classes';
import { ABILITIES, coneTalents, TALENT_IDS, UNIQUE_ABILITIES } from '../src/data/talents';
import type { AttrId, Character, GameState } from '../src/types';

/** Manual damage-ability coefficients from DES-79. */
export const DAMAGE_COEFFS: Record<string, number> = {
  roadRage: 3.3,
  towTruck: 1.2,
  hornBlast: 1.4,
  rushHour: 1.6,
  unexpectedItem: 0.95,
  skipQueue: 1.9,
  leftOnRead: 2,
  cartRam: 2.1,
  clearanceSale: 1.3,
  firstAidKit: 1,
  compliment: 3.3,
  vlookup: 2.3,
  perMyLastEmail: 2,
  anecdote: 1.1,
  replyAll: 1.3,
  wellActually: 1.65,
  source: 0.8,
  wallOfText: 2.5,
  pointOfOrder: 1.6,
  readMinutes: 1.6,
};

const HEAL_GROUP_ORDER = ['groupPharmacy', 'toast', 'motionCarried'] as const;
const HEAL_SINGLE_ORDER = ['takeTwo', 'groupPharmacy', 'toast'] as const;
const TAUNT_ORDER = ['commentWar', 'wellActually'] as const;
const SUPPORT_ORDER = [
  'happyHour',
  'karaoke',
  'toast',
  'motionCarried',
  'doubleParking',
  'commentWar',
  'securityTagTrap',
  'anecdote',
  'circularRef',
  'doxxing',
  'mandatoryMeeting',
  'sideEffects',
] as const;

const TALENT_ORDER = new Map<string, number>([
  ...TALENT_IDS.map((id, i) => [id, i] as const),
  ...UNIQUE_ABILITIES.map((a, i) => [a.id, TALENT_IDS.length + i] as const),
]);

function quota(c: Combatant): number {
  return hp(c) / Math.max(1, maxHp(c));
}

function lowestHp(list: Combatant[]): Combatant {
  return list.reduce((a, b) => (hp(b) < hp(a) ? b : a), list[0]);
}

function highestHp(list: Combatant[]): Combatant {
  return list.reduce((a, b) => (hp(b) > hp(a) ? b : a), list[0]);
}

/**
 * Choose the next player action following DES-79.
 * Never depends on the order in which talents were learned, and never reads threat.
 */
export function chooseAction(b: Battle, actor: Combatant, useAbilities = true): PlayerAction {
  const ch = actor.char!;
  const enemies = b.enemies.filter(alive);
  const minEnemy = lowestHp(enemies);
  const maxEnemy = highestHp(enemies);

  if (!useAbilities) {
    return { type: 'attack', target: minEnemy.key };
  }

  const usable = new Set(unlockedAbilities(ch).filter((id) => canAfford(ch, id)));
  const standing = b.party.filter(alive);
  const worst = standing.reduce((a, p) => (quota(p) < quota(a) ? p : a), standing[0]);

  // 1. Rialzare: secondCall if any party member is KO.
  if (usable.has('secondCall') && !(actor.uses?.secondCall ?? 0) && b.party.some((p) => !alive(p))) {
    return { type: 'ability', id: 'secondCall' };
  }

  // 2. Aggiornare: adjourned if at least 2 enemies are standing.
  if (usable.has('adjourned') && !(actor.uses?.adjourned ?? 0) && enemies.length >= 2) {
    return { type: 'ability', id: 'adjourned' };
  }

  // 3. Cura.
  let heal: string | undefined;
  if (standing.filter((p) => quota(p) < 0.65).length >= 2) {
    heal = HEAL_GROUP_ORDER.find((id) => usable.has(id));
  }
  if (!heal && quota(worst) < 0.45) {
    heal = HEAL_SINGLE_ORDER.find((id) => usable.has(id));
  }
  if (heal) {
    return {
      type: 'ability',
      id: heal,
      target: ABILITIES[heal].target === 'ally' ? worst.key : undefined,
    };
  }

  // 4. Attirare.
  const taunt = TAUNT_ORDER.find((id) => usable.has(id));
  if (
    taunt &&
    standing.length >= 2 &&
    (actor.statuses.spotlight ?? 0) <= 1 &&
    quota(actor) > 0.3 &&
    quota(actor) > quota(worst) &&
    quota(worst) < 0.6
  ) {
    return {
      type: 'ability',
      id: taunt,
      target: ABILITIES[taunt].target === 'enemy' ? minEnemy.key : undefined,
    };
  }

  // 5. Supporto.
  const usedCount = Object.values(actor.uses ?? {}).reduce((sum, n) => sum + n, 0);
  if (b.round >= 1 && b.round <= 4 && usedCount % 2 === 0) {
    const support = SUPPORT_ORDER.find((id) => usable.has(id) && !(actor.uses?.[id] ?? 0));
    if (support) {
      return {
        type: 'ability',
        id: support,
        target: ABILITIES[support].target === 'enemy' ? maxEnemy.key : undefined,
      };
    }
  }

  // 6. Attacco: highest value; tie-break plain attack first, then data/talents.ts order.
  const hasLeadedFuel = hasTalent(ch, 'leadedFuel');
  const hasPivotTable = hasTalent(ch, 'pivotTable');
  const hasTakeTwo = hasTalent(ch, 'takeTwo');
  const takeTwoPatience = hasTakeTwo ? abilityCost(ch, 'takeTwo').patience : 0;
  const audScale = scaleMult(ch, 'audacity');

  let bestScore = hasLeadedFuel ? 1.1 : 1;
  let bestAction: PlayerAction = { type: 'attack', target: minEnemy.key };

  const candidates = [...usable]
    .filter((id) => Object.prototype.hasOwnProperty.call(DAMAGE_COEFFS, id))
    .sort((a, z) => (TALENT_ORDER.get(a) ?? Number.MAX_SAFE_INTEGER) - (TALENT_ORDER.get(z) ?? Number.MAX_SAFE_INTEGER));

  for (const id of candidates) {
    const def = ABILITIES[id];
    const cost = abilityCost(ch, id);

    // Exclude if it costs Patience, actor knows takeTwo, and actor could no longer afford takeTwo after.
    if (cost.patience > 0 && hasTakeTwo && ch.cur.patience - cost.patience < takeTwoPatience) {
      continue;
    }

    // Exclude roadRage if it would drop Dignity below 35% max and wouldn't KO the target.
    if (id === 'roadRage') {
      const wouldDropBelow35 = hp(actor) - cost.dignity < maxHp(actor) * 0.35;
      const estimatedDmg = attackPower(ch) * 2.4 * audScale;
      if (wouldDropBelow35 && estimatedDmg < hp(minEnemy)) {
        continue;
      }
    }

    const scaleId = def.scale ?? 'audacity';
    let score = DAMAGE_COEFFS[id] * (scaleMult(ch, scaleId) / audScale);
    if (def.type === 'physical' && hasLeadedFuel) score *= 1.1;
    if (def.type === 'mental' && hasPivotTable) score *= 1.15;
    if (def.target === 'allEnemies') score *= enemies.length;

    if (score > bestScore) {
      bestScore = score;
      bestAction = {
        type: 'ability',
        id,
        target: def.target === 'enemy' ? minEnemy.key : undefined,
      };
    }
  }

  return bestAction;
}

/**
 * Deterministic player progression for balance simulations (DES-62):
 * alternates stat points between the two highest starting stats (starting with the highest),
 * and learns own-class talents from inner ring out, actives before passives, then data/talents.ts order.
 */
export function fixedSpend(c: Character): void {
  const base = CLASSES[c.classId].attrs;
  const topTwo = (Object.keys(base) as AttrId[]).sort((a, b) => base[b] - base[a]).slice(0, 2);
  while (c.statPoints > 0) {
    const d0 = c.attrs[topTwo[0]] - base[topTwo[0]];
    const d1 = c.attrs[topTwo[1]] - base[topTwo[1]];
    const pick = d0 <= d1 ? topTwo[0] : topTwo[1];
    if (!spendPoint(c, pick)) break;
  }

  const order = new Map(TALENT_IDS.map((id, i) => [id, i]));
  const talents = [...coneTalents(c.classId)].sort((a, b) => {
    if (a.ring !== b.ring) return a.ring - b.ring;
    if (a.kind !== b.kind) return a.kind === 'active' ? -1 : 1;
    return (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
  });

  while (c.talentPoints > 0) {
    const next = talents.find((t) => !c.talents.includes(t.id) && canLearn(c, t.id).ok);
    if (!next || !learnTalent(c, next.id)) break;
  }
}

/** Autopilot used by tests and balance simulations (DES-79). Stops after 800 steps. */
export function autoplay(b: Battle, s: GameState, useAbilities = true): void {
  let guard = 0;
  while (b.phase !== 'over' && guard++ < 800) {
    if (b.phase === 'auto') {
      stepAuto(b, s);
      continue;
    }
    const actor = current(b)!;
    act(b, s, chooseAction(b, actor, useAbilities));
  }
}
