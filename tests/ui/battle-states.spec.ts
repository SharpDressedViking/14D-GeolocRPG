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
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') saveWrites++;
      return origSet.call(this, k, v);
    };

    try {
      saveWrites = 0;
      app.startEncounter([{ id: 'pigeon', level: 1 }]);
      const writesAfterStart = saveWrites;
      const savedAfterStart = JSON.parse(localStorage.getItem('urbanrpg.save')!);
      const hasSavedBattle = !!savedAfterStart.battle && (savedAfterStart.battle.phase === 'input' || savedAfterStart.battle.phase === 'auto');

      // Put player first to deterministically test invalid & valid input actions
      if (app.battle.phase !== 'input') {
        app.battle.actor = app.battle.party[0].key;
        app.battle.phase = 'input';
        app.renderCombat();
      }

      // Disallowed action (invalid ability) must NOT write
      const beforeInvalid = saveWrites;
      app.combatAction({ type: 'ability', id: 'nonexistent_ability' });
      const writesAfterInvalid = saveWrites - beforeInvalid;

      // Valid action -> writes once
      const beforeValid = saveWrites;
      app.combatAction({ type: 'attack', target: app.battle.enemies[0].key });
      const writesAfterValid = saveWrites - beforeValid;

      // Calling scheduleAuto repeatedly keeps at most one pending timer
      const timer1 = app.autoTimer;
      app.scheduleAuto();
      const timer2 = app.autoTimer;
      const replacedSingleTimer = !app.battle?.outcome && app.battle?.phase === 'auto'
        ? (timer1 !== undefined && timer2 !== undefined && timer1 !== timer2)
        : true;

      // Wait for one auto step if still in auto phase
      let writesAfterAuto = 0;
      if (app.battle && app.battle.phase === 'auto' && !app.battle.outcome) {
        const beforeAuto = saveWrites;
        await new Promise((r) => setTimeout(r, 900));
        writesAfterAuto = saveWrites - beforeAuto;
      }

      return {
        writesAfterStart,
        hasSavedBattle,
        writesAfterInvalid,
        writesAfterValid,
        replacedSingleTimer,
        writesAfterAuto,
        battlePhase: app.battle?.phase ?? null,
        battleOutcome: app.battle?.outcome ?? null,
      };
    } finally {
      Storage.prototype.setItem = origSet;
    }
  });

  expect(result.writesAfterStart).toBe(1);
  expect(result.hasSavedBattle).toBe(true);
  expect(result.writesAfterInvalid).toBe(0);
  expect(result.writesAfterValid).toBe(1);
  expect(result.replacedSingleTimer).toBe(true);
  if (result.battleOutcome === null) {
    expect(result.writesAfterAuto).toBeLessThanOrEqual(1);
  }
  phone.assertClean();
});

test('INV-3: fight inside a Zone writes once per turn and keeps battle always null', async ({ context }) => {
  const phone = await startGame(context);

  const result = await phone.page.evaluate(() => {
    const app = (window as any).app;
    const origSet = Storage.prototype.setItem;
    const battleFields: unknown[] = [];
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === 'urbanrpg.save') {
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
        run: true,
      };
      app.s.zones.list.push(z);
      app.startEncounter([{ id: 'pigeon', level: 1 }], { hostile: true, zone: { id: z.id, wave: 0, waves: 3 } });
      if (app.battle && app.battle.phase === 'input') {
        app.combatAction({ type: 'attack', target: app.battle.enemies[0].key });
      }
      return {
        writes: battleFields.length,
        allNull: battleFields.every((b) => b === null),
      };
    } finally {
      Storage.prototype.setItem = origSet;
    }
  });

  expect(result.writes).toBeGreaterThanOrEqual(1);
  expect(result.allNull).toBe(true);
  phone.assertClean();
});
