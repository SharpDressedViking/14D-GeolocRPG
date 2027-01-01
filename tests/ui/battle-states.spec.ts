import { expect, test } from '@playwright/test';
import { createPhone } from './phone';

async function startGame(context: Parameters<typeof createPhone>[0], name = 'Elena') {
  const phone = await createPhone(context);
  await phone.page.goto('/');
  await phone.page.locator('.name-input').fill(name);
  await phone.page.getByRole('button', { name: 'Start the adventure' }).click();
  await expect(phone.page.locator('#game')).toBeVisible();
  await phone.page.evaluate(() => {
    const app = (window as any).app;
    app.s.tutorial.unread = null;
    app.s.tutorial.queue = [];
    app.cardOpen = false;
    document.querySelector('#sheet')?.classList.remove('open');
    document.querySelector('#sheet')?.replaceChildren();
  });
  return phone;
}

test('DES-38 battle state transitions, one write per start/action/auto step, none for disallowed action', async ({ context }) => {
  const phone = await startGame(context);

  const result = await phone.page.evaluate(async () => {
    const app = (window as any).app;
    const origSet = Storage.prototype.setItem;
    let saveWrites = 0;
    const battleSnapshots: unknown[] = [];
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') {
        saveWrites++;
        try {
          battleSnapshots.push(JSON.parse(v).battle);
        } catch {
          battleSnapshots.push('PARSE_ERROR');
        }
      }
      return origSet.call(this, k, v);
    };

    try {
      // nessuno -> input / auto
      saveWrites = 0;
      battleSnapshots.length = 0;
      app.startEncounter([{ id: 'pigeon', level: 1 }]);
      const writesAfterStart = saveWrites;
      const savedAfterStart = battleSnapshots[battleSnapshots.length - 1] as any;
      const hasSavedBattle = !!savedAfterStart && (savedAfterStart.phase === 'input' || savedAfterStart.phase === 'auto');

      // Ensure enemy survives first turn and player survives auto step
      app.battle.enemies[0].hp = 500;
      app.battle.enemies[0].maxHp = 500;
      app.battle.party[0].char.cur.dignity = Math.max(app.battle.party[0].char.cur.dignity, 50);

      // Put player first deterministically
      app.battle.actor = app.battle.party[0].key;
      app.battle.phase = 'input';
      app.battle.party[0].next = 100;
      app.battle.enemies[0].next = 120;
      app.renderCombat();

      // Disallowed action (invalid ability) must NOT write
      const beforeInvalid = saveWrites;
      app.combatAction({ type: 'ability', id: 'nonexistent_ability' });
      const writesAfterInvalid = saveWrites - beforeInvalid;

      // Valid action: input -> auto (1 write)
      const beforeValid = saveWrites;
      app.combatAction({ type: 'attack', target: app.battle.enemies[0].key });
      const writesAfterValid = saveWrites - beforeValid;
      const phaseAfterValid = app.battle?.phase ?? null;

      // Calling scheduleAuto repeatedly keeps at most one pending timer
      const timer1 = app.autoTimer;
      app.scheduleAuto();
      const timer2 = app.autoTimer;
      const replacedSingleTimer = app.battle?.phase === 'auto' && !app.battle?.outcome
        ? (timer1 !== undefined && timer2 !== undefined && timer1 !== timer2)
        : true;

      // Auto step: auto -> input (1 write)
      const beforeAuto = saveWrites;
      await new Promise((r) => setTimeout(r, 900));
      const writesAfterAuto = saveWrites - beforeAuto;
      const phaseAfterAuto = app.battle?.phase ?? null;
      const savedAfterAuto = battleSnapshots[battleSnapshots.length - 1] as any;

      // Transition input -> esito (win): 1 write with battle: null
      app.battle.actor = app.battle.party[0].key;
      app.battle.phase = 'input';
      app.battle.enemies[0].hp = 1;
      const beforeWin = saveWrites;
      app.combatAction({ type: 'attack', target: app.battle.enemies[0].key });
      const writesAfterWin = saveWrites - beforeWin;
      const outcomeAfterWin = app.battle?.outcome ?? null;
      const savedAfterWin = battleSnapshots[battleSnapshots.length - 1];

      // Transition esito -> nessuno via endBattle(false)
      app.endBattle(false);
      const battleAfterClose = app.battle;

      // Dismiss any card opened by nextCard() before starting the next encounter
      app.cardOpen = false;
      app.s.tutorial.unread = null;
      app.s.tutorial.queue = [];
      app.s.campaign.unread = null;
      document.querySelector('#sheet')?.classList.remove('open');
      document.querySelector('#sheet')?.replaceChildren();

      // Transition auto -> esito (lose): enemy kills player on auto step
      app.startEncounter([{ id: 'pigeon', level: 1 }]);
      app.battle.party[0].char.cur.dignity = 1;
      app.battle.enemies[0].hp = 500;
      app.battle.enemies[0].maxHp = 500;
      app.battle.actor = app.battle.enemies[0].key;
      app.battle.phase = 'auto';
      app.battle.enemies[0].next = 100;
      app.battle.party[0].next = 999;
      app.renderCombat();
      const beforeAutoEnd = saveWrites;
      let waited = 0;
      while (app.battle && !app.battle.outcome && waited < 5000) {
        await new Promise((r) => setTimeout(r, 150));
        waited += 150;
      }
      const writesOnAutoEnd = saveWrites - beforeAutoEnd;
      const autoEndOutcome = app.battle?.outcome ?? null;
      const savedAfterAutoEnd = battleSnapshots[battleSnapshots.length - 1];
      app.endBattle(false);

      // Transition to esito via walk-away (fled) through real checkWalkAway path
      app.moveTo(45.4642, 9.19, { teleport: true });
      app.cardOpen = false;
      app.s.tutorial.unread = null;
      app.s.tutorial.queue = [];
      app.s.campaign.unread = null;
      document.querySelector('#sheet')?.classList.remove('open');
      document.querySelector('#sheet')?.replaceChildren();
      app.s.humiliatedUntil = null;
      app.s.player.cur.dignity = Math.max(app.s.player.cur.dignity, 50);
      app.startEncounter([{ id: 'pigeon', level: 1 }]);
      app.battleOrigin = { lat: 45.4642, lon: 9.19 };
      app.battle.actor = app.battle.party[0].key;
      app.battle.phase = 'input';
      const nowWa = Date.now();
      app.pos = { lat: 45.4650, lon: 9.19 }; // > 60 m away
      app.posStale = false;
      app.lastPosAt = nowWa;
      app.farSince = nowWa - 11_000;
      const beforeWalkAway = saveWrites;
      app.checkWalkAway(nowWa);
      const writesAfterWalkAway = saveWrites - beforeWalkAway;
      const walkAwayOutcome = app.battle?.outcome ?? null;
      const savedAfterWalkAway = battleSnapshots[battleSnapshots.length - 1];
      app.endBattle(false);

      return {
        writesAfterStart,
        hasSavedBattle,
        writesAfterInvalid,
        writesAfterValid,
        phaseAfterValid,
        replacedSingleTimer,
        writesAfterAuto,
        phaseAfterAuto,
        autoSavedBattle: !!savedAfterAuto,
        writesAfterWin,
        outcomeAfterWin,
        savedAfterWin,
        battleAfterClose,
        writesOnAutoEnd,
        autoEndOutcome,
        savedAfterAutoEnd,
        writesAfterWalkAway,
        walkAwayOutcome,
        savedAfterWalkAway,
      };
    } finally {
      Storage.prototype.setItem = origSet;
    }
  });

  expect(result.writesAfterStart).toBe(1);
  expect(result.hasSavedBattle).toBe(true);
  expect(result.writesAfterInvalid).toBe(0);
  expect(result.writesAfterValid).toBe(1);
  expect(result.phaseAfterValid).toBe('auto');
  expect(result.replacedSingleTimer).toBe(true);
  expect(result.writesAfterAuto).toBe(1);
  expect(result.phaseAfterAuto).toBe('input');
  expect(result.autoSavedBattle).toBe(true);
  expect(result.writesAfterWin).toBe(1);
  expect(result.outcomeAfterWin).toBe('win');
  expect(result.savedAfterWin).toBeNull();
  expect(result.battleAfterClose).toBeNull();
  expect(result.writesOnAutoEnd).toBeGreaterThanOrEqual(1);
  expect(result.autoEndOutcome).toBe('lose');
  expect(result.savedAfterAutoEnd).toBeNull();
  expect(result.writesAfterWalkAway).toBe(1);
  expect(result.walkAwayOutcome).toBe('fled');
  expect(result.savedAfterWalkAway).toBeNull();
  phone.assertClean();
});

test('INV-3: fight inside a Zone writes once per turn and keeps battle always null', async ({ context }) => {
  const phone = await startGame(context);

  const result = await phone.page.evaluate(async () => {
    const app = (window as any).app;
    const origSet = Storage.prototype.setItem;
    const battleFields: unknown[] = [];
    let writes = 0;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') {
        writes++;
        try {
          battleFields.push(JSON.parse(v).battle);
        } catch {
          battleFields.push('PARSE_ERROR');
        }
      }
      return origSet.call(this, k, v);
    };

    try {
      const z = {
        id: 'test-zone-1',
        name: 'Test Zone',
        theme: 'queue',
        place: 'Square',
        lat: 45,
        lon: 9,
        found: true,
        wave: 0,
        cleared: false,
        run: false,
      };
      app.s.zones.list.push(z);

      writes = 0;
      app.startZoneWave(z);
      const writesOnStart = writes;

      // Ensure enemy survives first turn and player survives auto step
      app.battle.enemies[0].hp = 500;
      app.battle.enemies[0].maxHp = 500;
      app.battle.party[0].char.cur.dignity = Math.max(app.battle.party[0].char.cur.dignity, 50);

      // Disallowed action writes 0
      app.battle.actor = app.battle.party[0].key;
      app.battle.phase = 'input';
      app.battle.party[0].next = 100;
      app.battle.enemies[0].next = 120;
      const beforeInvalid = writes;
      app.combatAction({ type: 'ability', id: 'nonexistent_ability' });
      const writesOnInvalid = writes - beforeInvalid;

      // Valid input action writes exactly 1
      const beforeInput = writes;
      app.combatAction({ type: 'attack', target: app.battle.enemies[0].key });
      const writesOnInput = writes - beforeInput;

      // Auto step writes exactly 1
      const beforeAuto = writes;
      await new Promise((r) => setTimeout(r, 900));
      const writesOnAuto = writes - beforeAuto;

      // Finish wave 0 -> esito (win), 1 write
      app.battle.actor = app.battle.party[0].key;
      app.battle.phase = 'input';
      for (const e of app.battle.enemies) e.hp = 1;
      // Leave only last enemy alive so single hit finishes wave
      for (let i = 0; i < app.battle.enemies.length - 1; i++) app.battle.enemies[i].hp = 0;
      const lastEnemy = app.battle.enemies[app.battle.enemies.length - 1];
      const beforeWin = writes;
      app.combatAction({ type: 'attack', target: lastEnemy.key });
      const writesOnWin = writes - beforeWin;
      const waveAfterWin = z.wave;

      // Transition esito -> next wave start (1 write)
      const beforeNext = writes;
      app.endBattle(true);
      const writesOnNextWave = writes - beforeNext;
      const inNextWave = !!app.battle && app.battle.zone?.wave === 1;

      return {
        writesOnStart,
        writesOnInvalid,
        writesOnInput,
        writesOnAuto,
        writesOnWin,
        waveAfterWin,
        writesOnNextWave,
        inNextWave,
        totalWrites: battleFields.length,
        allNull: battleFields.every((b) => b === null),
      };
    } finally {
      Storage.prototype.setItem = origSet;
    }
  });

  expect(result.writesOnStart).toBe(1);
  expect(result.writesOnInvalid).toBe(0);
  expect(result.writesOnInput).toBe(1);
  expect(result.writesOnAuto).toBe(1);
  expect(result.writesOnWin).toBe(1);
  expect(result.waveAfterWin).toBe(1);
  expect(result.writesOnNextWave).toBe(1);
  expect(result.inNextWave).toBe(true);
  expect(result.totalWrites).toBe(5);
  expect(result.allNull).toBe(true);
  phone.assertClean();
});
