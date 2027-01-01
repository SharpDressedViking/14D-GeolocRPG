import { guideOnQuestTurnedIn, guideTavernExtras } from './guide';
import { noteCoins, noteQuestDone } from './journal';
import { income } from './data/economy';
import { ENEMIES, enemiesForLevel } from './data/enemies';
import { COOLDOWNS_MS, HIRE_ODDS, PLACES } from './data/places';
import { QUEST_TEXTS, QUEST_TITLES } from './data/text';
import { DELIVERY_CARGO, GUILD_BONUS, QUEST_GIVERS } from './data/subtypes';
import { createCompanion, randomCompanion } from './build';
import { oppositeClass } from './data/talents';
import { baseShareXp, gainXp, questCoinMult, recruitCost } from './character';
import { CLASSES } from './data/classes';
import { DROP_ODDS } from './data/gear';
import { EPITHETS, FIRST_NAMES } from './data/text';
import { DROP_POOL, gearLabel, grantGear, makeGear, rollCascade } from './gear';
import { addLog, MAX_ACTIVE_QUESTS, maxCompanions, party, partyDiscount } from './state';
import type { Character, ClassId, GameState, PlaceType, Poi, Quest, QuestBonus, QuestKind, TavernOffer } from './types';
import { knownOffStreet } from './roads';
import { distance, formatDistance, pick, randInt, shuffle, uid } from './util';

const ERRAND_TYPES: PlaceType[] = ['tavern', 'emporium', 'alchemist', 'armorer', 'travel', 'guild'];

function fill(t: string, v: Record<string, string | number>): string {
  return t.replace(/\{(\w)\}/g, (_, k) => String(v[k] ?? `{${k}}`));
}

function rewardFor(metres: number, level: number): { coins: number; xp: number } {
  // 50-150 coins scaled by distance (0-1000 m), XP alongside.
  const f = Math.max(0, Math.min(1, metres / 1000));
  return { coins: income(50 + 100 * f), xp: Math.round((30 + 50 * f) * (1 + 0.5 * (level - 1))) };
}

/** Generate a quest of the given kind, or null if there aren't enough suitable places. */
export function makeQuest(kind: QuestKind, from: Poi, pois: Poi[], level: number): Quest | null {
  const others = pois.filter((p) => p.id !== from.id && p.type !== 'hostile');
  switch (kind) {
    case 'delivery': {
      // Places known to be away from any street or path are left out (user, 21/12).
      const reachable = others.filter((p) => !knownOffStreet(p));
      if (reachable.length < 2) return null;
      const [a, b] = shuffle(reachable);
      const metres = distance(from, a) + distance(a, b);
      const r = rewardFor(metres, level);
      return {
        id: uid('q'), kind, title: QUEST_TITLES[kind], done: false,
        text: deliveryText(a, b),
        rewardCoins: r.coins, rewardXp: r.xp, pickupPoi: a, dropPoi: b, pickedUp: false,
      };
    }
    case 'pestControl': {
      const enemyId = pick(enemiesForLevel(level));
      const count = randInt(2, 4);
      const r = rewardFor(count * 330, level);
      return {
        id: uid('q'), kind, title: QUEST_TITLES[kind], done: false,
        text: fill(pick(QUEST_TEXTS.pestControl), { T: ENEMIES[enemyId].plural, N: count }),
        rewardCoins: r.coins, rewardXp: r.xp, enemyId, count, progress: 0,
      };
    }
    case 'zoneClearing': {
      // Zones move every day, so the quest accepts any of them.
      const r = rewardFor(1000, level);
      return {
        id: uid('q'), kind, title: QUEST_TITLES[kind], done: false,
        text: pick(QUEST_TEXTS.zoneClearing),
        rewardCoins: r.coins, rewardXp: r.xp,
      };
    }
    case 'errands': {
      const types = ERRAND_TYPES.filter((t) => others.filter((p) => p.type === t).length >= 2);
      if (types.length === 0) return null;
      const t = pick(types);
      const avail = others.filter((p) => p.type === t).length;
      const count = Math.min(avail, randInt(2, 3));
      const r = rewardFor(count * 300, level);
      return {
        id: uid('q'), kind, title: QUEST_TITLES[kind], done: false,
        text: fill(pick(QUEST_TEXTS.errands), { N: count, T: PLACES[t].name }),
        rewardCoins: r.coins, rewardXp: r.xp, placeType: t, count, visited: [],
      };
    }
    case 'bounty': {
      // Any enemy counts: easier to finish than Pest Control, so a bit less per fight.
      const count = randInt(4, 6);
      const r = rewardFor(count * 180, level);
      return {
        id: uid('q'), kind, title: QUEST_TITLES[kind], done: false,
        text: fill(pick(QUEST_TEXTS.bounty), { N: count }),
        rewardCoins: r.coins, rewardXp: r.xp, count, progress: 0,
      };
    }
    case 'patrol': {
      // Walk a distance, anywhere. Counted like the daily goals (GPS noise and vehicles filtered out).
      const metres = randInt(8, 15) * 100;
      const r = rewardFor(metres * 0.6, level);
      return {
        id: uid('q'), kind, title: QUEST_TITLES[kind], done: false,
        text: fill(pick(QUEST_TEXTS.patrol), { D: formatDistance(metres) }),
        rewardCoins: r.coins, rewardXp: r.xp, count: metres, progress: 0,
      };
    }
  }
}

/** A delivery whose next place can be reported "not reachable" today (once a day per quest, user 21/12). */
export function canReportDelivery(q: Quest, day: string): boolean {
  return q.kind === 'delivery' && !q.done && !q.tutorial && !!q.pickupPoi && !!q.dropPoi && q.rerollDay !== day;
}

/**
 * The delivery's next place (pickup, or drop-off once picked up) can't be reached: another one is picked,
 * of the same kind when possible, not necessarily closer. The reward stays the same.
 */
export function reportDeliveryUnreachable(q: Quest, pois: Poi[], day: string, ok: (p: Poi) => boolean = () => true): Poi | null {
  if (!canReportDelivery(q, day)) return null;
  const old = q.pickedUp ? q.dropPoi! : q.pickupPoi!;
  const other = q.pickedUp ? q.pickupPoi! : q.dropPoi!;
  const pool = pois.filter((p) => p.type !== 'hostile' && p.id !== old.id && p.id !== other.id && ok(p));
  const same = pool.filter((p) => p.type === old.type);
  const list = same.length ? same : pool;
  if (!list.length) return null;
  // Not further than the old place from the other end, when there is a choice: the reward was set for that walk.
  const limit = Math.max(400, distance(other, old) * 1.5);
  const fair = list.filter((p) => distance(other, p) <= limit);
  const next = pick(fair.length ? fair : list);
  if (q.pickedUp) q.dropPoi = next;
  else q.pickupPoi = next;
  q.text = deliveryText(q.pickupPoi!, q.dropPoi!);
  q.rerollDay = day;
  return next;
}

function deliveryText(a: Poi, b: Poi): string {
  const cargo = DELIVERY_CARGO[b.type];
  if (!cargo) return fill(pick(QUEST_TEXTS.delivery), { A: a.name, B: b.name });
  return `Pick up ${pick(cargo)} at ${a.name} and bring it to ${b.name} (${PLACES[b.type].name}).`;
}

const ALL_KINDS: QuestKind[] = ['delivery', 'zoneClearing', 'errands', 'pestControl', 'bounty', 'patrol'];

/** Quest kinds in a random order biased by the giver's preferences (weighted sampling without replacement). */
export function questKindOrder(giverKind?: string): QuestKind[] {
  const w = (giverKind && QUEST_GIVERS[giverKind]?.weights) || null;
  const pool = ALL_KINDS.filter((k) => !w || (w[k] ?? 0) > 0);
  const out: QuestKind[] = [];
  while (pool.length) {
    const weights = pool.map((k) => (w ? w[k]! : 1));
    let r = Math.random() * weights.reduce((x, y) => x + y, 0);
    let i = 0;
    while (r >= weights[i] && i < pool.length - 1) r -= weights[i++];
    out.push(pool.splice(i, 1)[0]);
  }
  return out;
}

/** Chance that an offered quest also promises a piece of gear / a companion (checked in this order). */
export const QUEST_BONUS_ODDS = { gear: 0.06, companion: 0.02 };

/** Rare extra reward for a quest on the board. Gear uses the boss drop table (Standard or better). */
export function rollQuestBonus(level: number, rng: () => number = Math.random): QuestBonus | undefined {
  const r = rng();
  if (r < QUEST_BONUS_ODDS.gear) {
    const rarity = rollCascade(DROP_ODDS.boss.map((o) => ({ value: o.rarity, p: o.p })), rng);
    return { kind: 'gear', gear: makeGear(pick(DROP_POOL), rarity, level, undefined, rng) };
  }
  if (r < QUEST_BONUS_ODDS.gear + QUEST_BONUS_ODDS.companion) {
    return { kind: 'companion', name: `${pick(FIRST_NAMES)} ${pick(EPITHETS)}`, classId: pick(Object.keys(CLASSES) as ClassId[]) };
  }
  return undefined;
}

/** One line for the quest card. */
export function questBonusText(b: QuestBonus): string {
  if (b.kind === 'gear') return gearLabel(b.gear);
  return `${CLASSES[b.classId].icon} ${b.name} (${CLASSES[b.classId].name}) joins the party`;
}

/** Hands over a quest's bonus. A companion who can't fit in the party leaves a finder's fee instead. */
function grantBonus(s: GameState, b: QuestBonus): string {
  if (b.kind === 'gear') return `Bonus: ${grantGear(s, b.gear)}.`;
  const c = createCompanion(b.name, b.classId, s.player.level);
  if (s.companions.length < maxCompanions(s)) {
    s.companions.push(c);
    return `Bonus: ${b.name} (${CLASSES[b.classId].name}) joined the party!`;
  }
  const fee = income(recruitCost(c) / 2);
  s.coins += fee;
  noteCoins(s, fee);
  return `Bonus: ${b.name} wanted to join, but your party is full. They left a finder's fee: +${fee} coins.`;
}

export function generateQuestOffers(from: Poi, pois: Poi[], level: number, n = 2): Quest[] {
  const kinds = questKindOrder(from.kind);
  const out: Quest[] = [];
  for (const k of kinds) {
    if (out.length >= n) break;
    const q = makeQuest(k, from, pois, level);
    if (q) out.push(q);
  }
  if (out.length === 0) out.push(makeQuest('pestControl', from, pois, level)!);
  for (const q of out) {
    const b = rollQuestBonus(level);
    if (b) q.bonus = b;
  }
  return out;
}

export function questStatus(q: Quest): string {
  if (q.done) return 'Complete: hand it in at a Tavern or Guild';
  switch (q.kind) {
    case 'delivery':
      return q.pickedUp ? `Deliver to ${q.dropPoi!.name}` : `Pick up at ${q.pickupPoi!.name}`;
    case 'pestControl':
      return `${q.progress}/${q.count} ${ENEMIES[q.enemyId!].plural} defeated`;
    case 'zoneClearing':
      return 'Clear any Hostile Zone (all waves)';
    case 'errands':
      return `${q.visited!.length}/${q.count} ${PLACES[q.placeType!].name}s visited`;
    case 'bounty':
      return `${q.progress}/${q.count} enemies defeated`;
    case 'patrol':
      return `${formatDistance(q.progress!)} / ${formatDistance(q.count!)} walked`;
  }
}

/** Called when the player enters the range of a place. Returns log messages. */
export function onVisit(s: GameState, poi: Poi): string[] {
  const msgs: string[] = [];
  for (const q of s.quests) {
    if (q.done) continue;
    if (q.kind === 'delivery') {
      if (!q.pickedUp && q.pickupPoi!.id === poi.id) {
        q.pickedUp = true;
        msgs.push(`Picked up the delivery at ${poi.name}.`);
      } else if (q.pickedUp && q.dropPoi!.id === poi.id) {
        // Delivery quests are handed in on the spot.
        msgs.push(...complete(s, q, `Delivered to ${poi.name}!`));
      }
    } else if (q.kind === 'errands' && poi.type === q.placeType && !q.visited!.includes(poi.id)) {
      q.visited!.push(poi.id);
      msgs.push(`Errand: visited ${poi.name} (${q.visited!.length}/${q.count}).`);
      if (q.visited!.length >= q.count!) q.done = true;
    }
  }
  s.quests = s.quests.filter((q) => !(q.kind === 'delivery' && q.done));
  return msgs;
}

export function onBattleWon(s: GameState, defeated: string[], zoneCleared = false): string[] {
  const msgs: string[] = [];
  for (const q of s.quests) {
    if (q.done) continue;
    if (q.kind === 'pestControl') {
      const n = defeated.filter((id) => id === q.enemyId).length;
      if (n > 0) {
        q.progress = Math.min(q.count!, q.progress! + n);
        msgs.push(`Pest Control: ${q.progress}/${q.count}.`);
        if (q.progress! >= q.count!) q.done = true;
      }
    } else if (q.kind === 'bounty' && defeated.length > 0) {
      q.progress = Math.min(q.count!, q.progress! + defeated.length);
      msgs.push(`Neighbourhood Watch: ${q.progress}/${q.count}.`);
      if (q.progress! >= q.count!) q.done = true;
    } else if (q.kind === 'zoneClearing' && zoneCleared) {
      q.done = true;
      msgs.push('Zone Clearing quest complete.');
    }
  }
  return msgs;
}

/** Walked distance (metres) for Step Count quests. Returns messages when one completes. */
export function onWalked(s: GameState, metres: number): string[] {
  const msgs: string[] = [];
  for (const q of s.quests) {
    if (q.done || q.kind !== 'patrol') continue;
    q.progress = Math.min(q.count!, q.progress! + metres);
    if (q.progress >= q.count!) {
      q.done = true;
      msgs.push('Step Count quest complete. Hand it in at a Tavern or Guild.');
    }
  }
  return msgs;
}

function complete(s: GameState, q: Quest, headline: string, mult: { coins: number; xp: number; label?: string } = { coins: 1, xp: 1 }): string[] {
  const coins = Math.round(q.rewardCoins * mult.coins * questCoinMult(s.player));
  const xp = Math.round(q.rewardXp * mult.xp);
  const msgs = [headline, `Quest reward: +${coins} coins, +${xp} XP.`];
  s.coins += coins;
  noteCoins(s, coins);
  noteQuestDone(s);
  const levelUps: string[] = [];
  for (const c of party(s)) if (c.cur.dignity > 0) levelUps.push(...gainXp(c, xp));
  if (s.player.cur.dignity > 0) levelUps.push(...baseShareXp(s, xp));
  msgs.push(...levelUps);
  const bonus = q.bonus ? grantBonus(s, q.bonus) : undefined;
  if (bonus) msgs.push(bonus);
  q.done = true;
  // The popup the player has to close (user, 20/12).
  (s.rewardCards ??= []).push({
    title: q.title,
    headline,
    icon: q.tutorial ? '🎓' : '📜',
    coins,
    xp,
    bonus: bonus?.replace(/^Bonus: /, ''),
    levelUps,
    guild: mult.label,
  });
  return msgs;
}

/** Hand in all completed quests (at a Tavern or Guild). */
export function turnInQuests(s: GameState, at?: Poi): string[] {
  const ready = s.quests.filter((q) => q.done);
  const msgs: string[] = [];
  const bonus = (at?.type === 'guild' && at.kind && GUILD_BONUS[at.kind]) || undefined;
  for (const q of ready) msgs.push(...complete(s, q, `Quest complete: ${q.title}!`, bonus));
  if (ready.some((q) => q.tutorial)) guideOnQuestTurnedIn(s);
  s.quests = s.quests.filter((q) => !ready.includes(q));
  return msgs;
}

/** Clear pending quest reward cards once dismissed by the player. */
export function clearRewardCards(s: GameState): void {
  s.rewardCards = [];
}

/** Ensure a fresh tavern/guild offer exists for a place and remove expired offers. */
export function ensureTavernOffer(s: GameState, poi: Poi, allPois: Poi[], now = Date.now()): TavernOffer {
  let offer = s.tavernOffers[poi.id];
  if (!offer || offer.expires < now) {
    const isTavern = poi.type === 'tavern';
    const n = isTavern ? rollCascade(HIRE_ODDS.map((o) => ({ value: o.n, p: o.p }))) : 0;
    offer = {
      expires: now + COOLDOWNS_MS.tavernOffers,
      companions: Array.from({ length: n }, () => randomCompanion(s.player.level)),
      quests: generateQuestOffers(poi, allPois, s.player.level, isTavern ? 2 : 1),
    };
    s.tavernOffers[poi.id] = offer;
    for (const [k, o] of Object.entries(s.tavernOffers)) if (o.expires < now) delete s.tavernOffers[k];
  }
  const extra = guideTavernExtras(s, poi.id);
  if (extra.freeCompanion && !offer.freeId) {
    const c = randomCompanion(s.player.level, oppositeClass(s.player.classId));
    offer.companions = [c];
    offer.freeId = c.id;
    offer.quests = [];
  }
  if (extra.quest && !offer.quests.some((q) => q.tutorial)) offer.quests = [extra.quest];
  return offer;
}

/** Accept a quest from a tavern/guild offer and make it the active tracked quest. */
export function acceptQuest(s: GameState, poiId: string, q: Quest): boolean {
  const offer = s.tavernOffers[poiId];
  if (!offer || !offer.quests.includes(q)) return false;
  if (s.quests.length >= MAX_ACTIVE_QUESTS) return false;
  s.quests.push(q);
  s.tracked = q.id;
  offer.quests = offer.quests.filter((x) => x !== q);
  addLog(s, `Quest accepted: ${q.title}.`);
  return true;
}

/** Abandon an active quest. */
export function abandonQuest(s: GameState, q: Quest): boolean {
  if (!s.quests.includes(q)) return false;
  s.quests = s.quests.filter((x) => x !== q);
  return true;
}

/** Hire a companion from a tavern offer if party room and coins allow. */
export function hireCompanion(s: GameState, poiId: string, companionId: string): Character | null {
  const offer = s.tavernOffers[poiId];
  const c = offer?.companions.find((x) => x.id === companionId);
  if (!offer || !c) return null;
  if (s.companions.length >= maxCompanions(s)) return null;
  const cost = offer.freeId === c.id ? 0 : recruitCost(c, s.player, partyDiscount(s, 'tavern'));
  if (s.coins < cost) return null;
  s.coins -= cost;
  s.companions.push(c);
  offer.companions = offer.companions.filter((x) => x.id !== c.id);
  addLog(s, `${c.name} joined the party.`);
  return c;
}
