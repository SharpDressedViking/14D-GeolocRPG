import { ENEMIES, REGULAR_ENEMY_IDS } from './data/enemies';
import { PLACES } from './data/places';
import { QUEST_TEXTS, QUEST_TITLES } from './data/text';
import { DELIVERY_CARGO, GUILD_BONUS, QUEST_GIVERS } from './data/subtypes';
import { gainXp } from './character';
import { party } from './state';
import type { GameState, PlaceType, Poi, Quest, QuestKind } from './types';
import { distance, pick, randInt, shuffle, uid } from './util';

const ERRAND_TYPES: PlaceType[] = ['tavern', 'emporium', 'alchemist', 'armorer', 'travel', 'guild'];

function fill(t: string, v: Record<string, string | number>): string {
  return t.replace(/\{(\w)\}/g, (_, k) => String(v[k] ?? `{${k}}`));
}

function rewardFor(metres: number, level: number): { coins: number; xp: number } {
  // 50-150 coins scaled by distance (0-1000 m), XP alongside.
  const f = Math.max(0, Math.min(1, metres / 1000));
  return { coins: Math.round(50 + 100 * f), xp: Math.round((30 + 50 * f) * (1 + 0.25 * (level - 1))) };
}

/** Generate a quest of the given kind, or null if there aren't enough suitable places. */
export function makeQuest(kind: QuestKind, from: Poi, pois: Poi[], level: number): Quest | null {
  const others = pois.filter((p) => p.id !== from.id && p.type !== 'hostile');
  switch (kind) {
    case 'delivery': {
      if (others.length < 2) return null;
      const [a, b] = shuffle(others);
      const metres = distance(from, a) + distance(a, b);
      const r = rewardFor(metres, level);
      return {
        id: uid('q'), kind, title: QUEST_TITLES[kind], done: false,
        text: deliveryText(a, b),
        rewardCoins: r.coins, rewardXp: r.xp, pickupPoi: a, dropPoi: b, pickedUp: false,
      };
    }
    case 'pestControl': {
      const enemyId = pick(REGULAR_ENEMY_IDS);
      const count = randInt(2, 4);
      const r = rewardFor(count * 330, level);
      return {
        id: uid('q'), kind, title: QUEST_TITLES[kind], done: false,
        text: fill(pick(QUEST_TEXTS.pestControl), { T: ENEMIES[enemyId].plural, N: count }),
        rewardCoins: r.coins, rewardXp: r.xp, enemyId, count, progress: 0,
      };
    }
    case 'zoneClearing': {
      const zones = pois.filter((p) => p.type === 'hostile');
      if (zones.length === 0) return null;
      const z = pick(zones);
      const r = rewardFor(distance(from, z) * 2 + 300, level);
      return {
        id: uid('q'), kind, title: QUEST_TITLES[kind], done: false,
        text: fill(pick(QUEST_TEXTS.zoneClearing), { Z: z.name }),
        rewardCoins: r.coins, rewardXp: r.xp, zonePoi: z,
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
  }
}

function deliveryText(a: Poi, b: Poi): string {
  const cargo = DELIVERY_CARGO[b.type];
  if (!cargo) return fill(pick(QUEST_TEXTS.delivery), { A: a.name, B: b.name });
  return `Pick up ${pick(cargo)} at ${a.name} and bring it to ${b.name} (${PLACES[b.type].name}).`;
}

const ALL_KINDS: QuestKind[] = ['delivery', 'zoneClearing', 'errands', 'pestControl'];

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

export function generateQuestOffers(from: Poi, pois: Poi[], level: number, n = 2): Quest[] {
  const kinds = questKindOrder(from.kind);
  const out: Quest[] = [];
  for (const k of kinds) {
    if (out.length >= n) break;
    const q = makeQuest(k, from, pois, level);
    if (q) out.push(q);
  }
  if (out.length === 0) out.push(makeQuest('pestControl', from, pois, level)!);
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
      return `Win a fight at ${q.zonePoi!.name}`;
    case 'errands':
      return `${q.visited!.length}/${q.count} ${PLACES[q.placeType!].name}s visited`;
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

export function onBattleWon(s: GameState, defeated: string[], zoneId?: string): string[] {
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
    } else if (q.kind === 'zoneClearing' && zoneId && q.zonePoi!.id === zoneId) {
      q.done = true;
      msgs.push(`Zone cleared: ${q.zonePoi!.name}.`);
    }
  }
  return msgs;
}

function complete(s: GameState, q: Quest, headline: string, mult = { coins: 1, xp: 1 }): string[] {
  const coins = Math.round(q.rewardCoins * mult.coins);
  const xp = Math.round(q.rewardXp * mult.xp);
  const msgs = [headline, `Quest reward: +${coins} coins, +${xp} XP.`];
  s.coins += coins;
  for (const c of party(s)) if (c.cur.dignity > 0) msgs.push(...gainXp(c, xp));
  q.done = true;
  return msgs;
}

/** Hand in all completed quests (at a Tavern or Guild). */
export function turnInQuests(s: GameState, at?: Poi): string[] {
  const ready = s.quests.filter((q) => q.done);
  const msgs: string[] = [];
  const bonus = (at?.type === 'guild' && at.kind && GUILD_BONUS[at.kind]) || undefined;
  for (const q of ready) msgs.push(...complete(s, q, `Quest complete: ${q.title}!`, bonus));
  s.quests = s.quests.filter((q) => !ready.includes(q));
  return msgs;
}
