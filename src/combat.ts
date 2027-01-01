import { noteCoins } from './journal';
import { income } from './data/economy';
import { anyHas, attackPower, baseShareXp, costMult, critChance, damageTakenMult, defense, dodgeChance, fleeBonus, gainXp, gearHas, gearMult, hasTalent, initiative, maxStats, resistChance, scaleMult, socialBonus } from './character';
import { ABILITIES, CLASS_EFFECTS, MAX_LEVEL } from './data/classes';
import { difficultyAt, FOE_LEVEL_BONUS_3, FOE_LEVEL_BONUS_4, FOE_LEVEL_MIN_PLAYER } from './data/difficulty';
import { ENEMIES, enemiesForLevel, enemyScale, type EnemyMove } from './data/enemies';
import { UNIQUES } from './data/uniques';
import { CONSUMABLE_IDS, GEAR_IDS, ITEMS } from './data/items';
import { charAffix, dropGear, grantItem } from './gear';
import { GEAR_DROP_CHANCE } from './data/gear';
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
  happyHour: { name: 'Happy Hour', icon: '🍹', desc: 'Damage dealt +30%' },
  taunt: { name: 'Double Parked', icon: '🚧', desc: 'Draws most attacks, damage taken -60%' },
  stunned: { name: 'Stuck in Small Talk', icon: '🗨️', desc: 'Skips turns while active' },
  spotlight: { name: 'Actually Correct', icon: '☝️', desc: 'Enemies are much more likely to attack them' },
  hyped: { name: 'Karaoke Hype', icon: '🎤', desc: 'Damage dealt +40%' },
  toasted: { name: 'Cheers', icon: '🥂', desc: 'Damage taken -25%' },
  sanitized: { name: 'Sanitized', icon: '🧼', desc: 'Immune to status effects' },
  confused: { name: 'Circular Reference', icon: '🔁', desc: '80% chance to hit itself' },
  poisoned: { name: 'Side Effects', icon: '🤢', desc: 'Loses Dignity every turn' },
  weakened: { name: 'Put in Their Place', icon: '📉', desc: 'Damage dealt -50%' },
  exposed: { name: 'Exposed', icon: '🔍', desc: 'Defence ignored: takes full damage' },
  tagged: { name: 'Security Tag', icon: '🏷️', desc: 'The next attacker gets stuck' },
  dugIn: { name: 'Dug In', icon: '🛡️', desc: 'Damage taken reduced' },
};

export interface Combatant {
  key: string;
  side: 'party' | 'enemy';
  name: string;
  icon: string;
  level: number;
  char?: Character; // party members: resources live on the character
  enemyId?: string;
  /** Enemies: damage multiplier from party size (PARTY_SCALE). */
  powerMult?: number;
  hp: number; // enemies only
  maxHp: number; // enemies only
  statuses: Partial<Record<StatusId, number>>;
  /** How many times each ability was used this fight (Wall of Text grows with it). */
  uses?: Record<string, number>;
  /** Comment Section War: damage taken reduction while Dug In. */
  dugIn?: number;
  /** Side Effects: Dignity lost per turn while poisoned. */
  poison?: number;
  /** One-off effects already used this fight / pending. */
  flags?: { honked?: boolean; placebo?: boolean; ooo?: boolean; nextCrit?: boolean; enraged?: boolean };
  /** Timeline: the battle time of this combatant's next action (lowest acts next). */
  next: number;
  /** Actions taken this fight. */
  acted?: number;
  /** Statuses that count down on the turns of whoever applied them (see SOURCE_TICK), by applier key. */
  statusSrc?: Partial<Record<StatusId, string>>;
  /** Threat entries accumulated this fight/wave (DES-81). */
  threat?: { at: number; value: number; draw?: boolean }[];
  /** Keyboard Warrior class effect bonus accumulated from enemy hits (DES-80). */
  lastWord?: number;
}

/** Threat entries older than THREAT_ROUNDS * ROUND_TIME are ignored (DES-81). */
export const THREAT_ROUNDS = 3;

function hasClassEffect(c: Character | undefined, classId: Character['classId']): boolean {
  return !!c && !c.unique && c.classId === classId;
}

/** True when The Committee Chair is in the party and every party member is standing (DES-83). */
export function hasQuorum(b: Battle): boolean {
  return b.party.some((p) => p.char?.unique === 'committeeChair') && b.party.every(alive);
}

function addThreat(b: Battle, c: Combatant, value: number, draw = false): void {
  if (value <= 0) return;
  (c.threat ??= []).push(draw ? { at: b.time, value, draw: true } : { at: b.time, value });
}

function currentThreat(b: Battle, c: Combatant): number {
  if (!c.threat?.length) return 0;
  const maxAge = THREAT_ROUNDS * ROUND_TIME;
  let sum = 0;
  for (const e of c.threat) {
    if (b.time - e.at <= maxAge) sum += e.value;
  }
  return sum;
}

/** Drawing aggro (DES-81): halve others' non-draw threat, replace own draw entry with 0.5. */
function drawAggro(b: Battle, actor: Combatant): void {
  for (const p of b.party) {
    if (p === actor || !p.threat) continue;
    for (const e of p.threat) {
      if (!e.draw) e.value *= 0.5;
    }
  }
  actor.threat = (actor.threat ?? []).filter((e) => !e.draw);
  addThreat(b, actor, 0.5, true);
}

/**
 * "Damage taken" debuffs help the attacker, so they count down on the applier's turns:
 * "exposed for 2 turns" = the caster's next 2 turns, however fast the target is.
 */
const SOURCE_TICK = new Set<StatusId>(['exposed', 'embarrassed']);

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
  /** Key of the combatant whose turn it is. */
  actor: string;
  /** Battle clock: time of the current action. One round = ROUND_TIME. */
  time: number;
  /** Actions taken so far in the fight (also identifies the current turn). */
  turnNo: number;
  round: number;
  log: string[];
  outcome: null | 'win' | 'lose' | 'fled';
  boss: boolean;
  hostile: boolean;
  /** Set when the fight is a wave of a Hostile Zone run (wave is 0-based). */
  zone?: { id: string; wave: number; waves: number };
  /** Set when the fight started from a map spawn. */
  spawnId?: string;
  /** Campaign fight (src/campaign.ts): winning it completes the current story step. */
  story?: boolean;
  /** The party walked away mid-fight (counts as fleeing). */
  walkedAway?: boolean;
  /** Lines shown after the fight by the caller (zone progress, chest). */
  extra?: string[];
  /** What the current turn needs: player input, or an automatic step (enemy / skipped turn). */
  phase: 'input' | 'auto' | 'over';
  skip?: string; // reason the current actor loses its turn
  extraTurn?: string; // key of a combatant that acts again right after this turn (Skip the Queue)
  enemyActed?: boolean; // any enemy has acted yet (for "act first" effects)
  bonusTurn?: string; // key of the combatant whose current turn is an extra one: it can't chain another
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
  return find(b, b.actor);
}
function setHp(c: Combatant, v: number): void {
  const val = Math.max(0, Math.min(maxHp(c), Math.round(v)));
  if (c.char) c.char.cur.dignity = val;
  else c.hp = val;
}
function addStatus(c: Combatant, s: StatusId, turns = STATUS_TURNS, src?: Combatant): void {
  if (s === 'stunned') {
    c.statuses.stunned = Math.max(c.statuses.stunned ?? 0, turns);
    if (c.statusSrc) delete c.statusSrc.stunned;
    return;
  }
  if (src && src.side !== c.side && SOURCE_TICK.has(s)) {
    // Applied during the source's turn, which then ticks once: +1 so it covers its next `turns` turns.
    c.statuses[s] = Math.max(turns + 1, c.statusSrc?.[s] === src.key ? c.statuses[s] ?? 0 : 0);
    (c.statusSrc ??= {})[s] = src.key;
    return;
  }
  c.statuses[s] = turns;
  if (c.statusSrc) delete c.statusSrc[s];
}
/** Who a status counts down for: the applier (if still standing) or the holder. */
function tickOwner(b: Battle, holder: Combatant, s: StatusId): string {
  const src = holder.statusSrc?.[s];
  const sc = src ? find(b, src) : undefined;
  return sc && alive(sc) ? sc.key : holder.key;
}
function has(c: Combatant, s: StatusId): boolean {
  return (c.statuses[s] ?? 0) > 0;
}
function say(b: Battle, msg: string): void {
  b.log.push(msg);
}

function enemyPower(c: Combatant): number {
  const def = ENEMIES[c.enemyId!];
  const base = Math.round(def.power * enemyScale(c.level, 'power')) + 2 * c.level;
  return Math.round(base * (c.powerMult ?? 1));
}
function power(c: Combatant): number {
  return c.char ? attackPower(c.char) : enemyPower(c);
}
function defOf(c: Combatant): number {
  return c.char ? defense(c.char) : ENEMIES[c.enemyId!].defense + Math.floor(c.level / 3);
}
function speed(c: Combatant): number {
  // Enemies get faster with level like characters do (+2 per level), so the gap stays fair.
  return c.char ? initiative(c.char) : ENEMIES[c.enemyId!].speed + 2 * (c.level - 1);
}

// ---------- timeline (speed-based turns) ----------

/** One round of battle time: what a combatant with tempo TEMPO_REF needs between two actions. */
export const ROUND_TIME = 100;
const TEMPO_REF = 100;
/** Added to speed before turning it into a pace, so differences matter but never run wild. */
const TEMPO_BASE = 50;

/** Pace of a combatant: higher = acts more often. */
export function tempo(c: Combatant): number {
  return TEMPO_BASE + Math.max(0, speed(c));
}
/** Battle time between two actions of this combatant. */
export function actionDelay(c: Combatant): number {
  return (ROUND_TIME * TEMPO_REF) / tempo(c);
}
/** Who acts next: earliest time, then faster, then the party. */
function byNext(a: Combatant, x: Combatant): number {
  return a.next - x.next || tempo(x) - tempo(a) || (a.side === x.side ? 0 : a.side === 'party' ? -1 : 1);
}
function pickActor(b: Battle): void {
  const next = all(b).filter(alive).sort(byNext)[0];
  if (!next) return;
  b.actor = next.key;
  b.time = Math.max(b.time, next.next);
  b.round = Math.floor(b.time / ROUND_TIME) + 1;
  b.turnNo += 1;
}

/** The next `n` turns as currently planned (the current actor first). Speed changes can reshuffle it. */
export function upcomingTurns(b: Battle, n = 8): Combatant[] {
  if (b.outcome) return [];
  const live = all(b).filter(alive);
  const cur = current(b);
  const sim = live.map((c) => ({ c, t: c === cur ? b.time : c.next }));
  const out: Combatant[] = [];
  while (out.length < n && sim.length) {
    sim.sort((a, x) => byNext({ ...a.c, next: a.t }, { ...x.c, next: x.t }));
    out.push(sim[0].c);
    sim[0].t += actionDelay(sim[0].c);
  }
  return out;
}

/** How many actions this combatant gets per round, roughly (for the UI). */
export function actionsPerRound(c: Combatant): number {
  return ROUND_TIME / actionDelay(c);
}

export type DamageType = 'physical' | 'mental';

/** Damage = power x mult, +-20%, stat scaling, minus defense, then status modifiers. Minimum 1. */
export function computeDamage(
  attacker: Combatant,
  target: Combatant,
  mult = 1,
  opts: { ignoreDefense?: boolean; scale?: AttrId; type?: DamageType; crit?: boolean; basic?: boolean; quorum?: boolean } = {},
): number {
  let dmg = power(attacker) * mult * (0.8 + rand() * 0.4);
  const ch = attacker.char;
  if (ch) {
    const mentalWeapon = opts.basic && gearHas(ch, 'mentalHits');
    const type = opts.type ?? (mentalWeapon ? 'mental' : 'physical');
    dmg *= scaleMult(ch, opts.scale ?? (mentalWeapon ? 'bureaucratese' : 'audacity'));
    if (type === 'physical') {
      if (hasTalent(ch, 'leadedFuel')) dmg *= 1.1;
      dmg *= 1 + 0.1 * gearMult(ch, 'physDmg') + charAffix(ch, 'heavy') / 100;
    } else {
      if (hasTalent(ch, 'pivotTable')) dmg *= 1.2;
      dmg *= 1 + 0.1 * gearMult(ch, 'mentalDmg') + charAffix(ch, 'condescending') / 100;
    }
    dmg *= 1 + charAffix(ch, 'sharp') / 100;
    if (hasClassEffect(ch, 'barbarian')) {
      const share = hp(attacker) / maxHp(attacker);
      dmg *= 1 + Math.min(CLASS_EFFECTS.barbarianMaxBonus, CLASS_EFFECTS.barbarianPerMissing * (1 - share));
    }
    if (hasClassEffect(ch, 'warrior') && (attacker.lastWord ?? 0) > 0) {
      dmg *= 1 + attacker.lastWord!;
    }
  }
  if (opts.crit) dmg *= CRIT_MULT;
  if (has(attacker, 'backPain')) dmg *= 0.7;
  if (has(attacker, 'weakened')) dmg *= 0.5;
  if (has(attacker, 'happyHour')) dmg *= 1.3;
  else if (has(attacker, 'pumped')) dmg *= 1.2;
  if (has(attacker, 'hyped')) dmg *= 1.4;
  if (!opts.ignoreDefense && !has(target, 'exposed')) dmg -= defOf(target);
  if (has(target, 'embarrassed')) dmg *= 1.25;
  if (has(target, 'taunt')) dmg *= 0.4;
  if (has(target, 'toasted')) dmg *= 0.75;
  if (opts.quorum) dmg *= 0.9;
  if (has(target, 'dugIn')) dmg *= 1 - (target.dugIn ?? 0);
  if (target.char) {
    dmg *= damageTakenMult(target.char);
    if (opts.basic && attacker.side === 'enemy' && gearHas(target.char, 'physGuard')) dmg *= 1 - 0.1 * gearMult(target.char, 'physGuard');
  }
  return Math.max(1, Math.round(dmg));
}

export const CRIT_MULT = 1.5;

interface HitOpts {
  ignoreDefense?: boolean;
  scale?: AttrId; // stat that scales the damage (default Audacity)
  type?: DamageType;
  critBonus?: number; // extra critical chance
  basic?: boolean; // a plain attack (weapon effects apply)
}

/** Opening move: this combatant's first action, before any enemy has moved. */
function actsFirst(b: Battle, c: Combatant): boolean {
  return !b.enemyActed && !c.acted;
}

function hit(b: Battle, attacker: Combatant, target: Combatant, mult = 1, opts: HitOpts = {}): number {
  const tc = target.char;
  if (attacker.side === 'enemy' && tc) {
    if (hasTalent(tc, 'outOfOffice') && !target.flags?.ooo) {
      target.flags = { ...target.flags, ooo: true };
      say(b, `${target.name} is Out of Office. The attack bounces off an auto-reply.`);
      return 0;
    }
    const dodge = dodgeChance(tc) + (hasTalent(tc, 'hoodieUp') && b.round === 1 ? 0.15 : 0);
    if (chance(dodge)) {
      say(b, `${target.name} dodges like it's rush hour.`);
      if (hasTalent(tc, 'fakeReceipt')) target.flags = { ...target.flags, nextCrit: true };
      return 0;
    }
  }
  let crit = false;
  const ac = attacker.char;
  if (ac) {
    let cc = critChance(ac) + (opts.critBonus ?? 0);
    if (actsFirst(b, attacker)) {
      cc += 0.15 * (gearMult(ac, 'firstCrit') + gearMult(ac, 'firstCrit15'));
    }
    crit = chance(cc);
    if (hasTalent(ac, 'honkReflex') && !attacker.flags?.honked) crit = true;
    if (attacker.flags?.nextCrit) crit = true;
    attacker.flags = { ...attacker.flags, honked: true, nextCrit: false };
  }
  const hpBefore = hp(target);
  const quorum = attacker.side === 'enemy' && target.side === 'party' && hasQuorum(b);
  const dmg = computeDamage(attacker, target, mult, { ...opts, crit, quorum });
  let after = hpBefore - dmg;
  if (tc && after <= 0 && hasTalent(tc, 'placebo') && !target.flags?.placebo) {
    target.flags = { ...target.flags, placebo: true };
    after = 1;
    say(b, `${target.name} takes a Placebo and somehow stays up.`);
  }
  setHp(target, after);
  say(b, `${crit ? 'Critical! ' : ''}${target.name} loses ${dmg} Dignity.`);
  // Threat from damage dealt to an enemy (DES-81).
  if (attacker.side === 'party' && target.side === 'enemy' && dmg > 0 && b.enemies.length > 0) {
    const dealt = Math.min(hpBefore, dmg);
    const avgMax = b.enemies.reduce((sum, e) => sum + maxHp(e), 0) / b.enemies.length;
    if (avgMax > 0) addThreat(b, attacker, dealt / avgMax);
  }
  if (target.side === 'enemy') checkEnrage(b, target);
  if (!alive(target)) say(b, target.side === 'enemy' ? `${target.name} gives up and leaves.` : `${target.name} is KO!`);
  // Rogue class effect: knocking out an enemy restores 4% max Dignity to every living party member (DES-80).
  if (ac && hasClassEffect(ac, 'rogue') && target.side === 'enemy' && !alive(target)) {
    for (const p of b.party) {
      if (!alive(p)) continue;
      setHp(p, hp(p) + Math.round(maxHp(p) * CLASS_EFFECTS.rogueKoHealPct));
    }
  }
  // Smug suffix: knocking out an enemy gives some Dignity back.
  if (ac && target.side === 'enemy' && !alive(target) && alive(attacker)) {
    const pct = charAffix(ac, 'smug');
    if (pct > 0) {
      const m = maxStats(ac).dignity;
      const gain = Math.min(m - ac.cur.dignity, Math.max(1, Math.round((m * pct) / 100)));
      if (gain > 0) {
        ac.cur.dignity += gain;
        say(b, `${attacker.name} looks smug (+${gain} Dignity).`);
      }
    }
  }
  // Warrior class effect: every hit taken while staying standing adds +11% to next attack (DES-80).
  if (attacker.side === 'enemy' && tc && hasClassEffect(tc, 'warrior') && alive(target)) {
    target.lastWord = Math.min(CLASS_EFFECTS.warriorMaxBonus, (target.lastWord ?? 0) + CLASS_EFFECTS.warriorPerHit);
  }
  // Reactions of a party member who was hit.
  if (attacker.side === 'enemy' && tc && alive(attacker)) {
    if (has(target, 'tagged')) {
      delete target.statuses.tagged;
      addStatus(attacker, 'stunned', 1);
      addThreat(b, target, 0.25);
      say(b, `BEEP BEEP. ${attacker.name} is stuck at the security gate.`);
    }
    let back = 0;
    if (hasTalent(tc, 'bullBar')) back += 2 + tc.level;
    if (gearHas(tc, 'thorns')) back += Math.max(1, Math.round((1 + Math.ceil(tc.level / 2)) * gearMult(tc, 'thorns')));
    back += charAffix(tc, 'prickly');
    if (hasTalent(tc, 'ratiod')) back += Math.round(dmg * 0.15);
    if (back > 0) {
      setHp(attacker, hp(attacker) - back);
      say(b, `${attacker.name} takes ${back} back.`);
      if (!alive(attacker)) say(b, `${attacker.name} gives up and leaves.`);
    }
  }
  // Pushy suffix: any hit may inflict a status.
  if (ac && target.side === 'enemy' && alive(target)) {
    const pushy = charAffix(ac, 'pushy');
    if (pushy > 0 && chance(pushy / 100)) {
      const st = pick(['exhaustion', 'embarrassed'] as StatusId[]);
      addStatus(target, st);
      say(b, `${target.name}: ${STATUS_INFO[st].name}!`);
    }
  }
  // Weapon effects on a plain attack.
  if (ac && opts.basic && target.side === 'enemy' && alive(target)) {
    if (gearHas(ac, 'statusHits') && chance(0.15 * gearMult(ac, 'statusHits'))) {
      const st = pick(['exhaustion', 'embarrassed'] as StatusId[]);
      addStatus(target, st);
      say(b, `${target.name}: ${STATUS_INFO[st].name}!`);
    }
    if (gearHas(ac, 'selfieHits') && chance(0.25 * gearMult(ac, 'selfieHits'))) {
      for (const p of b.party.filter(alive)) addStatus(p, 'pumped', 2);
      say(b, 'Selfie! The party glows.');
    }
  }
  return dmg;
}

// ---------- setup ----------

export interface EnemySpec {
  id: string;
  level: number;
}

/**
 * Enemies get tougher for each companion in the party, so a full party still has to work for it.
 * Per companion: +hp and +power share.
 */
export const PARTY_SCALE = { hp: 0.3, power: 0.2 };

/** Effective enemy level including party-size scaling from level 5 (FR-19, DES-18). No upper cap. */
export function foeLevel(s: GameState, level: number): number {
  const size = party(s).length;
  if (s.player.level < FOE_LEVEL_MIN_PLAYER || size <= 2) return level;
  return level + (size >= 4 ? FOE_LEVEL_BONUS_4 : FOE_LEVEL_BONUS_3);
}

/** Chance per enemy slot that it is the target of an open Pest Control quest. */
export const PEST_BIAS = 0.2;

export function rollEncounter(s: GameState): EnemySpec[] {
  const lvl = s.player.level;
  const levelFor = (bonus: number) => Math.max(1, Math.min(MAX_LEVEL, lvl + bonus + pick([-1, 0, 0, 0, 1])));
  const maxN = Math.min(3, 1 + s.companions.length + (lvl >= 5 ? 1 : 0));
  // With companions, lone enemies get rarer: at least one enemy per two party members.
  const n = randInt(Math.min(maxN, Math.ceil((1 + s.companions.length) / 2)), maxN);
  // Who roams depends on the level band. Pest Control targets keep showing up now and then,
  // even after you outlevel their band, so the quest can always be finished.
  const pool = enemiesForLevel(lvl);
  const wanted = s.quests.filter((q) => q.kind === 'pestControl' && !q.done && q.enemyId).map((q) => q.enemyId!);
  return Array.from({ length: n }, () => ({
    id: wanted.length && chance(PEST_BIAS) ? pick(wanted) : pick(pool),
    level: levelFor(0),
  }));
}

export interface BattleOpts {
  hostile?: boolean;
  zone?: Battle['zone'];
  spawnId?: string;
  story?: boolean;
}

export function startBattle(s: GameState, specs: EnemySpec[], opts: BattleOpts = {}): Battle {
  const p: Combatant[] = party(s).map((c, i) => ({
    key: `p${i}`,
    side: 'party',
    name: c.name,
    icon: c === s.player ? '🧍' : c.unique ? UNIQUES[c.unique]?.icon ?? '🧑' : '🧑',
    level: c.level,
    char: c,
    hp: 0,
    maxHp: 0,
    statuses: {},
    threat: [],
    lastWord: 0,
    next: 0,
  }));
  const counts: Record<string, number> = {};
  const comps = p.length - 1;
  const diff = difficultyAt(s.player.level, comps);
  const isZone = !!(opts.hostile || opts.zone);
  const hpMult = isZone ? diff.zoneHp : diff.hp;
  const powMult = isZone ? diff.zonePower : diff.power;
  const e: Combatant[] = specs.map((spec, i) => {
    const def = ENEMIES[spec.id];
    const total = specs.filter((x) => x.id === spec.id).length;
    counts[spec.id] = (counts[spec.id] ?? 0) + 1;
    const suffix = total > 1 ? ` ${String.fromCharCode(64 + counts[spec.id])}` : '';
    const lv = foeLevel(s, spec.level);
    const mhp = Math.round(def.hp * enemyScale(lv, 'hp') * (1 + PARTY_SCALE.hp * comps) * hpMult);
    return {
      key: `e${i}`,
      side: 'enemy',
      name: def.name + suffix,
      icon: def.icon,
      level: lv,
      enemyId: spec.id,
      powerMult: (1 + PARTY_SCALE.power * comps) * powMult,
      hp: mhp,
      maxHp: mhp,
      statuses: {},
      next: 0,
    };
  });
  const b: Battle = {
    party: p,
    enemies: e,
    actor: '',
    time: 0,
    turnNo: 0,
    round: 1,
    log: [],
    outcome: null,
    boss: specs.some((x) => ENEMIES[x.id].boss),
    hostile: !!opts.hostile,
    zone: opts.zone,
    spawnId: opts.spawnId,
    story: opts.story,
    phase: 'auto',
  };
  const firstDef = ENEMIES[specs[0].id];
  if (opts.zone) say(b, `Wave ${opts.zone.wave + 1}/${opts.zone.waves}${b.boss ? ': the boss!' : ''}`);
  if (firstDef.story) say(b, `${firstDef.name} blocks your way. ${specs.length > 1 ? 'With backup.' : ''}`);
  else if (firstDef.zoneBoss) say(b, `${firstDef.name} steps forward. ${specs.length > 1 ? 'With friends.' : ''}`);
  else say(b, specs.length === 1 ? `A wild ${firstDef.name} appears!` : `${specs.length} enemies block your way!`);
  say(b, firstDef.line);
  // Everyone starts somewhere in their first interval: the quick ones tend to open the fight.
  for (const c of all(b)) c.next = actionDelay(c) * (0.5 + 0.5 * rand());
  // Wizard class effect: always acts first (multiple Wizards keep party order) (DES-80).
  for (const mem of b.party) {
    if (!hasClassEffect(mem.char, 'wizard')) continue;
    const minNext = Math.min(...all(b).map((x) => x.next));
    mem.next = minNext - 0.001;
  }
  // Chair's Desk Bell: 30% chance one non-boss enemy loses its first turn (once per fight/wave) (DES-83).
  if (b.party.some((mem) => alive(mem) && mem.char?.weapon?.base === 'chairBell')) {
    const eligible = b.enemies.filter((en) => {
      const d = en.enemyId ? ENEMIES[en.enemyId] : undefined;
      return d && !d.boss && !d.zoneBoss && alive(en);
    });
    if (eligible.length > 0 && chance(0.3)) {
      const stunned = pick(eligible);
      addStatus(stunned, 'stunned', 1);
      say(b, `${stunned.name} is called to order before the fight begins.`);
    }
  }
  pickActor(b);
  beginTurn(b, s);
  return b;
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
  // Bard class effect: at the start of their turn (even if skipped, not on bonusTurn),
  // the whole living party recovers 2% Dignity. Multiple Bards: first living in party order only (DES-80).
  if (
    hasClassEffect(c.char, 'bard') &&
    b.bonusTurn !== c.key &&
    b.party.find((mem) => alive(mem) && hasClassEffect(mem.char, 'bard')) === c
  ) {
    for (const mem of b.party) {
      if (!alive(mem)) continue;
      setHp(mem, hp(mem) + Math.round(maxHp(mem) * CLASS_EFFECTS.bardTurnHealPct));
    }
  }
  if (has(c, 'heatwave') && c.char) {
    const loss = Math.round(maxStats(c.char).caffeine * 0.05);
    c.char.cur.caffeine = Math.max(0, c.char.cur.caffeine - loss);
    say(b, `${c.name} melts in the heat (-${loss} Caffeine).`);
  }
  if (has(c, 'poisoned') && c.poison) {
    setHp(c, hp(c) - c.poison);
    say(b, `${c.name} suffers side effects (-${c.poison} Dignity).`);
    if (!alive(c)) {
      say(b, c.side === 'enemy' ? `${c.name} gives up and leaves.` : `${c.name} is KO!`);
      checkEnd(b, s);
      if (b.outcome) { b.phase = 'over'; return; }
      advance(b, s);
      return;
    }
  }
  if (has(c, 'stunned')) {
    const left = (c.statuses.stunned ?? 1) - 1;
    if (left > 0) c.statuses.stunned = left;
    else delete c.statuses.stunned;
    b.skip = `${c.name} is still stuck in small talk and loses the turn.`;
  } else if (has(c, 'exhaustion') && chance(0.25)) {
    b.skip = `${c.name} is too exhausted to act.`;
  }
  b.phase = c.side === 'party' && !b.skip ? 'input' : 'auto';
}

function endTurn(b: Battle, s: GameState): void {
  const c = current(b);
  if (c) {
    c.acted = (c.acted ?? 0) + 1;
    if (c.side === 'enemy') b.enemyActed = true;
    c.next = b.time + actionDelay(c);
    b.bonusTurn = undefined;
    if (b.extraTurn === c.key) {
      b.extraTurn = undefined;
      if (alive(c)) {
        c.next = b.time - 0.001; // straight back in, ahead of anyone else
        b.bonusTurn = c.key;
      }
    }
    for (const holder of all(b)) {
      for (const k of Object.keys(holder.statuses) as StatusId[]) {
        if (k === 'stunned' || tickOwner(b, holder, k) !== c.key) continue;
        const left = (holder.statuses[k] ?? 0) - 1;
        if (left > 0) holder.statuses[k] = left;
        else {
          delete holder.statuses[k];
          if (holder.statusSrc) delete holder.statusSrc[k];
        }
      }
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
  pickActor(b);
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

export function grantRewards(b: Battle, s: GameState): Rewards {
  let xp = 0;
  let coins = 0;
  const items: string[] = [];
  for (const e of b.enemies) {
    const def = ENEMIES[e.enemyId!];
    xp += Math.round(def.xp * (1 + 0.5 * (e.level - 1)));
    coins += income(randInt(5, 15) * e.level * (def.boss ? 3 : 1));
  }
  // Bigger parties meet bigger groups: share the XP a bit so companions don't double the pace.
  xp = Math.round(xp / Math.sqrt(b.party.length));
  if (b.hostile) coins = Math.round(coins * 1.5);
  coins = Math.round(coins * difficultyAt(s.player.level, b.party.length - 1).coins);
  const chars = b.party.map((c) => c.char!);
  if (anyHas(chars, 'loyaltyCard')) coins = Math.round(coins * 1.15);
  const haggler = chars.reduce((a, c) => a + charAffix(c, 'haggler'), 0);
  if (haggler) coins = Math.round(coins * (1 + haggler / 100));
  const lootRolls = b.boss ? 2 : 1;
  for (let i = 0; i < lootRolls; i++) {
    if (chance(b.hostile ? 0.6 : 0.3)) items.push(pick(CONSUMABLE_IDS));
  }
  const gearDrop = chance(b.boss ? GEAR_DROP_CHANCE.boss : GEAR_DROP_CHANCE.overworld);
  s.coins += coins;
  noteCoins(s, coins);
  const loot = items.map((it) => grantItem(s, it));
  if (gearDrop) loot.push(dropGear(s, b.boss ? 'boss' : 'overworld'));
  const messages: string[] = [];
  for (const c of b.party) {
    if (!c.char || !alive(c)) continue;
    if (hasTalent(c.char, 'walkItOff')) {
      const m = maxStats(c.char).dignity;
      c.char.cur.dignity = Math.min(m, c.char.cur.dignity + Math.round(m * 0.1));
      messages.push(`${c.name} walks it off (+10% Dignity).`);
    }
    const got = Math.round(xp * (1 + charAffix(c.char, 'overachiever') / 100));
    messages.push(...gainXp(c.char, got));
    if (c.char === s.player) messages.push(...baseShareXp(s, got));
  }
  for (const m of messages) addLog(s, m);
  addLog(s, `Victory! +${xp} XP, +${coins} coins.`);
  return { xp, coins, items: loot, messages, defeated: b.enemies.map((e) => e.enemyId!) };
}

/** The party walked away from the fight: counts as fleeing, no rewards. */
export function walkAway(b: Battle, closesForToday = true): void {
  if (b.outcome) return;
  say(b, 'You walk away mid-fight. Nobody follows. Nobody claps either.');
  if (b.zone) {
    say(b, closesForToday
      ? 'The zone closes behind you. No second attempt today.'
      : 'The zone resets behind you. You can try again after a short wait.');
  }
  b.outcome = 'fled';
  b.walkedAway = true;
  finish(b);
}

// ---------- player actions ----------

/** Actual Caffeine/Patience/Dignity cost after Bureaucratese and talents. */
export function abilityCost(c: Character, abilityId: string): { caffeine: number; patience: number; dignity: number } {
  const def = ABILITIES[abilityId];
  let m = costMult(c);
  if (hasTalent(c, 'touchGrass') && c.cur.dignity < maxStats(c).dignity * 0.25) m *= 0.5;
  if ((def.type === 'mental' || abilityId === 'circularRef' || abilityId === 'mandatoryMeeting') && hasTalent(c, 'keyboardShortcuts')) m *= 0.7;
  const f = (v: number | undefined) => (v ? Math.max(1, Math.round(v * m)) : 0);
  let dignity = 0;
  if (def.cost.dignity) {
    dignity = Math.floor(def.cost.dignity.base + def.cost.dignity.perLevel * c.level + 0.5);
  } else if (def.cost.dignityPct) {
    dignity = Math.ceil((maxStats(c).dignity * def.cost.dignityPct) / 100);
  }
  return { caffeine: f(def.cost.caffeine), patience: f(def.cost.patience), dignity };
}

export function canAfford(c: Character, abilityId: string): boolean {
  const real = abilityCost(c, abilityId);
  if (real.caffeine > c.cur.caffeine) return false;
  if (real.patience > c.cur.patience) return false;
  if (real.dignity > 0 && c.cur.dignity <= real.dignity) return false;
  return true;
}

export function canFlee(b: Battle): boolean {
  return !b.boss;
}

export function fleeChance(c: Character): number {
  return Math.max(0.2, Math.min(0.95, 0.4 + 0.3 * (c.cur.patience / maxStats(c).patience) + fleeBonus(c)));
}

/** Raised when a combat action is refused by the rules (not an internal error). */
export class ActionDisallowedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActionDisallowedError';
  }
}

/** Execute the current party member's action. Throws ActionDisallowedError on invalid input. */
export function act(b: Battle, s: GameState, a: Action): void {
  if (b.phase !== 'input') throw new ActionDisallowedError('Not waiting for input');
  const actor = current(b)!;
  const ch = actor.char!;
  switch (a.type) {
    case 'attack': {
      const t = find(b, a.target);
      if (!t || !alive(t) || t.side !== 'enemy') throw new ActionDisallowedError('Invalid target');
      say(b, `${actor.name} attacks ${t.name}.`);
      const dmg = hit(b, actor, t, 1, { basic: true });
      if (dmg > 0 && hasClassEffect(ch, 'warrior')) actor.lastWord = 0;
      break;
    }
    case 'ability':
      useAbility(b, s, actor, ch, a.id, a.target ? find(b, a.target) : undefined);
      break;
    case 'item': {
      const def = ITEMS[a.id];
      const t = find(b, a.target);
      if (!def || def.kind !== 'consumable' || !(s.inventory[a.id] > 0)) throw new ActionDisallowedError('No such item');
      if (!t || !t.char || !alive(t)) throw new ActionDisallowedError('Invalid target');
      s.inventory[a.id] -= 1;
      if (s.inventory[a.id] <= 0) delete s.inventory[a.id];
      say(b, `${actor.name} uses ${def.name}${t === actor ? '' : ` on ${t.name}`}.`);
      applyItem(t.char, a.id, hasTalent(ch, 'pharmacyPoints') ? 1.25 : 1);
      if (def.cureAll) t.statuses = {};
      break;
    }
    case 'flee': {
      if (!canFlee(b)) throw new ActionDisallowedError('Cannot flee');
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
export function applyItem(c: Character, itemId: string, mult = 1): void {
  const def = ITEMS[itemId];
  const m = maxStats(c);
  if (def.restore) {
    for (const [r, v] of Object.entries(def.restore) as [keyof typeof m, number][]) {
      c.cur[r] = Math.min(m[r], c.cur[r] + Math.round(v * mult));
    }
  }
}

/** Debuff on an enemy: duration +1 with Calendar Invite. Wizard spreads non-stun debuffs at 33% (DES-80). */
function debuff(b: Battle, actor: Combatant, target: Combatant, st: StatusId, turns: number): void {
  const dur = turns + (actor.char && hasTalent(actor.char, 'calendarInvite') ? 1 : 0);
  addStatus(target, st, dur, actor);
  if (target.side === 'enemy') addThreat(b, actor, 0.25);
  if (hasClassEffect(actor.char, 'wizard') && st !== 'stunned' && target.side === 'enemy') {
    for (const other of b.enemies) {
      if (other === target || !alive(other)) continue;
      if (chance(CLASS_EFFECTS.wizardSpreadChance)) {
        addStatus(other, st, dur, actor);
        if (st === 'poisoned' && target.poison !== undefined) other.poison = target.poison;
        say(b, `${other.name} also catches ${STATUS_INFO[st].name}.`);
      }
    }
  }
}
/** Bard-style buff on allies: duration +1 with Bottomless Spritz. */
function buff(actor: Combatant, target: Combatant, st: StatusId, turns: number): void {
  addStatus(target, st, turns + (actor.char && hasTalent(actor.char, 'bottomlessSpritz') ? 1 : 0));
}
function heal(b: Battle, actor: Combatant, target: Combatant, amount: number): void {
  const ch = actor.char!;
  let amt = Math.round(amount * scaleMult(ch, 'streetSmarts'));
  if (hasTalent(ch, 'expiredPrescription') && chance(0.2)) {
    amt *= 2;
    say(b, 'Expired, but twice as strong.');
  }
  if (hasClassEffect(ch, 'cleric')) {
    const share = hp(target) / maxHp(target);
    amt = Math.round(amt * (1 + CLASS_EFFECTS.clericMaxHealBonus * (1 - share)));
  }
  const before = hp(target);
  setHp(target, before + amt);
  const actual = hp(target) - before;
  if (actual > 0 && maxHp(target) > 0) addThreat(b, actor, actual / maxHp(target));
  say(b, `${target.name} recovers ${amt} Dignity.`);
}
function stun(b: Battle, actor: Combatant, target: Combatant, base: number, line: string, fail: string, turns = 1): void {
  const ch = actor.char!;
  const p = base + socialBonus(ch) - (target.enemyId && ENEMIES[target.enemyId].boss ? 0.2 : 0);
  if (chance(p)) {
    addStatus(target, 'stunned', turns);
    if (target.side === 'enemy') addThreat(b, actor, 0.25);
    say(b, line);
  } else say(b, fail);
}

function useAbility(b: Battle, s: GameState, actor: Combatant, ch: Character, id: string, target?: Combatant): void {
  const def = ABILITIES[id];
  if (!def) throw new ActionDisallowedError('Unknown ability');
  if (!ch.talents.includes(id)) throw new ActionDisallowedError('Ability not learned');
  if ((id === 'secondCall' || id === 'adjourned') && (actor.uses?.[id] ?? 0) > 0) {
    throw new ActionDisallowedError('Already used this fight');
  }
  if (id === 'secondCall' && !b.party.some((p) => !alive(p))) {
    throw new ActionDisallowedError('No knocked-out party member');
  }
  if (!canAfford(ch, id)) throw new ActionDisallowedError('Not enough resources');
  if ((def.target === 'enemy' && (!target || target.side !== 'enemy' || !alive(target))) ||
      (def.target === 'ally' && (!target || target.side !== 'party' || !alive(target)))) {
    throw new ActionDisallowedError('Invalid target');
  }
  say(b, `${actor.name} uses ${def.name}!`);
  const paid = abilityCost(ch, id);
  if (hasTalent(ch, 'macroEnabled') && chance(0.2)) say(b, 'The macro runs itself. Free!');
  else {
    ch.cur.caffeine -= paid.caffeine;
    ch.cur.patience -= paid.patience;
  }
  if (paid.dignity > 0) ch.cur.dignity -= paid.dignity;
  actor.uses = { ...actor.uses, [id]: (actor.uses?.[id] ?? 0) + 1 };
  const enemies = b.enemies.filter(alive);
  const allies = b.party.filter(alive);
  const sc: HitOpts = { scale: def.scale, type: def.type };
  const t = target!;
  let didDamage = false;
  const doHit = (tgt: Combatant, mult: number, opts?: HitOpts) => {
    const d = hit(b, actor, tgt, mult, opts);
    if (d > 0) didDamage = true;
    return d;
  };
  switch (id) {
    // ----- Barbarian
    case 'roadRage':
      doHit(t, 3.3, sc);
      if (!alive(t) && alive(actor) && paid.dignity > 0) {
        setHp(actor, hp(actor) + paid.dignity);
      }
      break;
    case 'doubleParking':
      addStatus(actor, 'taunt');
      drawAggro(b, actor);
      say(b, `${actor.name} blocks the whole street. All eyes on them.`);
      break;
    case 'towTruck':
      doHit(t, 0.8, sc);
      if (alive(t)) stun(b, actor, t, 0.8, `${t.name} gets towed away for a turn.`, `${t.name} pays the fine on the spot.`);
      break;
    case 'hornBlast':
      doHit(t, 1.3, sc);
      if (alive(t) && chance(0.3 + socialBonus(ch))) {
        debuff(b, actor, t, 'exhaustion', STATUS_TURNS);
        say(b, `${t.name} is exhausted by the noise.`);
      }
      break;
    case 'rushHour':
      for (const e of enemies) doHit(e, 1.6, sc);
      break;
    // ----- Rogue
    case 'unexpectedItem': {
      doHit(t, 0.8, sc);
      if (alive(actor)) {
        setHp(actor, hp(actor) + Math.round(maxHp(actor) * 0.04));
      }
      const coins = income(randInt(2, 5) * Math.max(1, t.level));
      s.coins += coins;
      say(b, `${actor.name} pockets ${coins} coins. Nobody saw anything.`);
      if (hasTalent(ch, 'fiveFinger') && chance(0.08)) {
        say(b, `...and a ${dropGear(s, 'overworld', GEAR_IDS)}!`);
      } else if (chance(0.15)) {
        say(b, `...and a ${grantItem(s, pick(CONSUMABLE_IDS))}.`);
      }
      break;
    }
    case 'skipQueue':
      doHit(t, 1, sc);
      // Works on every use, except during the extra turn it just gave (no endless chains).
      if (b.bonusTurn !== actor.key) {
        b.extraTurn = actor.key;
        say(b, `${actor.name} slips to the front of the queue.`);
      } else {
        say(b, `${actor.name} is already at the front: no extra turn this time.`);
      }
      break;
    case 'cartRam':
      doHit(t, 1.9, { ...sc, critBonus: 0.35 });
      break;
    case 'clearanceSale':
      for (const e of enemies) doHit(e, 0.95 * (1 + 0.6 * (1 - hp(e) / maxHp(e))), sc);
      break;
    case 'securityTagTrap':
      addStatus(actor, 'tagged', 3);
      say(b, `${actor.name} hides a security tag somewhere. Come closer.`);
      break;
    // ----- Cleric
    case 'takeTwo':
      heal(b, actor, t, 26 + 2.4 * ch.level);
      t.statuses = {};
      break;
    case 'handSanitizer':
      t.statuses = {};
      addStatus(t, 'sanitized', 3);
      say(b, `${t.name} is squeaky clean and immune to everything.`);
      break;
    case 'firstAidKit':
      doHit(t, 1.15, sc);
      heal(b, actor, actor, 8 + 2 * ch.level);
      break;
    case 'sideEffects':
      t.poison = Math.max(1, Math.round(power(actor) * 0.5 * scaleMult(ch, 'streetSmarts')));
      debuff(b, actor, t, 'poisoned', 3);
      debuff(b, actor, t, 'exhaustion', 3);
      say(b, `${t.name} reads the side effects. All of them apply.`);
      break;
    case 'groupPharmacy':
      for (const a of allies) heal(b, actor, a, 50 + 1.5 * ch.level);
      break;
    // ----- Bard
    case 'happyHour':
      for (const a of allies) {
        heal(b, actor, a, 4 + 3.6 * ch.level);
        buff(actor, a, 'happyHour', 3);
      }
      say(b, 'Happy Hour! Everyone feels great.');
      break;
    case 'leftOnRead':
      doHit(t, 2, sc);
      break;
    case 'toast':
      for (const a of allies) {
        heal(b, actor, a, 8 + 4 * ch.level);
        buff(actor, a, 'toasted', 3);
      }
      break;
    case 'karaoke':
      for (const a of allies) buff(actor, a, 'hyped', 3);
      say(b, 'Karaoke Night! Nobody is ready. Everybody is hyped.');
      break;
    case 'anecdote':
      doHit(t, 0.8, { scale: 'smallTalk', type: 'mental' });
      if (alive(t)) {
        const turns = t.enemyId && ENEMIES[t.enemyId].boss ? 1 : 2;
        stun(b, actor, t, 0.5, `${t.name} is trapped in an anecdote about your cousin's wedding.`, `${t.name} just says "mm-hm" and walks on.`, turns);
      }
      break;
    case 'compliment':
      doHit(t, 3, sc);
      if (alive(t)) {
        debuff(b, actor, t, 'exposed', 3);
        say(b, `"Brave of you to wear that." ${t.name} drops their guard.`);
      }
      break;
    // ----- Wizard
    case 'vlookup':
      doHit(t, 2, { ...sc, ignoreDefense: true });
      if (alive(t)) debuff(b, actor, t, 'exposed', 2);
      break;
    case 'perMyLastEmail':
      doHit(t, 1.6, sc);
      if (alive(t)) debuff(b, actor, t, 'weakened', 3);
      break;
    case 'circularRef':
      if (chance(0.9 + socialBonus(ch))) {
        debuff(b, actor, t, 'confused', 3);
        say(b, `${t.name} stares at a formula that refers to itself.`);
      } else say(b, `${t.name} closes the spreadsheet without saving.`);
      break;
    case 'mandatoryMeeting':
      for (const e of enemies) stun(b, actor, e, ENEMIES[e.enemyId!].boss ? 0.7 : 1, `${e.name} has to attend.`, `${e.name} declines the invite.`);
      break;
    case 'replyAll':
      for (const e of enemies) doHit(e, 1.3, sc);
      break;
    // ----- Keyboard Warrior
    case 'wellActually':
      doHit(t, 1.5, sc);
      addStatus(actor, 'spotlight', 2);
      drawAggro(b, actor);
      say(b, `"Well, actually..." Everyone turns to ${actor.name}.`);
      break;
    case 'source':
      doHit(t, 0.6, sc);
      if (alive(t)) {
        debuff(b, actor, t, 'embarrassed', STATUS_TURNS);
        say(b, `${t.name} has no source. Embarrassing.`);
      }
      break;
    case 'wallOfText': {
      const n = (actor.uses?.wallOfText ?? 1) - 1;
      doHit(t, 1.9 + 0.6 * Math.min(3, n), sc);
      if (n > 0) say(b, `The wall is ${n + 1} paragraphs long now.`);
      break;
    }
    case 'commentWar':
      actor.dugIn = Math.min(0.4, 0.075 * enemies.length);
      addStatus(actor, 'spotlight', 3);
      addStatus(actor, 'dugIn', 3);
      drawAggro(b, actor);
      say(b, `${actor.name} starts a Comment Section War. Everyone piles on (-${Math.round(actor.dugIn * 100)}% damage taken).`);
      break;
    case 'doxxing':
      debuff(b, actor, t, 'weakened', 4);
      say(b, `"I know where you park." ${t.name} looks worried.`);
      break;
    // ----- Unique companions (data/uniques.ts)
    case 'pointOfOrder':
      doHit(t, 1.2, sc);
      if (alive(t)) stun(b, actor, t, 0.6, `"Point of order!" ${t.name} has to wait for the floor.`, `${t.name} ignores the procedure.`);
      break;
    case 'motionCarried':
      for (const a of allies) {
        heal(b, actor, a, Math.max(1, 4.5 * ch.level - 4));
        buff(actor, a, 'toasted', 3);
      }
      say(b, 'Motion carried, unanimously. The party feels represented.');
      break;
    case 'readMinutes':
      say(b, `${actor.name} reads the minutes of the last meeting. All of them.`);
      for (const e of enemies) {
        doHit(e, 1.6, sc);
        if (alive(e) && chance(0.3 + socialBonus(ch))) {
          debuff(b, actor, e, 'exhaustion', STATUS_TURNS);
          say(b, `${e.name} nods off.`);
        }
      }
      break;
    case 'secondCall': {
      const ko = b.party.find((p) => !alive(p));
      if (ko) {
        setHp(ko, Math.round(maxHp(ko) * 0.3));
        ko.statuses = {};
        if (ko.statusSrc) delete ko.statusSrc;
        ko.next = b.time + actionDelay(ko);
        say(b, `Second call! ${ko.name} is back in session.`);
      }
      break;
    }
    case 'adjourned':
      for (const e of enemies) {
        const p = e.enemyId && ENEMIES[e.enemyId].boss ? 0.7 : 0.9;
        if (chance(p)) {
          addStatus(e, 'stunned', 1);
          addThreat(b, actor, 0.25);
          say(b, `${e.name} leaves for the day.`);
        } else {
          say(b, `${e.name} demands a recount.`);
        }
      }
      break;
  }
  if (didDamage && hasClassEffect(ch, 'warrior')) actor.lastWord = 0;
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
  checkEnrage(b, e); // poison or thorns may have pushed it below half
  if (has(e, 'confused') && chance(0.8)) {
    say(b, `${e.name} is confused and hits itself.`);
    hit(b, e, e, 0.8);
    return;
  }
  const odds = targetOdds(b, e.key);
  let target = targets[targets.length - 1];
  let r = rand();
  for (const t of targets) {
    r -= odds[t.key] ?? 0;
    if (r < 0) {
      target = t;
      break;
    }
  }
  if (chance(def.special.chance)) {
    const moves = [def.special, ...(def.moves ?? [])];
    // A boss at full health doesn't waste a turn healing itself.
    const usable = moves.filter((m) => !(m.healSelfPct && !m.damageMult && hp(e) >= maxHp(e) * 0.9));
    const weights = usable.map((m) => moveWeight(e, m, target, targets));
    const totalW = weights.reduce((a, x) => a + x, 0);
    if (totalW <= 0) {
      say(b, `${e.name} attacks ${target.name}.`);
      hit(b, e, target, 1, { basic: true });
      return;
    }
    let mr = rand() * totalW;
    let chosen = usable[usable.length - 1];
    for (let i = 0; i < usable.length; i++) {
      mr -= weights[i];
      if (mr < 0) {
        chosen = usable[i];
        break;
      }
    }
    if (chosen.drainPatience && !chosen.damageMult && !chosen.aoe && chance(0.7)) {
      let best = targets[0];
      let bestPat = best.char?.cur.patience ?? 0;
      for (let i = 1; i < targets.length; i++) {
        const pat = targets[i].char?.cur.patience ?? 0;
        if (pat > bestPat) {
          bestPat = pat;
          best = targets[i];
        }
      }
      target = best;
    }
    enemyMove(b, s, e, chosen, target, targets);
  } else {
    say(b, `${e.name} attacks ${target.name}.`);
    hit(b, e, target, 1, { basic: true });
  }
}

function moveWeight(e: Combatant, m: EnemyMove, target: Combatant, targets: Combatant[]): number {
  let w = 1;
  if (m.healSelfPct) w *= hp(e) < maxHp(e) * 0.5 ? 3 : 0.4;
  if (m.aoe) w *= targets.length > 1 ? 2 : 0.5;
  if (m.selfStatus) {
    if (has(e, m.selfStatus)) w *= 0;
    else if (m.selfStatus === 'dugIn' && hp(e) < maxHp(e) * 0.6) w *= 2;
  }
  if (m.status) {
    const moveTargets = m.aoe ? targets : [target];
    if (moveTargets.every((t) => has(t, m.status!)) || moveTargets.every((t) => has(t, 'sanitized'))) {
      w *= m.damageMult >= 1 ? 0.6 : 0;
    }
  }
  if (m.drainPatience && !m.damageMult) {
    const moveTargets = m.aoe ? targets : [target];
    if (moveTargets.every((t) => (t.char?.cur.patience ?? 0) < 5)) w *= 0;
  }
  return w;
}

function enemyMove(b: Battle, s: GameState, e: Combatant, sp: EnemyMove, target: Combatant, targets: Combatant[]): void {
  const selfOnly = !sp.damageMult && !sp.drainPatience && !sp.stealCoinsPct && !sp.status;
  if (selfOnly) say(b, `${e.name} uses "${sp.name}"!`);
  else say(b, `${e.name} uses "${sp.name}" on ${sp.aoe ? 'the whole party' : target.name}!`);
  for (const t of sp.aoe ? targets : selfOnly ? [] : [target]) {
    if (!alive(t)) continue;
    if (sp.damageMult > 0) hit(b, e, t, sp.damageMult);
    if (sp.drainPatience && t.char) {
      const drain = Math.round(sp.drainPatience * (1 - 0.15 * gearMult(t.char, 'calm')));
      t.char.cur.patience = Math.max(0, t.char.cur.patience - drain);
      say(b, `${t.name} loses ${drain} Patience.`);
    }
    if (sp.status && alive(t)) inflict(b, t, sp.status);
  }
  if (sp.stealCoinsPct && s.coins > 0) {
    const stolen = Math.max(1, Math.floor((s.coins * sp.stealCoinsPct) / 100));
    s.coins -= stolen;
    say(b, `${e.name} pockets ${stolen} coins.`);
  }
  if (!alive(e)) return;
  if (sp.healSelfPct) {
    const gain = Math.round(maxHp(e) * sp.healSelfPct);
    setHp(e, Math.min(maxHp(e), hp(e) + gain));
    say(b, `${e.name} recovers ${gain} Dignity.`);
  }
  if (sp.selfStatus === 'dugIn') {
    e.dugIn = 0.3;
    addStatus(e, 'dugIn', 2);
    say(b, `${e.name}: ${STATUS_INFO.dugIn.name}!`);
  } else if (sp.selfStatus) {
    addStatus(e, sp.selfStatus);
    say(b, `${e.name}: ${STATUS_INFO[sp.selfStatus].name}!`);
  }
}

/** Zone bosses get angrier once, the first time they drop to half Dignity. */
function checkEnrage(b: Battle, e: Combatant): void {
  const rage = e.enemyId ? ENEMIES[e.enemyId].enrage : undefined;
  if (!rage || e.flags?.enraged || !alive(e) || hp(e) > maxHp(e) / 2) return;
  e.flags = { ...e.flags, enraged: true };
  e.powerMult = (e.powerMult ?? 1) * 1.2;
  say(b, `${e.name}: "${rage.name}"! ${rage.line}`);
}

/** Probability that enemy `enemyKey` targets each living party member (DES-81). */
export function targetOdds(b: Battle, enemyKey: string): Record<string, number> {
  const targets = b.party.filter(alive);
  const out: Record<string, number> = {};
  if (targets.length === 0) return out;
  if (targets.length === 1) {
    out[targets[0].key] = 1;
    return out;
  }
  const enemy = find(b, enemyKey);
  const ep = enemy && enemy.enemyId ? enemyPower(enemy) : 0;
  const threats = targets.map((t) => currentThreat(b, t));
  const denom = Math.max(0.5, threats.reduce((a, x) => a + x, 0));
  const weights = targets.map((t, i) => {
    const k = hp(t) <= 0.9 * ep ? 1 : 0;
    const a = has(t, 'taunt') || has(t, 'spotlight') ? 10 : 1;
    const l = t.char ? Math.max(0.25, 1 - 0.5 * gearMult(t.char, 'lowProfile')) : 1;
    return (1 + (2 * threats[i]) / denom + k) * a * l;
  });
  const total = weights.reduce((a, x) => a + x, 0);
  for (let i = 0; i < targets.length; i++) {
    out[targets[i].key] = weights[i] / total;
  }
  return out;
}

/** An enemy status on a party member, unless they resist it. */
function inflict(b: Battle, target: Combatant, st: StatusId): void {
  const ch = target.char;
  const name = STATUS_INFO[st].name;
  if (ch) {
    if (has(target, 'sanitized')) return say(b, `${target.name} is sanitized. No ${name}.`);
    if (hasTalent(ch, 'neverWrong') && (st === 'exhaustion' || st === 'embarrassed')) return say(b, `${target.name} is Never Wrong. No ${name}.`);
    const others = b.party.filter((p) => p !== target && p.char).map((p) => p.char!);
    if (chance(resistChance(ch, others))) return say(b, `${target.name} saw that one coming. No ${name}.`);
  }
  addStatus(target, st);
  say(b, `${target.name}: ${name}!`);
}
