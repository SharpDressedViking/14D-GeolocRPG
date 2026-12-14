import { act, alive, canAfford, current, hp, maxHp, stepAuto, type Battle } from '../src/combat';
import { unlockedAbilities } from '../src/character';
import { ABILITIES } from '../src/data/classes';
import type { GameState } from '../src/types';

/**
 * Simple autopilot used by tests and the balance report.
 * Heals when someone is below 45%, uses a buff/control ability once in a while,
 * otherwise the strongest affordable damaging ability, otherwise attacks.
 */
export function autoplay(b: Battle, s: GameState, useAbilities = true): void {
  let guard = 0;
  while (b.phase !== 'over' && guard++ < 800) {
    if (b.phase === 'auto') {
      stepAuto(b, s);
      continue;
    }
    const actor = current(b)!;
    const ch = actor.char!;
    const enemies = b.enemies.filter(alive);
    const target = enemies.reduce((a, e) => (hp(e) < hp(a) ? e : a), enemies[0]);
    const usable = useAbilities ? unlockedAbilities(ch).filter((id) => canAfford(ch, id)) : [];
    const hurt = b.party.filter(alive).find((p) => hp(p) < maxHp(p) * 0.45);
    const heal = usable.find((id) => ['takeTwo', 'groupPharmacy', 'toast', 'firstAidKit'].includes(id) && id !== 'firstAidKit');
    if (hurt && heal) {
      act(b, s, { type: 'ability', id: heal, target: ABILITIES[heal].target === 'ally' ? hurt.key : undefined });
      continue;
    }
    const support = usable.find(
      (id) => ['happyHour', 'karaoke', 'doubleParking', 'commentWar', 'securityTagTrap', 'anecdote', 'circularRef', 'doxxing', 'mandatoryMeeting', 'sideEffects'].includes(id) && !(actor.uses?.[id]),
    );
    if (support && b.round <= 2) {
      act(b, s, { type: 'ability', id: support, target: ABILITIES[support].target === 'enemy' ? target.key : undefined });
      continue;
    }
    const dmg = usable.filter((id) => ABILITIES[id].type && ABILITIES[id].target !== 'ally').reverse();
    const pickDmg = enemies.length > 1 ? dmg.find((id) => ABILITIES[id].target === 'allEnemies') ?? dmg[0] : dmg.find((id) => ABILITIES[id].target === 'enemy') ?? dmg[0];
    if (pickDmg) act(b, s, { type: 'ability', id: pickDmg, target: ABILITIES[pickDmg].target === 'enemy' ? target.key : undefined });
    else act(b, s, { type: 'attack', target: target.key });
  }
}
