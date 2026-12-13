import { maxStats } from './character';
import { act, rollEncounter, startBattle, stepAuto, type Action, type Battle, type EnemySpec } from './combat';
import { COOLDOWNS_MS, PLACES } from './data/places';
import { cacheCenter, cachedPois, fakePois, fetchPois, REFETCH_DISTANCE } from './pois';
import { onBattleWon, onVisit } from './quests';
import { addLog, isHumiliated, onCooldown, save, setCooldown, tick } from './state';
import type { GameState, Poi } from './types';
import { $, closeSheet, toast } from './ui/dom';
import { Gps, keepScreenOn, type Fix, type GpsStatus } from './ui/gps';
import { GameMap } from './ui/map';
import { renderHud } from './ui/hud';
import { renderCombat } from './ui/combatView';
import { openBag, openMenu, openParty, openPlace, openQuests } from './ui/panels';
import { renderDebug } from './ui/debug';
import { distance, offset } from './util';
import { processPosition, type WalkResult } from './walk';

const DEFAULT_POS = { lat: 45.4642, lon: 9.19 };

export class App {
  map!: GameMap;
  gps: Gps;
  gpsStatus: GpsStatus = 'off';
  pos: { lat: number; lon: number; accuracy: number } | null = null;
  pois: Poi[] = [];
  poiStatus: 'idle' | 'loading' | 'ok' | 'error' | 'fake' = 'idle';
  inRange = new Set<string>();
  private poiCenter: { lat: number; lon: number } | null = null;
  private poiErrorAt = 0;
  battle: Battle | null = null;
  lastWalk: WalkResult | null = null;
  private dirty = false;
  private autoTimer: number | undefined;

  constructor(public s: GameState) {
    this.gps = new Gps(
      (f) => this.onGpsFix(f),
      (st) => {
        this.gpsStatus = st;
        this.renderHud();
      },
    );
  }

  start(): void {
    $('#game').classList.remove('hidden');
    this.map = new GameMap(
      $('#map'),
      (lat, lon) => this.onMapClick(lat, lon),
      (p) => openPlace(this, p),
    );
    $('#btn-menu').onclick = () => openMenu(this);
    $('#btn-party').onclick = () => openParty(this);
    $('#btn-bag').onclick = () => openBag(this);
    $('#btn-quests').onclick = () => openQuests(this);
    $('#btn-center').onclick = () => this.map.recenter();
    tick(this.s);
    this.applyMode();
    window.setInterval(() => this.onTimer(), 1000);
    window.setInterval(() => this.flush(), 5000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.flush(true);
    });
    keepScreenOn();
    this.renderAll();
  }

  // ---------- mode: real GPS vs debug simulation ----------

  applyMode(): void {
    if (this.s.settings.debug) {
      this.gps.stop();
      const p = this.s.lastPos ?? this.gps.last ?? DEFAULT_POS;
      this.moveTo(p.lat, p.lon, { teleport: !this.pos });
    } else {
      this.gps.start();
      if (this.s.lastPos && !this.pos) {
        // Show the last known position while waiting for a fix, without counting distance.
        this.map.setPlayer(this.s.lastPos.lat, this.s.lastPos.lon);
      }
    }
    renderDebug(this);
    this.renderHud();
  }

  private onGpsFix(f: Fix): void {
    if (this.s.settings.debug) return;
    this.handlePosition({ ...f });
  }

  /** Debug: move the simulated position. */
  moveTo(lat: number, lon: number, opts: { teleport?: boolean } = {}): void {
    this.handlePosition({ lat, lon, accuracy: 5, time: Date.now(), simulated: true, teleport: opts.teleport });
  }

  simStep(north: number, east: number): void {
    const p = this.pos ?? { ...DEFAULT_POS, accuracy: 5 };
    const n = offset(p, north, east);
    this.moveTo(n.lat, n.lon);
  }

  private onMapClick(lat: number, lon: number): void {
    if (this.s.settings.debug && !this.battle) this.moveTo(lat, lon, { teleport: true });
  }

  // ---------- position pipeline ----------

  handlePosition(f: Fix & { simulated?: boolean; teleport?: boolean }): void {
    const humiliated = isHumiliated(this.s);
    const res = processPosition(this.s, f, !humiliated && !this.battle);
    this.lastWalk = res;
    if (!res.accepted) {
      this.renderHud();
      return;
    }
    this.pos = { lat: f.lat, lon: f.lon, accuracy: f.accuracy };
    this.map.setPlayer(f.lat, f.lon);
    this.dirty = true;
    this.ensurePois();
    this.updateRange();
    for (const m of [...(res.daily ?? []), ...(res.find ? [res.find] : [])]) {
      addLog(this.s, m);
      toast(m, 4000);
    }
    if (res.daily || res.find) navigator.vibrate?.(60);
    if (res.encounter && !this.battle && !humiliated) this.startEncounter(rollEncounter(this.s));
    this.renderHud();
    renderDebug(this);
  }

  ensurePois(force = false): void {
    if (!this.pos || this.poiStatus === 'loading') return;
    if (this.poiStatus === 'fake' && !force) return;
    if (!force && this.poiCenter && distance(this.poiCenter, this.pos) < REFETCH_DISTANCE) {
      if (this.poiStatus === 'ok') return;
      // After an error, retry only every 2 minutes unless we moved far.
      if (this.poiStatus === 'error' && Date.now() - this.poiErrorAt < 120000) return;
    }
    const at = { lat: this.pos.lat, lon: this.pos.lon };
    const cached = force ? null : cachedPois(at);
    if (cached) {
      this.pois = cached;
      this.poiStatus = 'ok';
      this.poiCenter = cacheCenter() ?? at;
      this.renderPois();
      return;
    }
    this.poiStatus = 'loading';
    this.poiCenter = at;
    this.renderHud();
    fetchPois(at)
      .then((pois) => {
        this.pois = pois;
        this.poiStatus = 'ok';
        if (pois.length === 0) toast('No places around here. Only random encounters.');
      })
      .catch((e) => {
        console.warn(e);
        this.poiStatus = 'error';
        this.poiErrorAt = Date.now();
        toast('Could not load places (Overpass). Random encounters only.');
      })
      .finally(() => {
        this.inRange.clear();
        this.updateRange();
        this.renderPois();
        this.renderHud();
      });
  }

  useFakePois(): void {
    const p = this.pos ?? DEFAULT_POS;
    this.pois = fakePois(p);
    this.poiStatus = 'fake';
    this.inRange.clear();
    this.renderPois();
    this.updateRange();
    this.renderHud();
  }

  useRealPois(): void {
    this.poiStatus = 'idle';
    this.ensurePois(true);
  }

  updateRange(): void {
    if (!this.pos) return;
    const now = new Set<string>();
    for (const p of this.pois) {
      if (distance(this.pos, p) <= PLACES[p.type].radius) now.add(p.id);
    }
    const entered = this.pois.filter((p) => now.has(p.id) && !this.inRange.has(p.id));
    const changed = entered.length > 0 || [...this.inRange].some((id) => !now.has(id));
    this.inRange = now;
    if (isHumiliated(this.s)) {
      if (changed) this.renderPois();
      return;
    }
    for (const p of entered) {
      const msgs = onVisit(this.s, p);
      for (const m of msgs) {
        addLog(this.s, m);
        toast(m);
      }
      if (p.type === 'hostile' && !this.battle && !onCooldown(this.s, `hostile:${p.id}`)) {
        toast(`You enter ${p.name}. Trouble finds you.`);
        this.startEncounter(rollEncounter(this.s, true), { hostile: true, zoneId: p.id });
      }
    }
    if (changed) this.renderPois();
  }

  // ---------- combat ----------

  startEncounter(specs: EnemySpec[], opts: { hostile?: boolean; zoneId?: string } = {}): void {
    if (this.battle) return;
    closeSheet();
    this.battle = startBattle(this.s, specs, opts);
    navigator.vibrate?.(200);
    this.renderCombat();
  }

  combatAction(a: Action): void {
    if (!this.battle) return;
    try {
      act(this.battle, this.s, a);
    } catch (e) {
      toast((e as Error).message);
    }
    this.renderCombat();
  }

  private scheduleAuto(): void {
    clearTimeout(this.autoTimer);
    const b = this.battle;
    if (!b || b.phase !== 'auto') return;
    this.autoTimer = window.setTimeout(() => {
      if (this.battle !== b) return;
      stepAuto(b, this.s);
      this.renderCombat();
    }, 750);
  }

  endBattle(): void {
    const b = this.battle;
    if (!b) return;
    if (b.outcome === 'win') {
      const msgs = onBattleWon(this.s, b.rewards!.defeated, b.zoneId);
      for (const m of msgs) addLog(this.s, m);
      if (b.zoneId) setCooldown(this.s, `hostile:${b.zoneId}`, COOLDOWNS_MS.hostileWin);
    } else if (b.zoneId) {
      setCooldown(this.s, `hostile:${b.zoneId}`, COOLDOWNS_MS.hostileRetreat);
    }
    this.battle = null;
    $('#combat').classList.add('hidden');
    this.flush(true);
    this.renderAll();
  }

  // ---------- rendering ----------

  renderCombat(): void {
    const el = $('#combat');
    if (!this.battle) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    renderCombat(this, el, this.battle);
    this.scheduleAuto();
    this.dirty = true;
  }

  renderHud(): void {
    renderHud(this);
  }

  renderPois(): void {
    const quest = new Set<string>();
    for (const q of this.s.quests) {
      if (q.done) continue;
      if (q.kind === 'delivery') quest.add(q.pickedUp ? q.dropPoi!.id : q.pickupPoi!.id);
      if (q.kind === 'zoneClearing') quest.add(q.zonePoi!.id);
    }
    const cooling = new Set<string>();
    for (const p of this.pois) {
      if (p.type === 'hostile' && onCooldown(this.s, `hostile:${p.id}`)) cooling.add(p.id);
      if (p.type === 'travel' && onCooldown(this.s, `travel:${p.id}`)) cooling.add(p.id);
    }
    this.map?.setPois(this.pois, this.inRange, quest, cooling);
  }

  renderAll(): void {
    this.renderHud();
    this.renderPois();
    this.renderCombat();
    renderDebug(this);
  }

  /** Called after any state change made from the UI. */
  changed(): void {
    this.dirty = true;
    this.renderHud();
    this.renderPois();
  }

  private onTimer(): void {
    const wasHumiliated = this.s.humiliatedUntil !== null;
    if (!this.battle) tick(this.s);
    if (wasHumiliated && this.s.humiliatedUntil === null) {
      toast('You have recovered your Dignity. Back to the streets!');
      this.updateRange();
    }
    this.renderHud();
  }

  flush(force = false): void {
    if (this.dirty || force) {
      save(this.s);
      this.dirty = false;
    }
  }

  partyHpPct(): number {
    const m = maxStats(this.s.player);
    return this.s.player.cur.dignity / m.dignity;
  }
}
