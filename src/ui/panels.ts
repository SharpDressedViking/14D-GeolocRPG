import { setLang, translateStatic } from '../i18n';
import { langRow } from './lang';
import type { App } from '../app';
import { cost, income } from '../data/economy';
import { applyItem, foeLevel } from '../combat';
import { applyEvent } from '../events';
import { autoSpend, randomCompanion, temperament } from '../build';
import { accessoryBonus, clampToMax, gearAttack, gearAttrBonus, maxStats, priceMult, recruitCost, spendPoint, unlockedAbilities, xpToNext, RESOURCES } from '../character';
import { ABILITIES, CLASSES, MAX_LEVEL } from '../data/classes';
import { localDay } from '../walk';
import { TRAVEL_EVENTS, type TravelEvent } from '../data/events';
import { ITEMS, shopStock, type ItemKind } from '../data/items';
import { GEAR_BAG_MAX, RARITIES } from '../data/gear';
import { affixRows, affixText, armorerGear, bagFull, rollCascade, gearDef, gearLabel, gearSellPrice, isGearItem } from '../gear';
import { STATS } from '../data/stats';
import { COOLDOWNS_MS, HIRE_ODDS, PLACES } from '../data/places';
import { GUILD_BONUS, QUEST_GIVERS, SHOP_PROFILES } from '../data/subtypes';
import { ENEMIES } from '../data/enemies';
import { ZONE_RULES } from '../data/zones';
import { SPAWN } from '../spawns';
import { zoneTheme } from '../zones';
import { canDrinkTapWater, rest, restAmounts, restCost, restTiers, TAP_WATER } from '../rest';
import { resetTips } from '../tutorial';
import { atBase, BASE, BASE_REST, canPlaceBase, deposit, moveCost, movedThisWeek, nextWeeklyReset, placeBase, storageFull, storeCompanion, swapCompanion, takeCompanion, withdraw } from '../base';
import { canReportDelivery, generateQuestOffers, questBonusText, questStatus, reportDeliveryUnreachable, turnInQuests } from '../quests';
import { knownOffStreet } from '../roads';
import { clearCurrent } from '../saves';
import { renderRecoveryBlock } from './recovery';
import {
  addLog, COMPANION_DEPOT, isHumiliated, MAX_ACTIVE_QUESTS, maxCompanions, onCooldown, partyDiscount, party, setCooldown,
} from '../state';
import type { AttrId, Attributes, Character, GameState, Gear, Poi, Quest, Spawn, TavernOffer, Zone } from '../types';
import { chance, distance, formatDistance, formatDuration, pick, uid } from '../util';
import { statRows } from './classCard';
import { openTalents } from './talents';
import { oppositeClass, TALENTS } from '../data/talents';
import { activeTrack, setTrack, STORY_TRACK } from '../tracking';
import { bar, closeSheet, h, openSheet, pushSheet, setSheetReopen, toast } from './dom';
import { MAP_STYLES } from './map';
import { ICON_STYLES, setIconPrefs } from './pixelIcons';
import { UNIQUES } from '../data/uniques';
import { canReportPlace, currentStep, reportPlaceUnreachable, stepText } from '../campaign';
import { openStory, storyHudText, storyUnreachableButton } from './story';
import { GUIDE, guideObjective, guideOnBaseSetUp, guidePlaceHint, guideTavernExtras } from '../guide';
import { guideUnreachableButton } from './guide';
import { APK_URL, applyUpdateNow, checkForUpdate, update, updateLabel } from '../update';

// ---------- shared bits ----------

function section(title: string, ...children: (Node | null | false)[]): HTMLElement {
  return h('section', { class: 'panel-section' }, h('h3', null, title), ...children);
}

/** Icon and class label: unique companions show their own. */
export function charIcon(c: Character): string {
  return (c.unique && UNIQUES[c.unique]?.icon) || CLASSES[c.classId].icon;
}
export function charClassName(c: Character): string {
  return (c.unique && UNIQUES[c.unique]?.title) || CLASSES[c.classId].name;
}

/** First name for tight spots ("The Committee Chair" → "Committee"). */
export function shortName(c: Character): string {
  return c.name.replace(/^The /, '').split(' ')[0];
}

function memberLine(c: Character): HTMLElement {
  const m = maxStats(c);
  return h(
    'div',
    { class: 'member' },
    h('div', { class: 'member-name' }, `${charIcon(c)} ${c.name}`, h('span', { class: 'lvl' }, ` Lv ${c.level} ${charClassName(c)}`), c.unique ? h('span', { class: 'unique-tag' }, ' unique') : null),
    h(
      'div',
      { class: 'member-bars' },
      bar(c.cur.dignity, m.dignity, 'dignity thin', `🎩 ${Math.floor(c.cur.dignity)}/${m.dignity}`),
      bar(c.cur.caffeine, m.caffeine, 'caffeine thin', `☕ ${Math.floor(c.cur.caffeine)}/${m.caffeine}`),
      bar(c.cur.patience, m.patience, 'patience thin', `🧘 ${Math.floor(c.cur.patience)}/${m.patience}`),
    ),
  );
}

function addItem(s: GameState, id: string, n = 1): void {
  s.inventory[id] = (s.inventory[id] ?? 0) + n;
  if (s.inventory[id] <= 0) delete s.inventory[id];
}

// ---------- places ----------

const travelEventFor = new Map<string, TravelEvent>();

export function openPlace(app: App, poi: Poi): void {
  const s = app.s;
  const def = PLACES[poi.type];
  const dist = app.pos ? distance(app.pos, poi) : Infinity;
  const inRange = app.inRange.has(poi.id);
  const body = h('div', { class: 'place' }, h('p', { class: 'muted' }, `${def.name}${poi.kind ? ` (${poi.kind})` : ''} · ${def.desc}`));
  const placeBack = () => { if (app.allPois().some((x) => x.id === poi.id)) openPlace(app, poi); };
  const reopen = () => {
    app.changed();
    if (!app.guideFromPlace(placeBack)) openPlace(app, poi);
  };

  if (!inRange) {
    body.append(h('p', null, `You are ${formatDistance(dist)} away. Get within ${def.radius} m to use it.`));
    if (s.settings.debug) {
      body.append(h('button', { class: 'btn', onclick: () => { app.moveTo(poi.lat, poi.lon, { teleport: true }); if (!arrivalCard(app)) openPlace(app, poi); } }, '🐞 Teleport here'));
    }
    // "Not reachable" only on the point itself (user, 22/12): tutorial place, story place, delivery place.
    body.append(
      guideUnreachableButton(app, poi.id, () => closeSheet()) ?? '',
      (s.campaign.place?.poiId === poi.id ? storyUnreachableButton(app, () => closeSheet()) : null) ?? '',
      ...deliveryUnreachableButtons(app, poi),
    );
    openSheet(`${def.icon} ${poi.name}`, body);
    setSheetReopen(placeBack);
    return;
  }
  if (isHumiliated(s)) {
    if (poi.type === 'tavern') body.append(restSection(app, poi.kind, poi.id, () => { app.changed(); openPlace(app, poi); }));
    else body.append(h('p', null, 'You are far too humiliated to show your face in here. Rest at a tavern, or wait.'));
    openSheet(`${def.icon} ${poi.name}`, body);
    setSheetReopen(placeBack);
    return;
  }

  // The tutorial's place says itself what to do here, even if its popup was closed in a hurry (user, 20/12).
  const hint = guidePlaceHint(s, poi.id);
  if (hint) body.append(h('div', { class: 'quest-card story-card active-track' }, h('b', null, '🎓 Tutorial: what to do here'), h('p', null, hint)));
  switch (poi.type) {
    case 'tavern':
      body.append(restSection(app, poi.kind, poi.id, reopen), handInSection(app, reopen, poi), questBoard(app, poi, reopen), recruitSection(app, poi, reopen), shopSection(app, poi, reopen));
      break;
    case 'alchemist':
    case 'emporium':
    case 'armorer':
      body.append(shopSection(app, poi, reopen), sellSection(app, reopen));
      break;
    case 'guild': {
      const bonus = poi.kind ? GUILD_BONUS[poi.kind] : undefined;
      if (bonus) body.append(h('p', { class: 'muted' }, `${poi.kind}: ${bonus.label}.`));
      body.append(handInSection(app, reopen, poi));
      if (poi.kind && QUEST_GIVERS[poi.kind]) body.append(questBoard(app, poi, reopen));
      body.append(h('p', { class: 'muted' }, 'A sign reads: "Deposits: coming soon™".'));
      break;
    }
      break;
    case 'travel':
      body.append(travelSection(app, poi, reopen));
      break;
  }
  openSheet(`${def.icon} ${poi.name}`, body);
    setSheetReopen(placeBack);
}

/** "🚧 Not reachable" for delivery quests whose next place is this one: picks another, once a day per quest (user, 21-22/12). */
function deliveryUnreachableButtons(app: App, poi: Poi): HTMLElement[] {
  const s = app.s;
  const day = localDay(Date.now());
  return s.quests
    .filter((q) => q.kind === 'delivery' && !q.done && (q.pickedUp ? q.dropPoi : q.pickupPoi)?.id === poi.id)
    .map((q) => canReportDelivery(q, day)
      ? h('button', { class: 'btn', onclick: () => {
          const p = reportDeliveryUnreachable(q, app.pois, day, (x) => !knownOffStreet(x));
          toast(p ? `New place: ${p.name}.` : 'No other place nearby to switch to.', 3500);
          if (p) { app.changed(); app.renderPois(); }
          closeSheet();
        } }, `🚧 Not reachable (${q.title})`)
      : h('p', { class: 'muted' }, 'Not reachable? You can move this place once a day: try again tomorrow.'));
}

// ---------- map spawns ----------

/** Info sheet for an enemy group that is out of reach (in reach, tapping starts the fight directly). */
export function openSpawn(app: App, sp: Spawn): void {
  const s = app.s;
  const dist = app.pos ? distance(app.pos, sp) : Infinity;
  const lead = ENEMIES[sp.enemies[0].id];
  const body = h(
    'div',
    { class: 'place' },
    h('p', { class: 'muted' }, lead.line),
    h('ul', null, sp.enemies.map((e) => h('li', null, `${ENEMIES[e.id].icon} ${ENEMIES[e.id].name} Lv${foeLevel(s, e.level)}`))),
    sp.tutorial ? h('p', { class: 'muted' }, 'It will wait for you.') : h('p', { class: 'muted' }, `Leaves in ${formatDuration(sp.expires - Date.now())}.`),
  );
  if (isHumiliated(s)) body.append(h('p', null, 'You are in no state to pick a fight. Recover your Dignity first.'));
  else if (dist > SPAWN.tapRange) body.append(h('p', null, `You are ${formatDistance(dist)} away. Get within ${SPAWN.tapRange} m and tap it to fight.`));
  else body.append(h('button', { class: 'btn primary', onclick: () => app.startEncounter(sp.enemies, { spawnId: sp.id }) }, '⚔️ Fight'));
  if (s.settings.debug && dist > SPAWN.tapRange) {
    body.append(h('button', { class: 'btn', onclick: () => { app.moveTo(sp.lat, sp.lon, { teleport: true }); openSpawn(app, sp); } }, '🐞 Teleport next to it'));
  }
  if (sp.tutorial && dist > SPAWN.tapRange) body.append(guideUnreachableButton(app, sp.id, () => closeSheet()) ?? '');
  openSheet(`${lead.icon} ${sp.enemies.length > 1 ? `${lead.name} & co.` : lead.name}`, body);
}

// ---------- daily hostile zones ----------

/** Debug teleport: arriving opened a card that must be read (story, quest reward, tutorial): don't cover it. */
function arrivalCard(app: App): boolean {
  return !!app.s.campaign.unread || !!app.s.rewardCards?.length || !!app.s.tutorial.unread;
}

export function openZone(app: App, z: Zone): void {
  const s = app.s;
  const theme = zoneTheme(z);
  const dist = app.pos ? distance(app.pos, z) : Infinity;
  const step = z.story ? currentStep(s) : undefined;
  const waves = z.tutorial ? GUIDE.zoneWaves : step?.waves ?? ZONE_RULES.waves;
  const body = z.story
    ? h(
        'div',
        { class: 'place' },
        h('p', { class: 'muted' }, `📣 Story zone${z.place ? ` at ${z.place}` : ''} · ${step?.title ?? ''}`),
        h('p', null, stepText(s)),
        h('p', { class: 'muted' }, `${waves} fights in a row with no rest, the last one is the act boss. Leaving or losing resets the run; you can try again later, the step is not lost.`),
      )
    : h(
        'div',
        { class: 'place' },
        h('p', { class: 'muted' }, `Hostile Zone${z.place ? ` at ${z.place}` : ''} · today only`),
        h('p', null, theme.intro),
        h('p', { class: 'muted' }, z.tutorial
          ? `Practice zone: ${waves} fights in a row with no rest, the last one is the boss. Leaving or losing resets it; you can try again after a minute.`
          : `${waves} fights in a row with no rest, the last one is the boss. Leave between fights and keep what you won, but the zone resets. Clear it for a chest.`),
      );
  const reopen = () => openZone(app, z);
  const cd = onCooldown(s, `zone:${z.id}`);
  if (z.cleared) {
    body.append(h('p', null, '✅ Cleared today. A new batch of trouble appears tomorrow, somewhere else.'));
  } else if (z.lost) {
    body.append(h('p', null, 'You walked out mid-run. The zone won\'t let you back in today.'));
  } else if (cd) {
    body.append(h('p', null, `The locals regroup. Try again in ${formatDuration(cd)}.`));
  } else if (!app.zoneInRange(z)) {
    body.append(h('p', null, `You are ${formatDistance(dist)} away. Get within ${ZONE_RULES.enterRange} m to go in.`));
    if (s.settings.debug) body.append(h('button', { class: 'btn', onclick: () => { app.moveTo(z.lat, z.lon, { teleport: true }); if (!arrivalCard(app)) reopen(); } }, '🐞 Teleport here'));
  } else if (isHumiliated(s)) {
    body.append(h('p', null, 'You are far too humiliated to go in there. Come back later.'));
  } else {
    body.append(
      h('div', null, h('b', null, 'Your party'), party(s).map((c) => memberLine(c))),
      h('button', { class: 'btn primary', onclick: () => app.startZoneWave(z) }, `⚔️ Go in (${waves} waves)`),
    );
  }
  if (z.story && !z.cleared && canReportPlace(s)) {
    // The meeting place can't be reached: the story picks another one, once a day (user, 21/12).
    body.append(h('button', { class: 'btn', onclick: () => {
      if (reportPlaceUnreachable(s, { pos: app.pos, pois: app.pois })) {
        toast(`📣 New place: ${s.campaign.place!.name}.`, 4000);
        app.storyPlaceMoved();
        const nz = s.campaign.zone;
        if (nz) { openZone(app, nz); return; }
      }
      closeSheet();
    } }, '🚧 Not reachable'));
  }
  if (z.tutorial && !z.cleared && !app.zoneInRange(z)) body.append(guideUnreachableButton(app, z.id, () => closeSheet()) ?? '');
  openSheet(`${z.story ? '📣' : '☠️'} ${z.name}`, body);
}

function restSection(app: App, kind: string | undefined, poiId: string | undefined, reopen: () => void): HTMLElement {
  const s = app.s;
  const icons = { dignity: '🎩', caffeine: '☕', patience: '🧘' } as const;
  const done = (name: string) => {
    toast(`${name}. Party rested.`);
    reopen();
  };
  const buttons: HTMLElement[] = restTiers(kind, poiId).map((t) => {
    const cost = restCost(s, t);
    const amt = restAmounts(t);
    const summary = RESOURCES.map((r) => `${icons[r]}+${Math.round(amt[r] * 100)}%`).join(' ');
    return h(
      'button',
      { class: 'btn list', disabled: s.coins < cost, onclick: () => rest(s, kind, t.id, poiId) && done(t.name) },
      h('b', null, `${t.name} · 🪙 ${cost}`),
      h('small', null, summary),
    );
  });
  if (canDrinkTapWater(s, kind, poiId)) {
    buttons.push(
      h('button', { class: 'btn list', onclick: () => rest(s, kind, TAP_WATER.id, poiId) && done(TAP_WATER.name) },
        h('b', null, `${TAP_WATER.name} · free`), h('small', null, `🎩+${TAP_WATER.dignity * 100}% (for when you're broke)`)),
    );
  }
  const note = isHumiliated(s) ? h('p', { class: 'muted' }, 'Any rest here ends your Humiliation right away.') : null;
  return section('Rest', note, h('div', { class: 'list-wrap' }, buttons));
}

function tavernOffer(app: App, poi: Poi): TavernOffer {
  const s = app.s;
  const now = Date.now();
  let offer = s.tavernOffers[poi.id];
  if (!offer || offer.expires < now) {
    const isTavern = poi.type === 'tavern';
    const n = isTavern ? rollCascade(HIRE_ODDS.map((o) => ({ value: o.n, p: o.p }))) : 0;
    offer = {
      expires: now + COOLDOWNS_MS.tavernOffers,
      companions: Array.from({ length: n }, () => randomCompanion(s.player.level)),
      quests: generateQuestOffers(poi, app.pois, s.player.level, isTavern ? 2 : 1),
    };
    s.tavernOffers[poi.id] = offer;
    // forget expired offers
    for (const [k, o] of Object.entries(s.tavernOffers)) if (o.expires < now) delete s.tavernOffers[k];
  }
  // Tutorial at this Tavern: a free companion, then the practice quest.
  const extra = guideTavernExtras(s, poi.id);
  if (extra.freeCompanion && !offer.freeId) {
    // Of the class opposite the player's: it covers what the player lacks (user, 19/12).
    const c = randomCompanion(s.player.level, oppositeClass(s.player.classId));
    offer.companions = [c]; // the tutorial Tavern offers only this one (user, 19/12)
    offer.freeId = c.id;
    offer.quests = []; // its job comes next
  }
  // ...and only the practice job on its board.
  if (extra.quest && !offer.quests.some((q) => q.tutorial)) offer.quests = [extra.quest];
  return offer;
}

function handInSection(app: App, reopen: () => void, at?: Poi): HTMLElement {
  const s = app.s;
  const ready = s.quests.filter((q) => q.done);
  if (!ready.length) return section('Hand in quests', h('p', { class: 'muted' }, 'Nothing to hand in.'));
  return section(
    'Hand in quests',
    h(
      'button',
      {
        class: 'btn primary',
        onclick: () => {
          const msgs = turnInQuests(s, at);
          for (const m of msgs) addLog(s, m);
          app.flush(true);
          // The reward popup goes through App.nextCard; closing it brings the place back.
          app.nextCard(reopen);
        },
      },
      `📜 Hand in ${ready.length} completed quest${ready.length > 1 ? 's' : ''}`,
    ),
  );
}

function questBoard(app: App, poi: Poi, reopen: () => void): HTMLElement {
  const s = app.s;
  const offer = tavernOffer(app, poi);
  const full = s.quests.length >= MAX_ACTIVE_QUESTS;
  const list = offer.quests.length
    ? offer.quests.map((q) =>
        h(
          'div',
          { class: 'quest-card' },
          h('b', null, q.title),
          h('p', null, q.text),
          h('div', { class: 'muted' }, `Reward: 🪙 ${q.rewardCoins} · ⭐ ${q.rewardXp} XP`),
          questBonusLine(q),
          h(
            'button',
            {
              class: 'btn',
              disabled: full,
              onclick: () => {
                s.quests.push(q);
                s.tracked = q.id; // a new quest becomes the active one (the tutorial still wins while it runs)
                offer.quests = offer.quests.filter((x) => x !== q);
                addLog(s, `Quest accepted: ${q.title}.`);
                reopen();
              },
            },
            full ? `Max ${MAX_ACTIVE_QUESTS} active quests` : 'Accept',
          ),
        ),
      )
    : [h('p', { class: 'muted' }, offer.freeId && s.companions.length === 0 ? 'A job will turn up once you have someone at your side.' : 'No more jobs today. Come back later.')];
  const intro = poi.kind ? QUEST_GIVERS[poi.kind]?.intro : undefined;
  return section('Quest board', ...(intro ? [h('p', { class: 'muted' }, intro)] : []), ...list);
}

const TEMPERAMENT_TEXT: Record<ReturnType<typeof temperament>, string> = {
  attack: 'Looks ready to fight over a parking spot.',
  resistance: 'Looks like someone who can take a hit.',
  healing: 'Seems to carry half a pharmacy around.',
  support: 'Looks like a team player.',
  disruption: 'Looks like someone who enjoys wasting your time.',
};

function openRecruitSheet(app: App, poi: Poi, c: Character, offer: TavernOffer, back: () => void, reopen: () => void): void {
  const s = app.s;
  const full = s.companions.length >= maxCompanions(s);
  const cost = offer.freeId === c.id ? 0 : recruitCost(c, s.player, partyDiscount(s, 'tavern'));
  const activeIds = unlockedAbilities(c);
  const passiveIds = c.talents.filter((id) => TALENTS[id]?.kind === 'passive');
  const talentsList = h(
    'ul',
    { class: 'abilities' },
    ...activeIds.map((id) => h('li', null, h('b', null, ABILITIES[id].name), ` · ${ABILITIES[id].desc}`)),
    ...passiveIds.map((id) => h('li', { class: 'locked' }, h('b', null, TALENTS[id].name), ` · ${TALENTS[id].desc}`)),
  );
  const body = h(
    'div',
    { class: 'party-card recruit-detail' },
    memberLine(c),
    h('div', { class: 'muted' }, CLASSES[c.classId].style),
    h('div', { class: 'muted small' }, TEMPERAMENT_TEXT[temperament(c)]),
    h('div', { class: 'stats-box' },
      h('div', { class: 'muted' }, 'Stats'),
      statRows(c.attrs, { start: CLASSES[c.classId].attrs }),
    ),
    h('div', { class: 'class-effect' }, CLASSES[c.classId].effect),
    talentsList,
    h(
      'button',
      {
        class: 'btn primary',
        disabled: full || s.coins < cost,
        onclick: () => {
          const curOffer = s.tavernOffers[poi.id];
          if (!curOffer || !curOffer.companions.some((x) => x.id === c.id)) return;
          if (s.companions.length >= maxCompanions(s)) return;
          const curCost = curOffer.freeId === c.id ? 0 : recruitCost(c, s.player, partyDiscount(s, 'tavern'));
          if (s.coins < curCost) return;
          s.coins -= curCost;
          s.companions.push(c);
          curOffer.companions = curOffer.companions.filter((x) => x.id !== c.id);
          addLog(s, `${c.name} joined the party.`);
          toast(`${c.name} joined the party!`);
          close();
          reopen();
        },
      },
      full ? 'Party full' : cost === 0 ? 'Recruit (free this once)' : `Recruit for 🪙 ${cost}`,
    ),
  );
  const close = pushSheet(`${charIcon(c)} ${c.name}`, body, back);
}

function recruitSection(app: App, poi: Poi, reopen: () => void): HTMLElement {
  const offer = tavernOffer(app, poi);
  const back = () => openPlace(app, poi);
  const list = offer.companions.length
    ? offer.companions.map((c) => {
        return h(
          'div',
          {
            class: 'recruit',
            role: 'button',
            tabindex: 0,
            onclick: () => openRecruitSheet(app, poi, c, offer, back, reopen),
          },
          memberLine(c),
          h('div', { class: 'muted' }, CLASSES[c.classId].style),
          h('div', { class: 'muted small' }, TEMPERAMENT_TEXT[temperament(c)]),
        );
      })
    : [h('p', { class: 'muted' }, 'Nobody else is looking for work.')];
  return section('Companions for hire', ...list);
}

/** Ms until the next local midnight (gear bought at an Armorer is sold out until then). */
function untilMidnight(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime() - now;
}

function shopSection(app: App, poi: Poi, reopen: () => void): HTMLElement {
  const s = app.s;
  const prof = poi.kind ? SHOP_PROFILES[poi.kind] : undefined;
  const pm = priceMult(s.player) * (1 - partyDiscount(s, 'shop'));
  const day = localDay(Date.now());
  const seed = poi.id + day;
  const items = shopStock(poi.type, poi.kind, seed).map((x) => {
    const gear = isGearItem(x.item.id) ? armorerGear(seed, x.item.id, s.player.level) : undefined;
    const mult = gear ? RARITIES[gear.rarity].price : 1;
    return { ...x, gear, list: cost(x.item.price * mult), price: Math.max(1, Math.round(x.price * mult * pm)) };
  });
  if (!items.length) return section('Shop', h('p', { class: 'muted' }, 'Nothing for sale.'));
  return section(
    'Buy',
    ...(prof ? [h('p', { class: 'muted' }, prof.blurb)] : []),
    items.some((x) => x.gear) ? h('p', { class: 'muted' }, `🎒 Equipment in bag: ${s.gear.length}/${GEAR_BAG_MAX}`) : null,
    h(
      'div',
      { class: 'shop' },
      items.map(({ item: it, price, list, gear }) => {
        const boughtKey = gear ? `bought:${poi.id}:${day}:${it.id}` : '';
        const soldOut = !!gear && onCooldown(s, boughtKey) > 0;
        const full = !!gear && bagFull(s);
        return h(
          'div',
          { class: 'shop-row' + (soldOut ? ' sold-out' : '') },
          gear
            ? gearBlock(gear)
            : h('div', null, h('b', null, `${it.icon} ${it.name}`), h('div', { class: 'muted' }, it.desc, s.inventory[it.id] ? ` · owned ${s.inventory[it.id]}` : null)),
          h(
            'button',
            {
              class: 'btn small',
              disabled: s.coins < price || soldOut || full,
              onclick: () => {
                s.coins -= price;
                if (gear) {
                  s.gear.push({ ...gear, affixes: [...gear.affixes], uid: uid('g') });
                  setCooldown(s, boughtKey, untilMidnight());
                  toast(`Bought ${gearLabel(gear)}.`);
                } else {
                  addItem(s, it.id);
                  toast(`Bought ${it.name}.`);
                }
                reopen();
              },
            },
            soldOut ? 'Sold' : full ? 'Bag full' : price < list ? `🪙 ${price} ⬇` : `🪙 ${price}`,
          ),
        );
      }),
    ),
  );
}

function sellSection(app: App, reopen: () => void): HTMLElement {
  const s = app.s;
  const owned = Object.entries(s.inventory).filter(([id, n]) => n > 0 && ITEMS[id]);
  if (!owned.length && !s.gear.length) return section('Sell', h('p', { class: 'muted' }, 'Nothing to sell.'));
  const greys = s.gear.filter((g) => g.rarity === 'knockoff');
  const greyValue = greys.reduce((a, g) => a + gearSellPrice(g), 0);
  return section(
    'Sell',
    greys.length
      ? h('button', {
          class: 'btn small',
          onclick: () => {
            s.gear = s.gear.filter((g) => g.rarity !== 'knockoff');
            s.coins += greyValue;
            toast(`Sold ${greys.length} Knock-off${greys.length > 1 ? 's' : ''} for ${greyValue} coins.`);
            reopen();
          },
        }, `Sell all Knock-offs (${greys.length}) +🪙 ${greyValue}`)
      : null,
    h(
      'div',
      { class: 'shop' },
      owned.map(([id, n]) => {
        const it = ITEMS[id];
        const price = income(it.price / 2);
        return h(
          'div',
          { class: 'shop-row' },
          h('div', null, h('b', null, `${it.icon} ${it.name} ×${n}`)),
          h('button', { class: 'btn small', onclick: () => { addItem(s, id, -1); s.coins += price; reopen(); } }, `+🪙 ${price}`),
        );
      }),
      s.gear.map((g) => {
        const price = gearSellPrice(g);
        return h(
          'div',
          { class: 'shop-row' },
          gearBlock(g),
          h('button', {
            class: 'btn small',
            onclick: () => {
              if (g.rarity !== 'knockoff' && g.rarity !== 'standard' && !confirmTwice(`sell-${g.uid}`)) return toast('Tap again to sell.');
              s.gear = s.gear.filter((x) => x !== g);
              s.coins += price;
              reopen();
            },
          }, `+🪙 ${price}`),
        );
      }),
    ),
  );
}

function travelSection(app: App, poi: Poi, reopen: () => void): HTMLElement {
  const s = app.s;
  const key = `travel:${poi.id}`;
  const cd = onCooldown(s, key);
  if (cd) return h('p', null, `Nothing happening here. Come back in ${formatDuration(cd)}.`);
  let ev = travelEventFor.get(poi.id);
  if (!ev) {
    ev = pick(TRAVEL_EVENTS);
    travelEventFor.set(poi.id, ev);
  }
  const event = ev;
  return section(
    event.title,
    h('p', null, event.text),
    ...event.choices.map((c) =>
      h(
        'button',
        {
          class: 'btn list',
          onclick: () => {
            const good = c.chance === undefined || chance(c.chance);
            const res = good ? { outcome: c.outcome, effects: c.effects } : c.fail!;
            const summary = applyEvent(s, res.effects);
            setCooldown(s, key, COOLDOWNS_MS.travel);
            travelEventFor.delete(poi.id);
            addLog(s, `${event.title}: ${res.outcome}`);
            app.changed();
            openSheet(
              `${PLACES.travel.icon} ${event.title}`,
              h('div', null, h('p', null, res.outcome), h('p', { class: 'muted' }, summary || 'Nothing changes.'), h('button', { class: 'btn', onclick: () => closeSheet() }, 'OK')),
            );
          },
        },
        c.label,
      ),
    ),
  );
  void reopen;
}

// ---------- bottom bar sheets ----------

export function openParty(app: App): void {
  const s = app.s;
  const wrap = h('div', { class: 'party-list' });
  const render = () => {
    const home = atBase(s, app.pos);
    const row = (c: Character) =>
      h('button', { class: 'party-card party-row', onclick: () => openCharacter(app, c, render) },
        memberLine(c),
        pointsHint(c),
      );
    wrap.replaceChildren(h('div', null,
      ...party(s).map(row),
      h('p', { class: 'muted small' }, 'Tap a character for stats, talents and equipment.'),
      home && s.reserve.length ? h('h3', { class: 'party-sub' }, `At the Base ${s.reserve.length}/${COMPANION_DEPOT}`) : null,
      ...(home ? s.reserve.map(row) : []),
    ));
  };
  render();
  openSheet('👥 Party', wrap);
}

/** "✨ 2 stat points · 🌳 1 talent point" under a party row, when there is something to spend. */
function pointsHint(c: Character): HTMLElement | null {
  const stat = c.statPoints > 0 ? h('span', null, `✨ ${c.statPoints} stat point${c.statPoints > 1 ? 's' : ''}`) : null;
  const tal = !c.unique && c.talentPoints > 0 ? h('span', null, `🌳 ${c.talentPoints} talent point${c.talentPoints > 1 ? 's' : ''}`) : null;
  return stat || tal ? h('div', { class: 'stat-points' }, stat, stat && tal ? ' · ' : null, tal) : null;
}

/** Personal sheet of one character, on top of the party sheet. Closing it goes back there. */
function openCharacter(app: App, c: Character, back: () => void): void {
  const s = app.s;
  const isPlayer = c === s.player;
  const inParty = s.companions.includes(c);
  const wrap = h('div');
  // Rebuilt in place: the sheet keeps its scroll position.
  const render = () => {
    const abil = unlockedAbilities(c).map((id) => h('li', null, h('b', null, ABILITIES[id].name), ` · ${ABILITIES[id].desc}`));
    const passives = c.talents.filter((id) => TALENTS[id]?.kind === 'passive');
    if (passives.length) abil.push(h('li', { class: 'locked' }, `Passives: ${passives.map((id) => TALENTS[id].name).join(', ')}`));
    wrap.replaceChildren(h('div', { class: 'party-card character-sheet' },
      memberLine(c),
      h('div', { class: 'muted' }, `${c.level >= MAX_LEVEL ? 'Max level' : `XP ${c.xp}/${xpToNext(c.level)}`} · ⚔️ Attack ${gearAttack(c)}`),
      h('div', { class: 'class-effect' }, c.unique ? UNIQUES[c.unique].effect : CLASSES[c.classId].effect),
      h('div', { class: 'equip' }, slotButton(app, c, 'weapon', render), slotButton(app, c, 'accessory', render)),
      h('ul', { class: 'abilities' }, abil),
      c.unique ? h('p', { class: 'muted' }, `Unique companion: fixed progression. ${uniqueNext(c)}`) : null,
      c.unique ? null : h('button', { class: `btn small${c.talentPoints > 0 ? ' primary' : ''}`, onclick: () => openTalents(app, c, true, c.classId, render) },
        c.talentPoints > 0 ? `🌳 Talents · ${c.talentPoints} point${c.talentPoints > 1 ? 's' : ''} to spend` : '🌳 Talents'),
      c.statPoints > 0 ? h('div', { class: 'stat-points' }, `${c.statPoints} stat point${c.statPoints > 1 ? 's' : ''} to spend`) : null,
      !isPlayer && !c.unique && (c.statPoints > 0 || c.talentPoints > 0)
        ? h('button', {
            class: 'btn ghost small',
            onclick: () => {
              const spent = autoSpend(c);
              if (spent) addLog(s, `${c.name} spent the points their own way.`);
              if (c.talentPoints === 1) toast(`${c.name} is saving a talent point for later.`);
              app.changed();
              render();
            },
          }, '🤖 Auto-spend (their own way)')
        : null,
      h('div', { class: 'stats-box' },
        h('div', { class: 'muted' }, 'Stats'),
        statRows(c.attrs, {
          start: c.unique ? UNIQUES[c.unique].attrs : CLASSES[c.classId].attrs,
          bonus: gearAttrBonus(c),
          onPlus: c.statPoints > 0 ? (id) => { spendPoint(c, id); app.changed(); render(); } : undefined,
        }),
      ),
      inParty
        ? h('button', {
            class: 'btn ghost small',
            onclick: () => {
              if (!confirmTwice(`dismiss-${c.id}`)) return toast('Tap again to dismiss.');
              if (c.weapon) s.gear.push(c.weapon);
              if (c.accessory) s.gear.push(c.accessory);
              s.companions = s.companions.filter((x) => x !== c);
              addLog(s, `${c.name} left the party.`);
              app.changed();
              close();
            },
          }, 'Dismiss')
        : null,
    ));
  };
  render();
  const close = pushSheet(`${charIcon(c)} ${c.name}`, wrap, back);
}

/** Unique companions: what their fixed path brings next. */
function uniqueNext(c: Character): string {
  const u = UNIQUES[c.unique!];
  const grow = Object.entries(u.growth).map(([k, v]) => `${STATS[k as AttrId].name} +${v}`).join(', ');
  const next = u.abilities.find((a) => a.level > c.level);
  return `Every level: ${grow}.${next ? ` ${ABILITIES[next.id].name} at level ${next.level}.` : ''}`;
}

function slotButton(app: App, c: Character, slot: 'weapon' | 'accessory', back: () => void): HTMLElement {
  const g = c[slot];
  const it = g ? gearDef(g) : undefined;
  const label = it ? `${it.icon} ${it.name}` : slot === 'weapon' ? '👊 Bare fists' : '— none —';
  return h(
    'button',
    { class: 'btn small slot', onclick: () => openEquip(app, c, slot, back) },
    h('small', null, slot === 'weapon' ? 'Weapon' : 'Accessory'),
    ` ${label}`,
    g ? h('small', null, ' ', rarityTag(g)) : null,
    g && it?.attrBonus ? h('small', null, ' ', bonusBadge(pieceBonus(g))) : null,
  );
}

/** Rare extra reward on a quest card: gear shown in full (rarity, suffixes), companions by name and class. */
function questBonusLine(q: Quest): HTMLElement | null {
  const b = q.bonus;
  if (!b) return null;
  if (b.kind === 'gear') return h('div', { class: 'quest-bonus' }, h('small', null, '🎁 Bonus reward'), gearBlock(b.gear));
  return h('div', { class: 'quest-bonus' }, h('small', null, '🎁 Bonus reward'), h('div', null, questBonusText(b)),
    h('div', { class: 'muted' }, 'If your party is full, they leave a finder\'s fee instead.'));
}

/** Coloured rarity tag (rarity is never part of the item name). */
export function rarityTag(g: Gear): HTMLElement {
  const r = RARITIES[g.rarity];
  return h('span', { class: `rar-tag rar-${g.rarity}`, style: `color:${r.color};border-color:${r.color}` }, r.name);
}

/** Accessory stat bonus of one piece (Knock-off: +1). */
function pieceBonus(g: Gear): Partial<Attributes> {
  return accessoryBonus({ weapon: null, accessory: g } as Character);
}

/** Base stats of one piece, adjusted for Knock-offs. */
function gearInfo(g: Gear): (HTMLElement | string)[] {
  const it = gearDef(g);
  const ko = g.rarity === 'knockoff';
  const out: (HTMLElement | string)[] = [];
  if (it.attrBonus) out.push(bonusBadge(pieceBonus(g)), ' ');
  if (it.kind === 'weapon' && it.power) {
    const power = ko ? Math.max(1, Math.round(it.power * 0.75)) : it.power;
    const grades = Object.entries(it.scaling ?? {}).map(([k, gr]) => `${STATS[k as AttrId].name} ${gr}`).join(', ');
    out.push(`Power ${power}${grades ? ` · ${grades}` : ''}${ko ? ' (×0.75)' : ''}. `);
  }
  out.push(it.scaling || it.attrBonus ? it.desc : it.desc.replace(/^(Weapon|Accessory), /, ''));
  if (ko && it.effect) out.push(' (half as strong)');
  return out;
}

/** Name, rarity tag, base stats and suffix lines of a piece. */
function gearBlock(g: Gear, extra?: string | null): HTMLElement {
  const it = gearDef(g);
  const rows = affixRows(g);
  return h(
    'div',
    { class: 'gear-block' },
    h('div', null, h('b', null, `${it.icon} ${it.name}`), ' ', rarityTag(g)),
    h('div', { class: 'muted' }, ...gearInfo(g), extra ?? null),
    rows.length ? h('ul', { class: 'affixes' }, rows.map((r) => h('li', { style: `color:${RARITIES[g.rarity].color}` }, affixText(r)))) : null,
    rows.length ? h('div', { class: 'muted ilvl' }, `Item level ${g.ilvl}`) : null,
  );
}

function bonusBadge(bonus: Partial<Attributes>): HTMLElement {
  const parts = Object.entries(bonus).map(([k, v]) => `${STATS[k as AttrId].icon} ${STATS[k as AttrId].name} +${v}`);
  return h('span', { class: 'gear-bonus' }, parts.join(', '));
}
function attackWith(c: Character, slot: 'weapon' | 'accessory', g: Gear): number {
  return gearAttack({ ...c, [slot]: g });
}

/** "→ attack N (now M)": always for weapons, for accessories only when it changes. */
function attackLine(c: Character, slot: 'weapon' | 'accessory', g: Gear): string | null {
  const now = gearAttack(c);
  const next = attackWith(c, slot, g);
  if (slot === 'accessory' && next === now) return null;
  return ` → attack ${next} (now ${now})`;
}

/** Gear list on top of the character sheet; picking a piece (or closing) goes back to it. */
function openEquip(app: App, c: Character, slot: 'weapon' | 'accessory', back: () => void): void {
  const s = app.s;
  const kind: ItemKind = slot;
  const owned = s.gear.filter((g) => gearDef(g)?.kind === kind);
  const done = () => {
    clampToMax(c);
    app.changed();
    close();
  };
  const cur = c[slot];
  const body = h(
    'div',
    null,
    cur ? h('div', { class: 'equipped' }, h('small', { class: 'muted' }, 'Equipped'), gearBlock(cur)) : null,
    cur
      ? h('button', {
          class: 'btn list',
          onclick: () => {
            if (bagFull(s)) return toast(`Bag full (${GEAR_BAG_MAX}). Sell something first.`);
            s.gear.push(cur);
            c[slot] = null;
            done();
          },
        }, 'Unequip')
      : null,
    owned.length
      ? owned.map((g) =>
          h(
            'button',
            {
              class: 'btn list',
              onclick: () => {
                s.gear = s.gear.filter((x) => x !== g);
                if (c[slot]) s.gear.push(c[slot]!);
                c[slot] = g;
                done();
              },
            },
            gearBlock(g, attackLine(c, slot, g)),
          ),
        )
      : h('p', { class: 'muted' }, `No ${slot}s in your bag. Try an Armorer.`),
  );
  const close = pushSheet(`${c.name.split(' ')[0]}: ${slot}`, body, back);
}

export function openBag(app: App): void {
  const s = app.s;
  const owned = Object.entries(s.inventory).filter(([id, n]) => n > 0 && ITEMS[id]);
  const body = h(
    'div',
    null,
    h('p', { class: 'muted' }, `🪙 ${s.coins} coins`),
    owned.length
      ? owned.map(([id, n]) => {
          const it = ITEMS[id];
          const usable = it.kind === 'consumable' && !it.cureAll;
          return h(
            'div',
            { class: 'shop-row' },
            h('div', null, h('b', null, `${it.icon} ${it.name} ×${n}`), h('div', { class: 'muted' }, it.desc, it.cureAll ? ' (combat only)' : null)),
            usable
              ? h('div', { class: 'use-targets' }, party(s).map((c) =>
                  h('button', {
                    class: 'btn small',
                    onclick: () => {
                      applyItem(c, id);
                      addItem(s, id, -1);
                      toast(`${c.name.split(' ')[0]} used ${it.name}.`);
                      app.changed();
                      openBag(app);
                    },
                  }, c.name.split(' ')[0]),
                ))
              : null,
          );
        })
      : h('p', { class: 'muted' }, 'No consumables.'),
    h('h3', null, `Equipment ${s.gear.length}/${GEAR_BAG_MAX}`),
    s.gear.length
      ? h('p', { class: 'muted' }, `Equip from the Party screen. Sell at any shop.${s.base ? ' Store spares at your Base 🛋️.' : ''}`)
      : h('p', { class: 'muted' }, 'No spare equipment.'),
    s.gear.map((g) => h('div', { class: 'shop-row' }, gearBlock(g))),
  );
  openSheet('🎒 Bag', body);
}

export function openQuests(app: App): void {
  const s = app.s;
  const story = storyHudText(app);
  const active = activeTrack(s);
  const tutorial = active === 'tutorial';
  /** "Active" badge, or a button that makes this mission the one the map arrow points to. */
  const trackBtn = (id: string) => active === id
    ? h('span', { class: 'track-badge' }, '🎯 Active')
    : h('button', {
        class: 'btn small',
        disabled: tutorial,
        onclick: () => { setTrack(s, id); app.changed(); openQuests(app); },
      }, tutorial ? '🎯 After the tutorial' : '🎯 Set active');
  const body = h(
    'div',
    null,
    tutorial
      ? h('div', { class: 'quest-card story-card active-track' },
          h('b', null, '🎓 Tutorial'),
          h('p', null, guideObjective(s, app.pois)),
          h('span', { class: 'track-badge' }, '🎯 Active until the tutorial ends'))
      : null,
    h('div', { class: 'quest-card story-card' + (active === STORY_TRACK ? ' active-track' : '') },
      h('b', null, '📣 Story: Out of Order'),
      h('p', { class: 'muted' }, story ?? (currentStep(s) ? `Next: ${currentStep(s)!.title}` : 'To be continued.')),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn small', onclick: () => openStory(app) }, 'Open story'),
        s.campaign.started ? trackBtn(STORY_TRACK) : null),
    ),
    s.quests.length
      ? s.quests.map((q) =>
          h(
            'div',
            { class: 'quest-card' + (q.done ? ' done' : '') + (active === q.id ? ' active-track' : '') },
            h('b', null, q.title),
            h('p', null, q.text),
            h('div', { class: 'quest-status' }, questStatus(q)),
            h('div', { class: 'muted' }, `Reward: 🪙 ${q.rewardCoins} · ⭐ ${q.rewardXp} XP`),
          questBonusLine(q),
            h('div', { class: 'btn-row' }, q.tutorial ? null : trackBtn(q.id), h('button', {
              class: 'btn ghost small',
              onclick: () => {
                if (!confirmTwice(`abandon-${q.id}`)) return toast('Tap again to abandon.');
                s.quests = s.quests.filter((x) => x !== q);
                app.changed();
                openQuests(app);
              },
            }, 'Abandon')),
          ),
        )
      : h('p', { class: 'muted' }, 'No active quests. Visit a Tavern 🍺 to find work.'),
  );
  openSheet('📜 Quests', body);
}

export function openMenu(app: App): void {
  const s = app.s;
  const debugToggle = h('label', { class: 'toggle' }, h('input', {
    type: 'checkbox',
    checked: s.settings.debug,
    onchange: (e: Event) => {
      s.settings.debug = (e.target as HTMLInputElement).checked;
      app.applyMode();
      app.changed();
    },
  }), ' Debug mode (simulated position)');

  const styleRow = h('div', { class: 'btn-row map-styles' },
    MAP_STYLES.map((st) => h('button', {
      class: `btn small${s.settings.mapStyle === st.id ? ' primary' : ''}`,
      onclick: () => {
        s.settings.mapStyle = st.id;
        app.map.setStyle(st.id);
        app.changed();
        openMenu(app);
      },
    }, st.name)),
  );

  const iconRow = h('div', { class: 'btn-row map-styles' },
    ICON_STYLES.map((st) => h('button', {
      class: `btn small${s.settings.iconStyle === st.id ? ' primary' : ''}`,
      onclick: () => {
        s.settings.iconStyle = st.id;
        setIconPrefs(st.id, s.settings.iconBg);
        app.changed();
        openMenu(app);
      },
    }, st.name)),
  );
  const iconBgToggle = h('label', { class: 'toggle' }, h('input', {
    type: 'checkbox',
    checked: s.settings.iconBg,
    disabled: s.settings.iconStyle === 'emoji',
    onchange: (e: Event) => {
      s.settings.iconBg = (e.target as HTMLInputElement).checked;
      setIconPrefs(s.settings.iconStyle, s.settings.iconBg);
      app.changed();
    },
  }), ' Round background behind icons');

  const body = h(
    'div',
    null,
    h('div', { class: 'brand' },
      h('img', { class: 'logo', src: './logo.png', alt: '' }),
      h('div', null, h('div', { class: 'brand-name' }, 'Urban Quest'), h('div', { class: 'muted small' }, 'Your neighbourhood is a dungeon.'))),
    baseMenuSection(app),
    section('Language', langRow((l) => {
      setLang(l);
      translateStatic();
      app.renderAll();
      openMenu(app);
    })),
    section('Map style', styleRow),
    section('Icons', h('div', { class: 'icon-preview' }, '🍺 ⚗️ 🛒 🛠️ 🏛️ 🚏 ☠️ 🐦 🛴 🎩 ☕ 🧘 🪙'), iconRow, iconBgToggle),
    section('Settings', debugToggle,
      h('p', { class: 'muted small' }, 'The map stays centred on you while playing. Debug mode unlocks pan and zoom.'),
      h('button', { class: 'btn small', onclick: () => { resetTips(s); app.changed(); closeSheet(); toast('Tips will show again.'); } }, '💡 Show tips again'),
      h('button', { class: 'btn small', onclick: () => { app.useRealPois(); closeSheet(); } }, '🔄 Reload places'),
    ),
    section('Save', renderRecoveryBlock({ mode: 'menu', currentState: s, onBeforeExport: () => app.flush(true) })),
    update.status !== 'off' && section('App updates', appUpdateBox(app)),
    section('Log', h('div', { class: 'log' }, s.log.slice(0, 20).map((l) => h('div', null, l)))),
    section('Danger zone',
      h('button', {
        class: 'btn ghost small',
        onclick: () => {
          if (!confirmTwice('reset')) return toast('Tap again to delete your character forever.');
          if (!clearCurrent()) return toast('Could not back up your game. Free some space and try again.');
          location.reload();
        },
      }, '🗑️ New game (deletes save)'),
    ),
    h('p', { class: 'muted small' }, 'Map data © OpenStreetMap contributors.'),
  );
  openSheet('☰ Menu', body);
}

// ---------- the player's Base ----------

/** Menu: set up the Base where you stand (free), or move it here (once a week, small fee). */
function baseMenuSection(app: App): HTMLElement {
  const s = app.s;
  const here = app.pos;
  const canMoveHere = !!here && !app.battle && !app.posStale;
  const check = canPlaceBase(s);
  const place = () => {
    if (app.battle) return toast('Cannot move Base during a fight.');
    if (!here || app.posStale) return toast('Waiting for your position.');
    if (s.base && !confirmTwice('move-base')) return toast(`Tap again to move your Base here for ${moveCost(s)} coins.`);
    const first = !s.base;
    const r = placeBase(s, here);
    if (!r.ok) return toast(r.reason);
    if (first) guideOnBaseSetUp(s);
    toast(r.cost ? `Base moved here (−🪙 ${r.cost}). Your storage came along.` : '🛋️ Base set up here!');
    app.flush(true);
    app.onBaseMoved();
    app.changed();
    if (!first) return openMenu(app);
    closeSheet();
    app.renderAll();
    app.guide();
  };
  if (!s.base) {
    return section('Base',
      h('p', { class: 'muted' }, `Pick a spot as your Base: cheap rest and a storage for ${BASE.storageMax} pieces of equipment. Setting it up is free; after that you can move it once a week for a small fee.`),
      h('button', { class: 'btn primary', disabled: !canMoveHere, onclick: place }, '🛋️ Set up Base here'),
    );
  }
  const dist = here ? distance(here, s.base) : null;
  const week = movedThisWeek(s)
    ? `Already moved this week. Next move from Sunday 23:59 (in ${formatDuration(nextWeeklyReset() - Date.now())}).`
    : `You can move it once a week (resets Sunday 23:59) for 🪙 ${moveCost(s)}.`;
  return section('Base',
    h('p', null, `🛋️ ${dist === null ? '' : dist <= BASE.radius ? 'You are at your Base. ' : `${formatDistance(dist)} away. `}Storage ${s.base.storage.length}/${BASE.storageMax}.`),
    h('p', { class: 'muted' }, week),
    h('button', { class: 'btn small', disabled: !canMoveHere || !check.ok, onclick: place }, `Move Base here · 🪙 ${moveCost(s)}`),
  );
}

/** Tap on the Base marker. */
export function openBase(app: App): void {
  const s = app.s;
  const base = s.base;
  if (!base) return;
  const reopen = () => {
    app.changed();
    openBase(app);
  };
  const body = h('div', { class: 'place' }, h('p', { class: 'muted' }, 'Your Base · cheap rest, safe storage.'));
  if (!atBase(s, app.pos)) {
    const dist = app.pos ? distance(app.pos, base) : Infinity;
    body.append(h('p', null, `You are ${formatDistance(dist)} away. Get within ${BASE.radius} m to use it. Storage ${base.storage.length}/${BASE.storageMax}.`));
    if (s.settings.debug) body.append(h('button', { class: 'btn', onclick: () => { app.moveTo(base.lat, base.lon, { teleport: true }); if (!arrivalCard(app)) openBase(app); } }, '🐞 Teleport here'));
    openSheet('🛋️ Base', body);
    setSheetReopen(() => openBase(app));
    return;
  }
  body.append(restSection(app, BASE_REST, undefined, reopen), companionSection(app, reopen), storageSection(app, reopen));
  openSheet('🛋️ Base', body);
  setSheetReopen(() => openBase(app));
}

/** Companions waiting at the Base (max COMPANION_DEPOT, on top of the party). The player always stays. */
function companionSection(app: App, reopen: () => void): HTMLElement {
  const s = app.s;
  const room = s.companions.length < maxCompanions(s);
  const partyRows = s.companions.map((c) =>
    h('div', { class: 'recruit' }, memberLine(c),
      h('button', { class: 'btn small', disabled: s.reserve.length >= COMPANION_DEPOT, onclick: () => storeCompanion(s, c) && reopen() }, 'Leave at the Base')),
  );
  const waitRows = s.reserve.map((c) =>
    h('div', { class: 'recruit' }, memberLine(c),
      room
        ? h('button', { class: 'btn small', onclick: () => takeCompanion(s, c) && reopen() }, 'Join the party')
        : h('div', { class: 'equip' }, ...s.companions.map((p) =>
            h('button', { class: 'btn small', onclick: () => swapCompanion(s, p, c) && reopen() }, `Swap with ${shortName(p)}`))),
    ),
  );
  return section(`Companions at the Base ${s.reserve.length}/${COMPANION_DEPOT}`,
    s.reserve.length ? null : h('p', { class: 'muted' }, 'Nobody is waiting here. Leave companions here to swap them later.'),
    ...waitRows,
    s.companions.length ? h('p', { class: 'muted' }, 'In the party:') : null,
    ...partyRows,
  );
}

function storageSection(app: App, reopen: () => void): HTMLElement {
  const s = app.s;
  const st = s.base!.storage;
  const bagRows = s.gear.map((g) =>
    h('div', { class: 'shop-row' }, gearBlock(g),
      h('button', { class: 'btn small', disabled: storageFull(s), onclick: () => deposit(s, g) && reopen() }, 'Store')),
  );
  const storeRows = st.map((g) =>
    h('div', { class: 'shop-row' }, gearBlock(g),
      h('button', { class: 'btn small', disabled: bagFull(s), onclick: () => withdraw(s, g, GEAR_BAG_MAX) && reopen() }, 'Take')),
  );
  const storeAll = () => {
    let n = 0;
    for (const g of [...s.gear]) if (deposit(s, g)) n++;
    toast(`Stored ${n} piece${n === 1 ? '' : 's'}.${s.gear.length ? ' Storage is full.' : ''}`);
    reopen();
  };
  return h('div', null,
    section(`Bag ${s.gear.length}/${GEAR_BAG_MAX}`,
      s.gear.length
        ? h('button', { class: 'btn small', disabled: storageFull(s), onclick: storeAll }, 'Store everything')
        : h('p', { class: 'muted' }, 'No spare equipment in the bag.'),
      ...bagRows),
    section(`Storage ${st.length}/${BASE.storageMax}`,
      st.length ? null : h('p', { class: 'muted' }, 'Empty. Nothing stored here can be lost.'),
      ...storeRows),
  );
}

/** Menu box for the Android app's self-update (see src/update.ts). Re-renders on status changes. */
function appUpdateBox(app: App): HTMLElement {
  const box = h('div', null);
  const render = () => {
    if (!box.isConnected && box.childNodes.length) return;
    const busy = update.status === 'checking' || update.status === 'downloading';
    box.replaceChildren(
      h('p', { class: 'muted small' }, updateLabel()),
      update.status === 'ready'
        ? h('button', {
            class: 'btn small primary',
            disabled: !!app.battle,
            onclick: () => {
              app.flush(true);
              void applyUpdateNow();
            },
          }, '🔄 Restart now')
        : '',
      update.status === 'apk' ? h('a', { class: 'btn small primary', href: APK_URL }, '📲 Download new app') : '',
      h('button', { class: 'btn small', disabled: busy, onclick: () => void checkForUpdate(true) }, '🔍 Check now'),
    );
  };
  update.onChange = render;
  render();
  return box;
}

let confirmKey = '';
let confirmAt = 0;
function confirmTwice(key: string): boolean {
  const now = Date.now();
  if (confirmKey === key && now - confirmAt < 3000) {
    confirmKey = '';
    return true;
  }
  confirmKey = key;
  confirmAt = now;
  return false;
}
