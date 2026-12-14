import { attackPower, autoSpend, costMult, critChance, damageTakenMult, defense, dodgeChance, fleeBonus, gainXp, initiative, maxStats, resistChance, scaleMult, socialBonus } from './character';
import { ABILITIES, MAX_LEVEL } from './data/classes';
import { ENEMIES, ENEMY_LEVEL_SCALE, REGULAR_ENEMY_IDS } from './data/enemies';
import { CONSUMABLE_IDS, ITEMS } from './data/items';
import { addLog, applyDefeat, party } from './state';
import type { AttrId, Character, GameState, StatusId } from './types';
import { chance, pick, rand, randInt } from './util';

export const STATUS_TURNS = 3;

export const STATUS_INFO: Record<StatusId, { name: string; icon: string; desc: string }> = {
  backPain: { name: 'Back Pain', icon: '🦴', desc: 'Damage dealt -30%' },
  heatwave: { name: 'Heatwave', icon: '🥵', desc: 'Loses 5% Caffeine each turn' },
  exhaustion: { name: 'Exhaustion', icon: '😩', desc: '25% chance to skip the turn' },
  embarrassed: { name: 'Embarrassed', icon: '😳', desc: 'Damage taken +25%' },
  pumped: { name: 'Selfie Glow', icon: '🤳', desc: 'Damage dealt +20%' },
  taunt: { name: 'Double Parked', icon: '🚧', desc: 'Draws attacks, damage taken -40%' },
  stunned: { name: 'Stuck in Small Talk', icon: '💬', desc: 'Loses the next turn' },
  spotlight: { name: 'Actually Correct', icon: '☝️', desc: 'Enemies must attack them' },
};

export interface Combatant {
  key: string;
  side: 'party' | 'enemy';
  name: string;
  icon: string;
  level: number;
  char?: Character; // party members: resources live on the character
  enemyId?: string;
  elite?: boolean; // zone boss version of a regular enemy
  hp: number; // enemies only
  maxHp: number; // enemies only
  statuses: Partial<Record<StatusId, number>>;
  /** How many times each ability was used this fight (Wall of Text grows with it). */
  uses?: Record<string, number>;
}

export type Action =
  | { type: 'attack'; target: string }
  | { type: 'ability'; id: string; target?: string }
  | { type: 'item'; id: string; target: string }
  | { type: 'flee' };

export interface Rewards {
  xp: number;
  coins: number;
  items: string[];
  messages: string[];
  defeated: string[]; // enemy ids
}

export interface Battle {
  party: Combatant[];
  enemies: Combatant[];
  order: string[];
  turn: number; // index into order
  round: number;
  log: string[];
  outcome: null | 'win' | 'lose' | 'fled';
  boss: boolean;
  hostile: boolean;
  /** Set when the fight is a wave of a Hostile Zone run (wave is 0-based). */
  zone?: { id: string; wave: number; waves: number };
  /** Set when the fight started from a map spawn. */
  spawnId?: string;
  /** The party walked away mid-fight (counts as fleeing). */
  walkedAway?: boolean;
  /** Lines shown after the fight by the caller (zone progress, chest). */
  extra?: string[];
  /** What the current turn needs: player input, or an automatic step (enemy / skipped turn). */
  phase: 'input' | 'auto' | 'over';
  skip?: string; // reason the current actor loses its turn
  extraTurn?: string; // key of a combatant that acts again right after this turn (Skip the Queue)
  bonusGiven?: string; // "round:key" of the last extra turn granted: at most one per round each
  rewards?: Rewards;
}

// ---------- helpers ----------

export function all(b: Battle): Combatant[] {
  return [...b.party, ...b.enemies];
}
export function find(b: Battle, key: string): Combatant | undefined {
  return all(b).find((c) => c.key === key);
}
export function hp(c: Combatant): number {
  return c.char ? c.char.cur.dignity : c.hp;
}
export function maxHp(c: Combatant): number {
  return c.char ? maxStats(c.char).dignity : c.maxHp;
}
export function alive(c: Combatant): boolean {
  return hp(c) > 0;
}
export function current(b: Battle): Combatant | undefined {
  return find(b, b.order[b.turn]);
}
function setHp(c: Combatant, v: number): void {
  const val = Math.max(0, Math.min(maxHp(c), Math.round(v)));
  if (c.char) c.char.cur.dignity = val;
  else c.hp = val;
}
function addStatus(c: Combatant, s: StatusId, turns = STATUS_TURNS): void {
  c.statuses[s] = turns;
}
function has(c: Combatant, s: StatusId): boolean {
  return (c.statuses[s] ?? 0) > 0;
}
function say(b: Battle, msg: string): void {
  b.log.push(msg);
}

function enemyPower(c: Combatant): number {
  const def = ENEMIES[c.enemyId!];
  const base = Math.round(def.power * (1 + ENEMY_LEVEL_SCALE * (c.level - 1))) + 2 * c.level;
  return c.elite ? Math.round(base * ELITE.power) : base;
}
function power(c: Combatant): number {
  return c.char ? attackPower(c.char) : enemyPower(c);
}
function defOf(c: Combatant): number {
  return c.char ? defense(c.char) : ENEMIES[c.enemyId!].defense + Math.floor(c.level / 3) + (c.elite ? 1 : 0);
}
function speed(c: Combatant): number {
  return c.char ? initiative(c.char) : ENEMIES[c.enemyId!].speed;
}

/** Damage = power x mult, +-20%, minus defense, then status modifiers. Minimum 1. */
export function computeDamage(
  attacker: Combatant,
  target: Combatant,
  mult = 1,
  opts: { ignoreDefense?: boolean; scale?: AttrId; crit?: boolean } = {},
): number {
  let dmg = power(attacker) * mult * (0.8 + rand() * 0.4);
  if (attacker.char) dmg *= scaleMult(attacker.char, opts.scale ?? 'audacity');
  if (opts.crit) dmg *= CRIT_MULT;
  if (has(attacker, 'backPain')) dmg *= 0.7;
  if (has(attacker, 'pumped')) dmg *= 1.2;
  if (!opts.ignoreDefense) dmg -= defOf(target);
  if (has(target, 'embarrassed')) dmg *= 1.25;
  if (has(target, 'taunt')) dmg *= 0.6;
  if (target.char) dmg *= damageTakenMult(target.char);
  return Math.max(1, Math.round(dmg));
}

export const CRIT_MULT = 1.5;

interface HitOpts {
  ignoreDefense?: boolean;
  scale?: AttrId; // stat that scales the damage (default Audacity: physical)
  critBonus?: number; // extra critical chance
}

function hit(b: Battle, attacker: Combatant, target: Combatant, mult = 1, opts: HitOpts = {}): number {
  if (attacker.side === 'enemy' && target.char && chance(dodgeChance(target.char))) {
    say(b, `${target.name} dodges like it's rush hour.`);
    return 0;
  }
  const crit = !!attacker.char && chance(critChance(attacker.char) + (opts.critBonus ?? 0));
  const dmg = computeDamage(attacker, target, mult, { ...opts, crit });
  setHp(target, hp(target) - dmg);
  say(b, `${crit ? 'Critical! ' : ''}${target.name} loses ${dmg} Dignity.`);
  if (!alive(target)) say(b, target.side === 'enemy' ? `${target.name} gives up and leaves.` : `${target.name} is KO!`);
  return dmg;
}

// ---------- setup ----------

export interface EnemySpec {
  id: string;
  level: number;
  /** Boss version of a regular enemy, with its own name. */
  elite?: { name: string; icon?: string };
}

/** Multipliers for elite (zone boss) enemies. */
export const ELITE = { hp: 2.5, power: 1.2, rewards: 3 };

export function rollEncounter(s: GameState): EnemySpec[] {
  const lvl = s.player.level;
  const levelFor = (bonus: number) => Math.max(1, Math.min(MAX_LEVEL, lvl + bonus + pick([-1, 0, 0, 0, 1])));
  const maxN = Math.min(3, 1 + s.companions.length + (lvl >= 5 ? 1 : 0));
  const n = randInt(1, maxN);
  return Array.from({ length: n }, () => ({ id: pick(REGULAR_ENEMY_IDS), level: levelFor(0) }));
}

export interface BattleOpts {
  hostile?: boolean;
  zone?: Battle['zone'];
  spawnId?: string;
}

export function startBattle(s: GameState, specs: EnemySpec[], opts: BattleOpts = {}): Battle {
  const p: Combatant[] = party(s).map((c, i) => ({
    key: `p${i}`,
    side: 'party',
    name: c.name,
    icon: c === s.player ? '🧍' : '🧑',
    level: c.level,
    char: c,
    hp: 0,
    maxHp: 0,
    statuses: {},
  }));
  const counts: Record<string, number> = {};
  const e: Combatant[] = specs.map((spec, i) => {
    const def = ENEMIES[spec.id];
    const total = specs.filter((x) => x.id === spec.id && !x.elite).length;
    let suffix = '';
    if (!spec.elite) {
      counts[spec.id] = (counts[spec.id] ?? 0) + 1;
      suffix = total > 1 ? ` ${String.fromCharCode(64 + counts[spec.id])}` : '';
    }
    const mhp = Math.round(def.hp * (1 + ENEMY_LEVEL_SCALE * (spec.level - 1)) * (spec.elite ? ELITE.hp : 1));
    return {
      key: `e${i}`,
      side: 'enemy',
      name: spec.elite ? spec.elite.name : def.name + suffix,
      icon: spec.elite?.icon ?? def.icon,
      level: spec.level,
      enemyId: spec.id,
      elite: !!spec.elite,
      hp: mhp,
      maxHp: mhp,
      statuses: {},
    };
  });
  const b: Battle = {
    party: p,
    enemies: e,
    order: [],
    turn: 0,
    round: 0,
    log: [],
    outcome: null,
    boss: specs.some((x) => ENEMIES[x.id].boss || x.elite),
    hostile: !!opts.hostile,
    zone: opts.zone,
    spawnId: opts.spawnId,
    phase: 'auto',
  };
  const firstDef = ENEMIES[specs[0].id];
  if (opts.zone) say(b, `Wave ${opts.zone.wave + 1}/${opts.zone.waves}${b.boss ? ': the boss!' : ''}`);
  if (specs[0].elite) say(b, `${specs[0].elite.name} steps forward. ${specs.length > 1 ? 'With friends.' : ''}`);
  else say(b, specs.length === 1 ? `A wild ${firstDef.name} appears!` : `${specs.length} enemies block your way!`);
  say(b, firstDef.line);
  newRound(b);
  beginTurn(b, s);
  return b;
}

function newRound(b: Battle): void {
  b.round += 1;
  const inits = all(b)
    .filter(alive)
    .map((c) => ({ key: c.key, init: speed(c) + randInt(0, 10) }));
  inits.sort((a, x) => x.init - a.init);
  b.order = inits.map((i) => i.key);
  b.turn = 0;
}

/** Prepare the turn of the current actor: start-of-turn effects and whether it needs input. */
function beginTurn(b: Battle, s: GameState): void {
  if (b.outcome) {
    b.phase = 'over';
    return;
  }
  const c = current(b);
  if (!c || !alive(c)) {
    advance(b, s);
    return;
  }
  b.skip = undefined;
  if (has(c, 'heatwave') && c.char) {
    const loss = Math.round(maxStats(c.char).caffeine * 0.05);
    c.char.cur.caffeine = Math.max(0, c.char.cur.caffeine - loss);
    say(b, `${c.name} melts in the heat (-${loss} Caffeine).`);
  }
  if (has(c, 'stunned')) {
    delete c.statuses.stunned;
    b.skip = `${c.name} is still stuck in small talk and loses the turn.`;
  } else if (has(c, 'exhaustion') && chance(0.25)) {
    b.skip = `${c.name} is too exhausted to act.`;
  }
  b.phase = c.side === 'party' && !b.skip ? 'input' : 'auto';
}

function endTurn(b: Battle, s: GameState): void {
  const c = current(b);
  if (c && b.extraTurn === c.key) {
    b.extraTurn = undefined;
    if (alive(c)) {
      b.order.splice(b.turn + 1, 0, c.key);
      b.bonusGiven = `${b.round}:${c.key}`;
    }
  }
  if (c) {
    for (const k of Object.keys(c.statuses) as StatusId[]) {
      if (k === 'stunned') continue;
      const left = (c.statuses[k] ?? 0) - 1;
      if (left <= 0) delete c.statuses[k];
      else c.statuses[k] = left;
    }
  }
  checkEnd(b, s);
  advance(b, s);
}

function advance(b: Battle, s: GameState): void {
  if (b.outcome) {
    b.phase = 'over';
    return;
  }
  b.turn += 1;
  if (b.turn >= b.order.length) newRound(b);
  beginTurn(b, s);
}

function checkEnd(b: Battle, s: GameState): void {
  if (b.outcome) return;
  if (b.party.every((c) => !alive(c))) {
    b.outcome = 'lose';
    const lost = applyDefeat(s);
    say(b, `The whole party collapses in public. Humiliated! (-${lost} coins)`);
  } else if (b.enemies.every((e) => !alive(e))) {
    b.outcome = 'win';
    b.rewards = grantRewards(b, s);
  }
  if (b.outcome) finish(b);
}

function finish(b: Battle): void {
  b.phase = 'over';
  // If anyone is still standing, the fallen get back up with 1 Dignity; temporary statuses vanish.
  for (const c of b.party) {
    if (c.char && c.char.cur.dignity <= 0 && b.outcome !== 'lose') c.char.cur.dignity = 1;
    c.statuses = {};
  }
}

function grantRewards(b: Battle, s: GameState): Rewards {
  let xp = 0;
  let coins = 0;
  const items: string[] = [];
  for (const e of b.enemies) {
    const def = ENEMIES[e.enemyId!];
    const big = e.elite ? ELITE.rewards : 1;
    xp += Math.round(def.xp * (1 + 0.5 * (e.level - 1)) * big);
    coins += randInt(5, 15) * e.level * (def.boss ? 3 : 1) * big;
  }
  // Bigger parties meet bigger groups: share the XP a bit so companions don't double the pace.
  xp = Math.round(xp / Math.sqrt(b.party.length));
  if (b.hostile) coins = Math.round(coins * 1.5);
  const lootRolls = b.boss ? 2 : 1;
  for (let i = 0; i < lootRolls; i++) {
    if (chance(b.hostile ? 0.6 : 0.3)) items.push(pick(CONSUMABLE_IDS));
  }
  if (b.boss && chance(0.25)) items.push(pick(['umbrella', 'highlighter', 'keyring']));
  s.coins += coins;
  for (const it of items) s.inventory[it] = (s.inventory[it] ?? 0) + 1;
  const messages: string[] = [];
  for (const c of b.party) if (c.char && alive(c)) messages.push(...gainXp(c.char, xp));
  for (const c of s.companions) autoSpend(c);
  for (const m of messages) addLog(s, m);
  addLog(s, `Victory! +${xp} XP, +${coins} coins.`);
  return { xp, coins, items, messages, defeated: b.enemies.map((e) => e.enemyId!) };
}

/** The party walked away from the fight: counts as fleeing, no rewards. */
export function walkAway(b: Battle): void {
  if (b.outcome) return;
  say(b, 'You walk away mid-fight. Nobody follows. Nobody claps either.');
  if (b.zone) say(b, 'The zone closes behind you. No second attempt today.');
  b.outcome = 'fled';
  b.walkedAway = true;
  finish(b);
}

// ---------- player actions ----------

/** Actual Caffeine/Patience cost after Bureaucratese. */
export function abilityCost(c: Character, abilityId: string): { caffeine: number; patience: number } {
  const cost = ABILITIES[abilityId].cost;
  const m = costMult(c);
  const f = (v?: number) => (v ? Math.max(1, Math.round(v * m)) : 0);
  return { caffeine: f(cost.caffeine), patience: f(cost.patience) };
}

export function canAfford(c: Character, abilityId: string): boolean {
  const cost = ABILITIES[abilityId].cost;
  const real = abilityCost(c, abilityId);
  if (real.caffeine > c.cur.caffeine) return false;
  if (real.patience > c.cur.patience) return false;
  if (cost.dignityPct && c.cur.dignity <= Math.ceil((maxStats(c).dignity * cost.dignityPct) / 100)) return false;
  return true;
}

export function canFlee(b: Battle): boolean {
  return !b.boss;
}

export function fleeChance(c: Character): number {
  return Math.max(0.2, Math.min(0.95, 0.4 + 0.3 * (c.cur.patience / maxStats(c).patience) + fleeBonus(c)));
}

/** Execute the current party member's action. Throws on invalid input. */
export function act(b: Battle, s: GameState, a: Action): void {
  if (b.phase !== 'input') throw new Error('Not waiting for input');
  const actor = current(b)!;
  const ch = actor.char!;
  switch (a.type) {
    case 'attack': {
      const t = find(b, a.target);
      if (!t || !alive(t) || t.side !== 'enemy') throw new Error('Invalid target');
      say(b, `${actor.name} attacks ${t.name}.`);
      hit(b, actor, t);
      break;
    }
    case 'ability':
      useAbility(b, s, actor, ch, a.id, a.target ? find(b, a.target) : undefined);
      break;
    case 'item': {
      const def = ITEMS[a.id];
      const t = find(b, a.target);
      if (!def || def.kind !== 'consumable' || !(s.inventory[a.id] > 0)) throw new Error('No such item');
      if (!t || !t.char || !alive(t)) throw new Error('Invalid target');
      s.inventory[a.id] -= 1;
      if (s.inventory[a.id] <= 0) delete s.inventory[a.id];
      say(b, `${actor.name} uses ${def.name}${t === actor ? '' : ` on ${t.name}`}.`);
      applyItem(t.char, a.id);
      if (def.cureAll) t.statuses = {};
      break;
    }
    case 'flee': {
      if (!canFlee(b)) throw new Error('Cannot flee');
      say(b, `${actor.name} fakes an important call...`);
      if (chance(fleeChance(ch))) {
        say(b, '"Sorry, I really have to take this." The party slips away.');
        b.outcome = 'fled';
        finish(b);
        return;
      }
      say(b, 'Nobody believes it.');
      break;
    }
  }
  endTurn(b, s);
}

/** Apply a consumable's effect outside or inside combat. */
export function applyItem(c: Character, itemId: string): void {
  const def = ITEMS[itemId];
  const m = maxStats(c);
  if (def.restore) {
    for (const [r, v] of Object.entries(def.restore) as [keyof typeof m, number][]) {
      c.cur[r] = Math.min(m[r], c.cur[r] + v);
    }
  }
}

function useAbility(b: Battle, s: GameState, actor: Combatant, ch: Character, id: string, target?: Combatant): void {
  const def = ABILITIES[id];
  if (!def) throw new Error('Unknown ability');
  if (!canAfford(ch, id)) throw new Error('Not enough resources');
  if ((def.target === 'enemy' && (!target || target.side !== 'enemy' || !alive(target))) ||
      (def.target === 'ally' && (!target || target.side !== 'party' || !alive(target)))) {
    throw new Error('Invalid target');
  }
  const paid = abilityCost(ch, id);
  ch.cur.caffeine -= paid.caffeine;
  ch.cur.patience -= paid.patience;
  actor.uses = { ...actor.uses, [id]: (actor.uses?.[id] ?? 0) + 1 };
  if (def.cost.dignityPct) ch.cur.dignity -= Math.ceil((maxStats(ch).dignity * def.cost.dignityPct) / 100);
  say(b, `${actor.name} uses ${def.name}!`);
  const enemies = b.enemies.filter(alive);
  const allies = b.party.filter(alive);
  const healAmt = (base: number, perLvl: number) => Math.round((base + perLvl * ch.level) * scaleMult(ch, 'streetSmarts'));
  const sc = { scale: def.scale };
  switch (id) {
    case 'smallTalk':
      if (chance(0.5 + socialBonus(ch))) {
        addStatus(target!, 'stunned', 1);
        say(b, `${target!.name} is trapped in a conversation about the weather.`);
      } else say(b, `${target!.name} just says "mm-hm" and walks on.`);
      break;
    case 'groupSelfie':
      for (const a of allies) addStatus(a, 'pumped');
      say(b, 'Everyone looks great. Confidence up!');
      break;
    case 'leftOnRead':
      hit(b, actor, target!, 2.2, sc);
      break;
    case 'vlookup':
      hit(b, actor, target!, 1.3, { ...sc, ignoreDefense: true });
      break;
    case 'perMyLastEmail':
      hit(b, actor, target!, 1.2, sc);
      if (alive(target!)) addStatus(target!, 'embarrassed');
      break;
    case 'replyAll':
      for (const e of enemies) hit(b, actor, e, 0.9, sc);
      break;
    case 'hornBlast':
      hit(b, actor, target!, 1.3, sc);
      if (alive(target!) && chance(0.3)) {
        addStatus(target!, 'exhaustion');
        say(b, `${target!.name} is exhausted by the noise.`);
      }
      break;
    case 'doubleParking':
      addStatus(actor, 'taunt');
      say(b, `${actor.name} blocks the whole street. All eyes on them.`);
      break;
    case 'roadRage':
      hit(b, actor, target!, 2.6, sc);
      break;
    case 'takeTwo': {
      const amt = healAmt(25, 5);
      setHp(target!, hp(target!) + amt);
      say(b, `${target!.name} recovers ${amt} Dignity.`);
      break;
    }
    case 'stretching':
      target!.statuses = {};
      say(b, `${target!.name} feels loose and free of ailments.`);
      break;
    case 'unexpectedItem': {
      hit(b, actor, target!, 0.8, sc);
      const coins = randInt(2, 5) * Math.max(1, target!.level);
      s.coins += coins;
      say(b, `${actor.name} pockets ${coins} coins. Nobody saw anything.`);
      if (chance(0.15)) {
        const it = pick(CONSUMABLE_IDS);
        s.inventory[it] = (s.inventory[it] ?? 0) + 1;
        say(b, `...and a ${ITEMS[it].name}.`);
      }
      break;
    }
    case 'skipQueue':
      hit(b, actor, target!, 0.9, sc);
      if (b.bonusGiven !== `${b.round}:${actor.key}`) {
        b.extraTurn = actor.key;
        say(b, `${actor.name} slips to the front of the queue.`);
      }
      break;
    case 'cartRam':
      hit(b, actor, target!, 1.9, { ...sc, critBonus: 0.35 });
      break;
    case 'wellActually':
      hit(b, actor, target!, 1.1, sc);
      addStatus(actor, 'spotlight', 2);
      say(b, `"Well, actually..." Everyone turns to ${actor.name}.`);
      break;
    case 'source':
      hit(b, actor, target!, 0.6, sc);
      if (alive(target!)) {
        addStatus(target!, 'embarrassed');
        say(b, `${target!.name} has no source. Embarrassing.`);
      }
      break;
    case 'wallOfText': {
      const n = (actor.uses?.wallOfText ?? 1) - 1;
      hit(b, actor, target!, 1.2 + 0.4 * Math.min(3, n), sc);
      if (n > 0) say(b, `The wall is ${n + 1} paragraphs long now.`);
      break;
    }
    case 'groupPharmacy': {
      const amt = healAmt(15, 4);
      for (const a of allies) setHp(a, hp(a) + amt);
      say(b, `The party recovers ${amt} Dignity each.`);
      break;
    }
  }
}

// ---------- automatic steps ----------

/** Runs one automatic step: an enemy's turn or a skipped turn. */
export function stepAuto(b: Battle, s: GameState): void {
  if (b.phase !== 'auto') return;
  const c = current(b)!;
  if (b.skip) {
    say(b, b.skip);
  } else {
    enemyTurn(b, s, c);
  }
  endTurn(b, s);
}

function enemyTurn(b: Battle, s: GameState, e: Combatant): void {
  const def = ENEMIES[e.enemyId!];
  const targets = b.party.filter(alive);
  if (targets.length === 0) return;
  const taunting = targets.find((t) => has(t, 'taunt')) ?? targets.find((t) => has(t, 'spotlight'));
  const target = taunting ?? pick(targets);
  if (chance(def.special.chance)) {
    const sp = def.special;
    say(b, `${e.name} uses "${sp.name}" on ${target.name}!`);
    if (sp.damageMult > 0) hit(b, e, target, sp.damageMult);
    if (sp.drainPatience && target.char) {
      target.char.cur.patience = Math.max(0, target.char.cur.patience - sp.drainPatience);
      say(b, `${target.name} loses ${sp.drainPatience} Patience.`);
    }
    if (sp.stealCoinsPct && s.coins > 0) {
      const stolen = Math.max(1, Math.floor((s.coins * sp.stealCoinsPct) / 100));
      s.coins -= stolen;
      say(b, `${e.name} pockets ${stolen} coins "for the spot".`);
    }
    if (sp.status && alive(target)) {
      if (target.char && chance(resistChance(target.char))) say(b, `${target.name} saw that one coming. No ${STATUS_INFO[sp.status].name}.`);
      else {
        addStatus(target, sp.status);
        say(b, `${target.name}: ${STATUS_INFO[sp.status].name}!`);
      }
    }
  } else {
    say(b, `${e.name} attacks ${target.name}.`);
    hit(b, e, target);
  }
}
