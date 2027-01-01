import { maxStats } from './character';
import { act, ActionDisallowedError, foeLevel, startBattle, stepAuto, walkAway, type Action, type Battle, type BattleOpts, type EnemySpec } from './combat';
import { PLACES } from './data/places';
import { ZONE_RULES } from './data/zones';
import { notePlace } from './journal';
import { isOnline } from './offline';
import { settle } from './outcome';
import { askBackupPermission, backupStatus, writeBackup } from './backup';
import * as storage from './storage';
import { OverpassError, retryIn, resetRetry, stopAll } from './overpass';
import { cacheCenter, cachedPois, cachedStoryPois, cacheFar, ensureRoads, fetchFarShops, fetchPois, fetchStoryPois, resetRoadsRetry, stalePois, staleStoryPois } from './places';
import { fakePois, REFETCH_DISTANCE } from './pois';
import { onVisit, onWalked } from './quests';
import { captureBefore, fromSavedBattle, type SavedBattleBefore } from './savedBattle';
import { externalCopy, stopWriting, writeCurrent, type CopyEnvelope } from './saves';
import { addLog, fixClock, isHumiliated, onCooldown, tick } from './state';
import { SPAWN, updateSpawns, wanderSpawns } from './spawns';
import type { GameState, Poi, Spawn, Zone } from './types';
import { abandonZone, closeInterruptedZones, findZone, isZoneRunning, startZoneRun, updateZones, zoneWave } from './zones';
import { autoStartStory, checkStoryPlace, currentStep, ensurePlace, storyCentre, storyFightReady, storyFightSpecs, storyOnPosition, storyOnVisit, storyOnWalked, storyZoneWave, storyZoneWaves } from './campaign';
import { openStoryCard, openStoryPoint } from './ui/story';
import { guidePlaceIds, guideTick, guideZoneWave, GUIDE } from './guide';
import { openGuideCard } from './ui/guide';
import { hasRewardCard, openRewardCard } from './ui/questReward';
import { trackTarget } from './tracking';
import { renderTracker } from './ui/tracker';
import { $, closeSheet, h, openSheet, reopenableSheet, sheetOpen, toast } from './ui/dom';
import { Gps, keepScreenOn, type Fix, type GpsStatus } from './ui/gps';
import { GameMap } from './ui/map';
import { renderHud } from './ui/hud';
import { closeStatusLegend, renderCombat } from './ui/combatView';
import { openBag, openBase, openMenu, openParty, openPlace, openQuests, openSpawn, openZone } from './ui/panels';
import { atBase } from './base';
import { renderDebug, stopHold } from './ui/debug';
import { openJournal } from './ui/journal';
import { renderTip } from './ui/tips';
import { checkForUpdate, update } from './update';
import { distance, offset } from './util';
import { setIconPrefs } from './ui/pixelIcons';
import { claimDailyGoals, localDay, processPosition, type WalkResult } from './walk';

export interface AppNotice {
  title: string;
  lines: string[];
  button?: string;
  onClose?: () => void;
  onDismiss?: () => void;
}

interface BackupMeta {
  day?: string;
  at?: number;
  error?: string | null;
  errorAt?: number;
  asked?: boolean;
}

function readBackupMeta(): BackupMeta {
  const raw = storage.get('urbanrpg.backup');
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj as BackupMeta;
  } catch {
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { day: raw };
  }
  return {};
}

function saveBackupMeta(meta: BackupMeta): void {
  storage.set('urbanrpg.backup', JSON.stringify(meta));
}

const DEFAULT_POS = { lat: 45.4642, lon: 9.19 };
/** Walking away mid-fight: warning distance, flee distance (metres) and how long you must stay beyond it. */
export const WALK_AWAY_FIGHT = { warn: 40, flee: 60, holdMs: 10_000 };
/** Hostile Zone runs are bigger areas: more room before walking away counts, and it costs the day's attempt. */
export const WALK_AWAY_ZONE = { warn: 80, flee: 100, holdMs: 10_000 };

export class App {
  map!: GameMap;
  gps: Gps;
  gpsStatus: GpsStatus = 'off';
  /** Real GPS: when the current real-GPS session began, and the last real fix in it. */
  gpsSince = 0;
  realFix: Fix | null = null;
  pos: { lat: number; lon: number; accuracy: number } | null = null;
  pois: Poi[] = [];
  poiStatus: 'idle' | 'loading' | 'ok' | 'stale' | 'error' | 'fake' = 'idle';
  inRange = new Set<string>();
  /** False when the phone reports no connection: the game keeps going on cached data. */
  online = isOnline();
  private poiCenter: { lat: number; lon: number } | null = null;
  private loadingFarShops = false;
  private storyPois: Poi[] = [];
  private storyStatus: 'idle' | 'loading' | 'ok' | 'stale' | 'error' = 'idle';
  private storyCenter: { lat: number; lon: number } | null = null;
  private poiFailToasted = false;
  battle: Battle | null = null;
  lastWalk: WalkResult | null = null;
  /** The next position jumps there (player and enemies) instead of animating. */
  private snapNext = true;
  /** Fixes taken before this time (e.g. while the app was in background) never count as walking. */
  private visibleSince = 0;
  /** The first real fix after coming back from background starts a fresh walk segment. */
  private resumeWalk = false;
  /** True after returning to foreground in GPS mode until a fresh fix arrives (DES-35). */
  posStale = false;
  /** Tracks visibility state derived solely from document.visibilityState (DES-35). */
  private pageHidden = document.visibilityState === 'hidden';
  private timerId: number | undefined;
  private flushId: number | undefined;
  private lastTimerAt = Date.now();
  private poiSeq = 0;
  private storySeq = 0;
  private dirty = false;
  private autoTimer: number | undefined;
  private errorToasted = false;
  /** True when the last save write failed; stays set until a write succeeds (DES-46). */
  saveFailed = false;
  /** In-memory notice queue (priority 1 of DES-43). */
  private notices: AppNotice[] = [];
  /** True while a reading card opened by `nextCard` is on screen (DES-43). */
  private cardOpen = false;
  /** Reopenable panel (place or Base) covered by the active reading-card sequence. */
  private cardBack: (() => void) | null = null;
  /** Timestamp and simulation flag of the latest accepted position fix (DES-40). */
  private lastPosTime: number | null = null;
  private lastPosSimulated = false;
  /** External backup state (DES-45). */
  private lastExternalText: string | null = null;
  private externalAttemptedDay: string | null = null;
  private externalWriting = false;
  private externalPending: CopyEnvelope | null = null;
  /** Saved battle metadata kept alongside App.battle, outside Battle (DES-38). */
  private battleOrigin: { lat: number; lon: number } | null = null;
  private battleBefore: SavedBattleBefore | null = null;
  private farSince: number | null = null;
  private warnedFar = false;
  private booting = false;
  private stopped = false;
  private readonly boundVisibilityChange = () => this.onVisibilityChange();
  private readonly boundOffline = () => this.setOnline(false);
  private readonly boundOnline = () => this.setOnline(true);
  private readonly boundError = (ev: ErrorEvent) => this.reportUnexpectedError(ev.error ?? ev.message);
  private readonly boundUnhandledRejection = (ev: PromiseRejectionEvent) => this.reportUnexpectedError(ev.reason);

  constructor(public readonly s: GameState) {
    this.gps = new Gps(
      (f) => this.onGpsFix(f),
      (st) => {
        this.gpsStatus = st;
        if (!this.stopped && !this.pageHidden) this.renderHud();
      },
    );
  }

  start(opts?: { battleDropped?: boolean; droppedSpawnId?: string | null }): void {
    // DES-34: 7-step entry into `gioco`, with no save write before step 7.
    this.booting = true;
    try {
      const now = Date.now();
      this.lastTimerAt = now;
      this.pageHidden = document.visibilityState === 'hidden';

      // 1. clock (DES-49)
      fixClock(this.s, now);

      // 2. battle: restore (DES-38) or handle battle dropped from another build (DES-34)
      let resumedBattle = false;
      if (this.s.battle) {
        this.battleOrigin = this.s.battle.origin;
        this.battleBefore = this.s.battle.before;
        this.battle = fromSavedBattle(this.s.battle, this.s);
        this.farSince = null;
        this.warnedFar = false;
        resumedBattle = true;
      } else if (opts?.battleDropped) {
        if (opts.droppedSpawnId) {
          const sp = this.s.spawns.find((x) => x.id === opts.droppedSpawnId);
          if (sp) sp.expires = Math.max(sp.expires, now + 10 * 60_000);
        }
        addLog(this.s, 'An interrupted battle could not be resumed.');
        this.notices.push({
          title: 'Battle ended',
          lines: ['Your interrupted battle could not be resumed after the update.'],
        });
      }

      // 3. close interrupted zones (DES-41)
      closeInterruptedZones(this.s, now);

      // 4. recovery (DES-37)
      tick(this.s, now, !!this.battle || isZoneRunning(this.s));

      // 5. map, listeners, game loop and position if visible (DES-35)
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
      $('#btn-journal').onclick = () => openJournal(this);
      $('#btn-center').onclick = () => this.map.recenter();
      this.applyMode();
      if (!this.pageHidden) this.startLoops();
      document.addEventListener('visibilitychange', this.boundVisibilityChange);
      window.addEventListener('offline', this.boundOffline);
      window.addEventListener('online', this.boundOnline);
      window.addEventListener('error', this.boundError);
      window.addEventListener('unhandledrejection', this.boundUnhandledRejection);
      keepScreenOn();

      // 6. battle screen if present, else nextCard() (DES-43)
      this.renderAll();
      if (resumedBattle) toast('Resuming your battle.');
      else this.nextCard();

      // 7. first write
      this.booting = false;
      this.flush(true);
      void this.checkBackupPermission();
    } catch (e) {
      this.stop();
      throw e;
    }
  }

  /** Permanently shuts down this App instance after a failed boot (DES-34, R8/R-2, RC/R-1). */
  stop(): void {
    this.stopped = true;
    this.booting = false;
    this.stopLoops();
    clearTimeout(this.autoTimer);
    this.autoTimer = undefined;
    stopHold();
    this.gps.stop();
    stopAll();
    update.stopCheck();
    this.map?.destroy();
    document.removeEventListener('visibilitychange', this.boundVisibilityChange);
    window.removeEventListener('offline', this.boundOffline);
    window.removeEventListener('online', this.boundOnline);
    window.removeEventListener('error', this.boundError);
    window.removeEventListener('unhandledrejection', this.boundUnhandledRejection);
  }

  private startLoops(): void {
    this.stopLoops();
    this.timerId = window.setInterval(() => this.onTimer(), 1000);
    this.flushId = window.setInterval(() => this.flush(), 5000);
  }

  private stopLoops(): void {
    if (this.timerId !== undefined) {
      clearInterval(this.timerId);
      this.timerId = undefined;
    }
    if (this.flushId !== undefined) {
      clearInterval(this.flushId);
      this.flushId = undefined;
    }
  }

  // ---------- mode: real GPS vs debug simulation ----------

  applyMode(): void {
    this.map.setZoomLocked(!this.s.settings.debug);
    this.map.setStyle(this.s.settings.mapStyle);
    setIconPrefs(this.s.settings.iconStyle, this.s.settings.iconBg);
    if (this.s.settings.debug) {
      this.gps.stop();
      const p = this.s.lastPos ?? this.gps.last ?? DEFAULT_POS;
      this.moveTo(p.lat, p.lon, { teleport: !this.pos });
    } else {
      if (this.gpsSince === 0 || this.gps.status === 'off') {
        this.gpsSince = Date.now();
        this.realFix = null;
      }
      // The first real fix after debug is a jump from the simulated spot: no walk, no pan animation.
      this.resumeWalk = true;
      this.snapNext = true;
      if (this.pageHidden) {
        this.posStale = true;
      } else {
        this.gps.start();
      }
      if (this.s.lastPos && !this.pos) {
        // Show the last known position while waiting for a fix, without counting distance.
        this.map.setPlayer(this.s.lastPos.lat, this.s.lastPos.lon);
      }
    }
    renderDebug(this);
    this.renderHud();
  }

  private reportUnexpectedError(e: unknown): void {
    if (this.stopped) return;
    console.error(e);
    if (!this.errorToasted) {
      this.errorToasted = true;
      toast('Something went wrong. Your game keeps running.', 5000);
    }
  }

  private onGpsFix(f: Fix): void {
    if (this.stopped) return;
    try {
      if (this.s.settings.debug) return;
      this.realFix = f;
      // Movement while the app was in background (or a fix taken then and delivered late)
      // only moves the player: it is never walked distance.
      const away = document.visibilityState === 'hidden' || f.time < this.visibleSince || this.resumeWalk;
      if (document.visibilityState !== 'hidden') this.resumeWalk = false;
      this.handlePosition({ ...f, teleport: away || undefined });
    } catch (e) {
      this.reportUnexpectedError(e);
    }
  }

  /** Single foreground/background state machine driven solely by document.visibilityState (DES-35). */
  private onVisibilityChange(): void {
    if (this.stopped) return;
    const hidden = document.visibilityState === 'hidden';
    if (hidden === this.pageHidden) return;
    this.pageHidden = hidden;
    if (hidden) {
      // 1. Stop 1 s loop, 5 s flush, combat auto step, and debug continuous walk
      this.stopLoops();
      clearTimeout(this.autoTimer);
      this.autoTimer = undefined;
      stopHold();
      // 2. Reset walk-away counter (DES-40)
      this.farSince = null;
      this.warnedFar = false;
      // 3. Immediate save write (DES-44) & 4. External backup without awaiting (DES-45)
      this.flush(true, true);
      // 5. gps.stop()
      this.gps.stop();
      // 6. overpass.stopAll(), update.stopCheck(), GameMap.pause()
      stopAll();
      update.stopCheck();
      this.map?.pause();
    } else {
      // 1. Clock (DES-49), then regen (DES-37)
      const now = Date.now();
      fixClock(this.s, now);
      this.lastTimerAt = now;
      tick(this.s, now, (!!this.battle && !this.battle.outcome) || isZoneRunning(this.s));
      // 2. Position becomes stale (except in debug mode)
      this.visibleSince = now;
      this.resumeWalk = true;
      this.snapNext = true;
      this.map?.snap();
      // 3. gps.start(), or nothing in debug where position stays fresh
      if (!this.s.settings.debug) {
        this.posStale = true;
        this.gps.start();
      } else {
        this.posStale = false;
      }
      // 4. GameMap.resume(), 1 s loop and 5 s flush
      this.map?.resume();
      this.startLoops();
      // Retry any request stopped while hidden if still needed (DES-47, DES-69).
      if (this.pos) {
        if (this.poiStatus === 'loading' || this.poiStatus === 'error' || this.poiStatus === 'stale') {
          this.poiStatus = 'idle';
          this.ensurePois();
        } else if (this.poiStatus === 'ok' && !cacheFar()) {
          this.retryFarShops();
        }
        const step = currentStep(this.s);
        if (
          this.s.campaign.started &&
          step?.place &&
          !this.s.campaign.place &&
          (this.storyStatus === 'loading' || (retryIn('places') === 0 && (this.storyStatus === 'error' || this.storyStatus === 'stale')))
        ) {
          this.storyStatus = 'idle';
          this.ensureStoryPois();
        }
        ensureRoads(this.pos, this.online, now, () => this.onRoadsLoaded());
      }
      // 5. Resume combat auto step after 750 ms if in 'auto' phase
      if (this.battle?.phase === 'auto' && !this.battle.outcome) this.scheduleAuto();
      // 6. Update check if an hour passed since the last one
      if (now - update.lastCheck > 60 * 60 * 1000) void checkForUpdate();
    }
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
    const inCombat = !!this.battle;
    // 1. processPosition: metres & daily distance (no finds and no daily rewards while in combat; DES-36).
    const res = processPosition(this.s, f, !humiliated && !inCombat, !inCombat);
    this.lastWalk = res;
    if (!res.accepted) {
      this.renderHud();
      return;
    }
    this.pos = { lat: f.lat, lon: f.lon, accuracy: f.accuracy };
    this.lastPosTime = f.time;
    this.lastPosSimulated = !!f.simulated;
    this.posStale = false;
    const snap = this.snapNext || !!f.teleport || res.reason === 'gap' || this.pageHidden;
    this.snapNext = false;
    if (snap) this.map.snap();
    // 2. marker and map
    this.map.setPlayer(f.lat, f.lon, snap);
    // 3. walk-away (only in combat)
    if (inCombat) this.checkWalkAway(f.time);
    this.dirty = true;
    // 4. places & roads requests (DES-26, DES-36)
    if (!this.pageHidden) {
      this.ensurePois();
      ensureRoads(this.pos, this.online, f.time, () => this.onRoadsLoaded());
    }
    // 5. reached places (outside combat only; DES-36)
    if (!inCombat) this.updateRange();
    // 6. metres for patrol quests (always)
    const walked = res.counted > 0 ? onWalked(this.s, res.counted) : [];
    for (const m of [...(res.daily ?? []), ...(res.find ? [res.find] : []), ...walked]) {
      addLog(this.s, m);
      toast(m, 4000);
    }
    // 7. metres & position for story (outside combat & not Humiliated)
    if (!humiliated && !inCombat) {
      this.storyNews([...(res.counted > 0 ? storyOnWalked(this.s, res.counted) : []), ...storyOnPosition(this.s, f)]);
    }
    if (res.daily || res.find) navigator.vibrate?.(60);
    // 8. world (outside combat only; DES-36)
    if (!inCombat) this.updateWorld();
    this.renderHud();
    renderDebug(this);
  }

  private onRoadsLoaded(): void {
    if (this.battle || this.pageHidden || !this.pos) return;
    this.updateRange();
    this.updateWorld();
  }

  /** Dedicated story-place context around Base for campaign calls (DES-26, INV-13). */
  storyCtx(): { pos: { lat: number; lon: number } | null; pois: Poi[]; poisReady: boolean } {
    const centre = storyCentre(this.s, this.pos);
    const sameCentre = !!centre && !!this.storyCenter && distance(this.storyCenter, centre) <= 50;
    const ready = sameCentre && (this.storyStatus === 'ok' || this.storyStatus === 'stale');
    return { pos: this.pos, pois: ready ? this.storyPois : [], poisReady: ready };
  }

  /** Called right after Base is set or moved and written: restarts story place search around new Base (DES-42). */
  onBaseMoved(): void {
    this.storySeq++;
    this.storyPois = [];
    this.storyStatus = 'idle';
    this.storyCenter = null;
    const step = currentStep(this.s);
    if (this.s.campaign.started && step?.place && !this.s.campaign.place && !this.pageHidden) {
      this.ensureStoryPois();
      const ctx = this.storyCtx();
      if (ensurePlace(this.s, ctx.pos, ctx.pois, ctx.poisReady)) {
        this.storyPlaceMoved();
      }
    }
  }

  private retryFarShops(): void {
    if (this.loadingFarShops || cacheFar() || !this.online || this.pageHidden || retryIn('places') > 0) return;
    if (!this.pos || !this.poiCenter || distance(this.poiCenter, this.pos) >= REFETCH_DISTANCE) return;
    const farSeq = this.poiSeq;
    const farCenter = this.poiCenter;
    const nearSnapshot = this.pois;
    this.loadingFarShops = true;
    fetchFarShops(farCenter)
      .then((updated) => {
        // DES-48: apply only if still current and nearby places didn't change meanwhile.
        if (!updated || farSeq !== this.poiSeq || this.pois !== nearSnapshot || !this.pos || distance(this.pos, farCenter) > 250) return;
        this.pois = updated;
        if (!this.battle && !this.pageHidden) {
          this.inRange.clear();
          this.updateRange();
          this.updateWorld();
        }
        this.renderPois();
        this.renderHud();
      })
      .finally(() => {
        this.loadingFarShops = false;
      });
  }

  ensurePois(force = false): void {
    if (!this.pos || this.pageHidden) return;
    if (this.poiStatus === 'fake' && !force) return;
    if (this.poiStatus === 'loading' && this.poiCenter && distance(this.poiCenter, this.pos) < REFETCH_DISTANCE) return;
    if (!force && this.poiStatus === 'ok' && this.poiCenter && distance(this.poiCenter, this.pos) < REFETCH_DISTANCE) {
      if (!cacheFar()) this.retryFarShops();
      return;
    }
    const at = { lat: this.pos.lat, lon: this.pos.lon };
    const cached = force ? null : cachedPois(at);
    if (cached) {
      this.pois = cached;
      this.poiStatus = 'ok';
      this.poiCenter = cacheCenter() ?? at;
      this.renderPois();
      this.retryFarShops();
      return;
    }
    // No connection: use the last known places, try again when the connection is back.
    if (!this.online) {
      if (this.poiStatus !== 'stale' && this.poiStatus !== 'error') this.usePoiFallback(at);
      return;
    }
    // After failures, wait (1 → 15 min, kept across reloads) instead of hammering Overpass.
    if (!force && retryIn('places') > 0) {
      if (this.poiStatus !== 'stale' && this.poiStatus !== 'error') this.usePoiFallback(at);
      return;
    }
    const seq = ++this.poiSeq;
    this.poiStatus = 'loading';
    this.poiCenter = at;
    this.renderHud();
    fetchPois(at)
      .then((pois) => {
        // DES-48: late response goes to cache (saved in fetchPois), not into live game state.
        if (seq !== this.poiSeq || !this.pos || distance(this.pos, at) > 250) return;
        this.pois = pois;
        this.poiStatus = 'ok';
        if (this.poiFailToasted) toast('🗺️ Places loaded.');
        this.poiFailToasted = false;
        if (pois.length === 0) toast('No places around here. Only wandering enemies and Hostile Zones.');
      })
      .catch((e) => {
        if (seq !== this.poiSeq) return;
        if (e instanceof OverpassError && e.reason === 'stopped') return;
        console.warn(e);
        this.usePoiFallback(at);
      })
      .finally(() => {
        if (seq !== this.poiSeq) return;
        if (!this.battle && !this.pageHidden) {
          this.inRange.clear();
          this.updateRange();
          this.updateWorld();
        }
        this.renderPois();
        this.renderHud();
      });
  }

  /** Overpass unreachable: show the last known places if any, retry later quietly. */
  private usePoiFallback(at: { lat: number; lon: number }): void {
    const stale = stalePois(at);
    if (stale) {
      this.pois = stale;
      this.poiStatus = 'stale';
      this.poiCenter = cacheCenter() ?? at;
    } else {
      this.poiStatus = 'error';
      this.poiCenter = at;
    }
    // Offline: the banner already says so, no toast.
    if (this.online && !this.poiFailToasted) {
      this.poiFailToasted = true;
      toast(
        stale
          ? 'Map server busy: showing places from your last visit. Will retry in the background.'
          : 'Map server busy: no places yet. Will retry in the background.',
        5000,
      );
    }
    if (!this.battle && !this.pageHidden) {
      this.inRange.clear();
      this.updateRange();
      this.updateWorld();
    }
    this.renderPois();
    this.renderHud();
  }

  /** Dedicated Overpass search for story places around the Base (DES-26, INV-13). */
  ensureStoryPois(): void {
    if (this.pageHidden) return;
    const centre = storyCentre(this.s, this.pos);
    if (!centre) return;
    if (this.storyStatus === 'loading' && this.storyCenter && distance(this.storyCenter, centre) <= 50) return;
    if (this.storyStatus === 'ok' && this.storyCenter && distance(this.storyCenter, centre) <= 50) return;
    const cached = cachedStoryPois(centre);
    if (cached) {
      this.storyPois = cached;
      this.storyStatus = 'ok';
      this.storyCenter = centre;
      if (ensurePlace(this.s, this.pos, this.storyPois, true)) this.storyPlaceMoved();
      return;
    }
    if (!this.online || retryIn('places') > 0) {
      const stale = staleStoryPois(centre);
      if (stale) {
        this.storyPois = stale;
        this.storyStatus = 'stale';
        this.storyCenter = centre;
      } else {
        this.storyPois = [];
        this.storyStatus = 'error';
        this.storyCenter = centre;
      }
      return;
    }
    const seq = ++this.storySeq;
    this.storyStatus = 'loading';
    this.storyCenter = centre;
    fetchStoryPois(centre)
      .then((pois) => {
        // DES-48: discard response if requested for an older Base (> 50 m away).
        const nowCentre = storyCentre(this.s, this.pos);
        if (seq !== this.storySeq || !nowCentre || distance(nowCentre, centre) > 50) return;
        this.storyPois = pois;
        this.storyStatus = 'ok';
      })
      .catch((e) => {
        const nowCentre = storyCentre(this.s, this.pos);
        if (seq !== this.storySeq || !nowCentre || distance(nowCentre, centre) > 50) return;
        if (e instanceof OverpassError && e.reason === 'stopped') return;
        const stale = staleStoryPois(centre);
        if (stale) {
          this.storyPois = stale;
          this.storyStatus = 'stale';
        } else {
          this.storyPois = [];
          this.storyStatus = 'error';
        }
      })
      .finally(() => {
        const nowCentre = storyCentre(this.s, this.pos);
        if (seq !== this.storySeq || !nowCentre || distance(nowCentre, centre) > 50) return;
        if (ensurePlace(this.s, this.pos, this.storyPois, this.storyStatus === 'ok' || this.storyStatus === 'stale')) {
          this.storyPlaceMoved();
        }
      });
  }

  private setOnline(on: boolean): void {
    if (this.stopped) return;
    if (this.online === on) return;
    this.online = on;
    // DES-47: never start requests while the page is hidden; only update the indicator.
    if (on && !this.pageHidden) {
      // Being offline is not the servers' fault: don't make the player wait out the backoff.
      resetRetry('places');
      resetRetry('roads');
      resetRoadsRetry();
      if (this.poiStatus === 'stale' || this.poiStatus === 'error') {
        this.ensurePois();
      } else if (this.poiStatus === 'ok' && !cacheFar()) {
        this.retryFarShops();
      }
      const step = currentStep(this.s);
      if (
        this.s.campaign.started &&
        step?.place &&
        !this.s.campaign.place &&
        (this.storyStatus === 'stale' || this.storyStatus === 'error' || this.storyStatus === 'idle')
      ) {
        this.storyStatus = 'idle';
        this.ensureStoryPois();
      }
      if (this.pos) {
        ensureRoads(this.pos, this.online, Date.now(), () => this.onRoadsLoaded());
      }
    }
    this.renderHud();
  }

  useFakePois(): void {
    const p = this.pos ?? DEFAULT_POS;
    this.pois = fakePois(p);
    this.poiStatus = 'fake';
    this.inRange.clear();
    this.renderPois();
    this.updateRange();
    this.updateWorld();
    this.renderHud();
  }

  useRealPois(): void {
    resetRetry('places');
    this.poiStatus = 'idle';
    this.ensurePois(true);
  }

  private baseInRange = false;

  /** Real places plus tutorial places (src/guide.ts) while their part of the tutorial lasts. */
  allPois(): Poi[] {
    return this.s.tutorial.places.length ? [...this.pois, ...this.s.tutorial.places] : this.pois;
  }
  private storyInRange = false;

  updateRange(): void {
    if (!this.pos) return;
    const now = new Set<string>();
    const all = this.allPois();
    for (const p of all) {
      if (p.type !== 'hostile' && distance(this.pos, p) <= PLACES[p.type].radius) now.add(p.id);
    }
    const entered = all.filter((p) => now.has(p.id) && !this.inRange.has(p.id));
    const changed = entered.length > 0 || [...this.inRange].some((id) => !now.has(id));
    this.inRange = now;
    const ready = storyFightReady(this.s, this.pos);
    if (ready !== this.storyInRange) {
      this.storyInRange = ready;
      this.renderStory();
    }
    const home = atBase(this.s, this.pos);
    if (home !== this.baseInRange) {
      this.baseInRange = home;
      this.renderBase();
    }
    if (isHumiliated(this.s)) {
      if (changed) this.renderPois();
      return;
    }
    for (const p of entered) {
      if (!p.fake) notePlace(this.s, p.id);
      const msgs = onVisit(this.s, p);
      for (const m of msgs) addLog(this.s, m);
      // A delivery handed in on the spot gets the reward popup instead of toasts.
      if (hasRewardCard(this) && !this.battle) {
        this.flush(true);
        this.nextCard(reopenableSheet() ?? undefined);
      } else for (const m of msgs) toast(m);
      this.storyNews(storyOnVisit(this.s, p));
    }
    if (changed) this.renderPois();
  }

  // ---------- map spawns and daily zones ----------

  private spawnsInRange = new Set<string>();

  /** Refresh enemy spawns and today's zones around the player. */
  updateWorld(): void {
    if (!this.pos || this.battle || this.posStale) return;
    ensureRoads(this.pos, this.online, Date.now(), () => this.onRoadsLoaded());
    if (this.poiStatus === 'ok' && !cacheFar()) this.retryFarShops();
    const moved = wanderSpawns(this.s, this.pos, Date.now(), this.pageHidden);
    const spawnsChanged = updateSpawns(this.s, this.pos) || moved;
    const near = new Set(this.s.spawns.filter((sp) => distance(this.pos!, sp) <= SPAWN.tapRange).map((sp) => sp.id));
    const rangeChanged = near.size !== this.spawnsInRange.size || [...near].some((id) => !this.spawnsInRange.has(id));
    this.spawnsInRange = near;
    if (spawnsChanged || rangeChanged) this.renderSpawns();
    const ready = this.poiStatus === 'ok' || this.poiStatus === 'stale' || this.poiStatus === 'fake' || this.poiStatus === 'error';
    const z = updateZones(this.s, this.pos, this.pois, ready);
    for (const zone of z.revealed) {
      const m = `☠️ Hostile Zone spotted nearby: ${zone.name}!`;
      addLog(this.s, m);
      toast(m, 4000);
      navigator.vibrate?.([80, 60, 80]);
    }
    if (z.changed) {
      this.dirty = true;
      this.renderZones();
    }
    // Story steps after the first start by themselves (also on a new day), with a card for the objective.
    this.storyAutoStart();
    // A started story step fixes its place from the dedicated story search (DES-26, INV-13).
    const step = currentStep(this.s);
    if (this.s.campaign.started && step?.place && !this.s.campaign.place) {
      this.ensureStoryPois();
    }
    const sctx = this.storyCtx();
    if (ensurePlace(this.s, sctx.pos, sctx.pois, sctx.poisReady) || (sctx.poisReady && checkStoryPlace(this.s, sctx.pos, sctx.pois))) {
      this.storyPlaceMoved();
    }
    this.guide(ready);
    this.nextCard();
  }

  /** Enqueue an in-memory game notice (priority 1 of DES-43). */
  enqueueNotice(notice: AppNotice): void {
    this.notices.push(notice);
    this.nextCard();
  }

  /**
   * Single entry point that opens reading cards in strict DES-43 order:
   *  1. in-memory game notice (cancelled combat, backup permission)
   *  2. quest reward (`rewardCards`)
   *  3. story (`campaign.unread`, then `pendingChoice`)
   *  4. tutorial (`tutorial.unread`)
   * Reopens a covered place/Base panel once the queue is empty.
   */
  nextCard(back?: () => void): void {
    if (this.cardOpen && !sheetOpen()) this.cardOpen = false;
    if (this.battle || this.cardOpen) return;
    const hasNotice = this.notices.length > 0;
    const hasReward = hasRewardCard(this);
    const hasStory = !!this.s.campaign.unread || this.s.campaign.pendingChoice !== null;
    const hasGuide = !!this.s.tutorial.unread;

    if (!hasNotice && !hasReward && !hasStory && !hasGuide) {
      const fn = this.cardBack ?? back ?? null;
      this.cardBack = null;
      if (fn) fn();
      return;
    }

    if (!this.cardBack) {
      this.cardBack = back ?? reopenableSheet() ?? null;
    }

    const done = () => {
      this.cardOpen = false;
      this.nextCard();
    };

    this.cardOpen = true;
    if (hasNotice) {
      const n = this.notices.shift()!;
      const body = h('div', { class: 'place notice-card' },
        ...n.lines.map((l) => h('p', null, l)),
        h('button', { class: 'btn primary', onclick: () => { closeSheet(); n.onClose?.(); done(); } }, n.button ?? 'OK'),
      );
      openSheet(n.title, body, () => { (n.onDismiss ?? n.onClose)?.(); done(); }, { modal: true });
    } else if (hasReward) {
      openRewardCard(this, done);
    } else if (hasStory) {
      this.flush(true);
      openStoryCard(this, done);
    } else if (hasGuide) {
      openGuideCard(this, done);
    }
  }

  /** Tutorial step machine; opens its card via `nextCard` when one is waiting. */
  guide(poisReady = this.poiStatus === 'ok' || this.poiStatus === 'stale' || this.poiStatus === 'fake' || this.poiStatus === 'error'): void {
    if (this.s.tutorial.done && !this.s.tutorial.unread) return;
    if (!this.battle && guideTick(this.s, this.pos, this.pois, this.inRange, poisReady)) {
      this.dirty = true;
      this.renderPois();
      this.renderSpawns();
      this.renderZones();
      this.renderHud();
    }
    this.nextCard();
  }

  /** After an action inside a place: checks tutorial and opens any waiting card via `nextCard`. */
  guideFromPlace(back: () => void): boolean {
    this.guide();
    if (!this.s.tutorial.unread || this.battle) return false;
    this.nextCard(back);
    return true;
  }

  /**
   * Starts the next story step when it may (not while a story card is unread): its objective card opens,
   * and places the player is already standing at count for it right away (cards queue behind it).
   */
  storyAutoStart(openCard = true): boolean {
    if (this.battle || isHumiliated(this.s) || !autoStartStory(this.s, this.storyCtx())) return false;
    const step = currentStep(this.s);
    if (step?.place && !this.s.campaign.place) this.ensureStoryPois();
    const here = this.allPois().filter((p) => this.inRange.has(p.id));
    for (const p of here) for (const m of storyOnVisit(this.s, p)) toast(m, 4000);
    this.storyPlaceMoved();
    this.renderHud();
    if (openCard) this.showStoryCard();
    return true;
  }

  /** The story place or step changed: redraw its marker / zone and save. */
  storyPlaceMoved(): void {
    this.dirty = true;
    this.renderStory();
    this.renderZones();
  }

  /** Requests opening the unread story card through `App.nextCard` (DES-43). */
  showStoryCard(): void {
    this.nextCard();
  }

  /** Story progress messages; a finished step writes immediately and opens its card (outro, or the boss choice). */
  storyNews(msgs: string[]): void {
    for (const m of msgs) toast(m, 4000);
    if (!msgs.length) return;
    this.storyPlaceMoved();
    this.flush(true);
    this.showStoryCard();
  }

  /** Tap on a story marker: the mini-boss fight when in reach, the story panel otherwise. */
  private onStoryClick(): void {
    if (this.battle) return;
    if (storyFightReady(this.s, this.pos) && !isHumiliated(this.s)) this.startStoryFight();
    else openStoryPoint(this);
  }

  startStoryFight(): void {
    this.startEncounter(storyFightSpecs(this.s), { story: true });
  }

  spawnInRange(sp: Spawn): boolean {
    return !!this.pos && distance(this.pos, sp) <= SPAWN.tapRange;
  }

  zoneInRange(z: Zone): boolean {
    return !!this.pos && distance(this.pos, z) <= ZONE_RULES.enterRange;
  }

  private onSpawnClick(sp: Spawn): void {
    if (this.battle) return;
    if (this.spawnInRange(sp) && !isHumiliated(this.s)) {
      this.startEncounter(sp.enemies, { spawnId: sp.id });
    } else {
      openSpawn(this, sp);
    }
  }

  /** Start (or continue) a run in a Hostile Zone (DES-41). */
  startZoneWave(z: Zone): void {
    if (!z.run) startZoneRun(z);
    if (z.tutorial) {
      this.startEncounter(guideZoneWave(this.s, z.wave), { hostile: true, zone: { id: z.id, wave: z.wave, waves: GUIDE.zoneWaves } });
      return;
    }
    if (z.story) {
      this.startEncounter(storyZoneWave(this.s, z.wave), { hostile: true, zone: { id: z.id, wave: z.wave, waves: storyZoneWaves(this.s) } });
      return;
    }
    this.startEncounter(zoneWave(this.s, z, z.wave), { hostile: true, zone: { id: z.id, wave: z.wave, waves: ZONE_RULES.waves } });
  }

  /** Settles a finished battle once and writes immediately with battle = null (DES-39). */
  private settleBattle(b: Battle): void {
    if (!b.outcome) return;
    clearTimeout(this.autoTimer);
    this.autoTimer = undefined;
    try {
      settle(this.s, b);
    } catch (e) {
      stopWriting();
      window.location.reload();
      throw e;
    }
    this.battleOrigin = null;
    this.battleBefore = null;
    this.flush(true);
  }

  // ---------- combat ----------

  /** Walking away from a fight counts as fleeing. GPS jumps 20-50 m in cities, so: warn, then wait. */
  private checkWalkAway(now = Date.now()): void {
    const b = this.battle;
    if (!b || b.outcome || !this.battleOrigin || !this.pos || this.posStale) return;
    const d = distance(this.battleOrigin, this.pos);
    const WALK_AWAY = b.zone ? WALK_AWAY_ZONE : WALK_AWAY_FIGHT;
    const zone = b.zone && findZone(this.s, b.zone.id);
    const closesForToday = !!zone && !zone.story && !zone.tutorial;
    if (d > WALK_AWAY.warn && !this.warnedFar) {
      this.warnedFar = true;
      const tail = b.zone ? (closesForToday ? ' and the zone closes for today' : ' and the zone resets') : '';
      toast(`⚠️ You're walking away from the fight (${Math.round(d)} m). Past ${WALK_AWAY.flee} m it counts as running away${tail}.`, 5000);
      navigator.vibrate?.([100, 80, 100]);
    }
    if (d <= WALK_AWAY.flee) {
      this.farSince = null;
      if (d <= WALK_AWAY.warn) this.warnedFar = false;
      return;
    }
    this.farSince ??= now;
    if (now - this.farSince >= WALK_AWAY.holdMs) {
      const fresh = this.s.settings.debug || this.lastPosSimulated || (this.lastPosTime !== null && now - this.lastPosTime < 20_000);
      if (!fresh) return;
      walkAway(b, closesForToday);
      this.settleBattle(b);
      this.renderCombat();
    }
  }

  startEncounter(specs: EnemySpec[], opts: BattleOpts = {}): void {
    if (this.cardOpen && !sheetOpen()) this.cardOpen = false;
    if (this.battle || isHumiliated(this.s) || this.cardOpen) return;
    closeSheet();
    // DES-38: recover resources up to now, capture `before`, then startBattle.
    tick(this.s, Date.now(), false);
    this.battleBefore = captureBefore(this.s);
    this.battle = startBattle(this.s, specs, opts);
    // In a zone, distance counts from the zone's centre, so later waves don't move the goalposts.
    const zone = opts.zone && findZone(this.s, opts.zone.id);
    this.battleOrigin = zone ? { lat: zone.lat, lon: zone.lon } : this.pos ? { lat: this.pos.lat, lon: this.pos.lon } : null;
    this.farSince = null;
    this.warnedFar = false;
    this.flush(true);
    navigator.vibrate?.(200);
    this.renderCombat();
  }

  combatAction(a: Action): void {
    if (!this.battle) return;
    try {
      act(this.battle, this.s, a);
    } catch (e) {
      if (e instanceof ActionDisallowedError) {
        // DES-38: disallowed action leaves state unchanged and does not write.
        toast(e.message);
        return;
      }
      this.reportUnexpectedError(e);
      return;
    }
    if (this.battle.outcome) this.settleBattle(this.battle);
    else this.flush(true);
    this.renderCombat();
  }

  private scheduleAuto(): void {
    clearTimeout(this.autoTimer);
    this.autoTimer = undefined;
    if (this.stopped) return;
    const b = this.battle;
    if (!b || b.phase !== 'auto' || b.outcome || this.pageHidden) return;
    this.autoTimer = window.setTimeout(() => {
      this.autoTimer = undefined;
      if (this.stopped || this.battle !== b || b.outcome || this.pageHidden) return;
      try {
        stepAuto(b, this.s);
        if (b.outcome) this.settleBattle(b);
        else this.flush(true);
        this.renderCombat();
      } catch (e) {
        this.reportUnexpectedError(e);
      }
    }, 750);
  }

  /** Close the result screen. Does not mutate game state except when choosing between zone waves (DES-39). */
  endBattle(next = false): void {
    const b = this.battle;
    if (!b || !b.outcome) return;
    clearTimeout(this.autoTimer);
    this.autoTimer = undefined;
    const z = b.zone && findZone(this.s, b.zone.id);
    this.battle = null;
    this.battleOrigin = null;
    this.battleBefore = null;
    closeStatusLegend();
    $('#combat').classList.add('hidden');
    $('#game').classList.remove('in-combat');
    // The map was hidden during the fight: show it as it is now, without enemies rushing into place.
    this.snapNext = true;
    this.map.snap();
    if (z && !z.cleared && b.outcome === 'win') {
      if (next && !isHumiliated(this.s)) {
        this.startZoneWave(z);
        return;
      }
      abandonZone(this.s, z);
      this.flush(true);
    }
    // DES-36: grant accrued daily rewards, re-check reached places as if just arrived, then restart world.
    for (const m of claimDailyGoals(this.s, Date.now())) {
      addLog(this.s, m);
      toast(m, 4000);
    }
    if (this.pos) {
      this.inRange.clear();
      this.updateRange();
      this.updateWorld();
    }
    this.renderAll();
    this.nextCard();
  }

  // ---------- rendering ----------

  renderCombat(): void {
    const el = $('#combat');
    const game = $('#game');
    if (!this.battle) {
      el.classList.add('hidden');
      game.classList.remove('in-combat');
      return;
    }
    el.classList.remove('hidden');
    game.classList.add('in-combat');
    renderCombat(this, el, this.battle);
    this.scheduleAuto();
  }

  renderHud(): void {
    renderHud(this);
    this.renderTrack();
  }

  /** Arrow / ring for the active mission's objective (src/tracking.ts). */
  renderTrack(): void {
    if (!this.map) return;
    const t = this.battle ? null : trackTarget(this.s, this.pos, this.allPois());
    this.map.setTarget(t, this.pos);
    renderTracker(this);
  }

  renderPois(): void {
    const quest = guidePlaceIds(this.s);
    for (const q of this.s.quests) {
      if (q.done) continue;
      if (q.kind === 'delivery') quest.add(q.pickedUp ? q.dropPoi!.id : q.pickupPoi!.id);
    }
    const cooling = new Set<string>();
    const all = this.allPois();
    for (const p of all) {
      if (p.type === 'travel' && onCooldown(this.s, `travel:${p.id}`)) cooling.add(p.id);
    }
    // Parks, car parks and industrial areas are no longer places: they only anchor daily zones.
    const shown = all.filter((p) => p.type !== 'hostile');
    this.map?.setPois(shown, this.inRange, quest, cooling);
  }

  renderBase(): void {
    this.baseInRange = atBase(this.s, this.pos);
    this.map?.setBase(this.s.base, this.baseInRange, () => !this.battle && openBase(this));
  }

  renderSpawns(): void {
    this.map?.setSpawns(this.s.spawns, this.spawnsInRange, (sp) => this.onSpawnClick(sp), (l) => foeLevel(this.s, l));
    this.renderTrack();
  }

  renderZones(): void {
    const list = [...this.s.zones.list, ...(this.s.campaign.zone ? [this.s.campaign.zone] : []), ...(this.s.tutorial.zone ? [this.s.tutorial.zone] : [])];
    const cooling = new Set(list.filter((z) => z.lost || onCooldown(this.s, `zone:${z.id}`)).map((z) => z.id));
    this.map?.setZones(list, cooling, (z) => openZone(this, z));
  }

  /** Marker of the current story place (visit and fight steps; story zones are drawn as zones). */
  renderStory(): void {
    const c = this.s.campaign;
    const show = c.started && c.place && !c.zone ? c.place : null;
    this.map?.setStory(show, storyFightReady(this.s, this.pos), () => this.onStoryClick());
  }

  renderAll(): void {
    this.renderHud();
    this.renderPois();
    this.renderBase();
    this.renderSpawns();
    this.renderZones();
    this.renderStory();
    this.renderCombat();
    renderDebug(this);
  }

  /** Called after any state change made from the UI. */
  changed(): void {
    this.dirty = true;
    this.renderHud();
    this.renderPois();
    this.renderBase();
    this.renderSpawns();
    this.renderZones();
    this.renderStory();
  }

  private onTimer(): void {
    if (this.stopped) return;
    try {
      const now = Date.now();
      // DES-36 step 1: clock fix only when "now" went backwards.
      if (now < this.lastTimerAt) fixClock(this.s, now);
      this.lastTimerAt = now;
      // DES-36 step 2: regen.
      const wasHumiliated = this.s.humiliatedUntil !== null;
      tick(this.s, now, (!!this.battle && !this.battle.outcome) || isZoneRunning(this.s));
      if (wasHumiliated && this.s.humiliatedUntil === null) {
        toast('You have recovered your Dignity. Back to the streets!');
        if (!this.battle) this.updateRange();
      }
      // DES-36 step 3: walk-away (only in combat); step 4: world (outside combat & fresh pos).
      if (this.battle) this.checkWalkAway(now);
      else if (!this.posStale) this.updateWorld();
      // DES-36 step 5: HUD & tips (no tips in combat).
      this.renderHud();
      if (!this.battle) renderTip(this);
    } catch (e) {
      this.reportUnexpectedError(e);
    }
  }

  /** Asks for Android 8/9 external backup permission once via priority-1 notice (DES-45). */
  private async checkBackupPermission(): Promise<void> {
    const meta = readBackupMeta();
    if (meta.asked) return;
    const status = await backupStatus();
    if (status !== 'prompt') return;
    this.enqueueNotice({
      title: 'Backup folder permission',
      lines: ['Allow Urban Quest to save a daily backup copy in your Downloads folder so your progress survives reinstalls.'],
      button: 'Allow',
      onClose: () => {
        saveBackupMeta({ ...readBackupMeta(), asked: true });
        void askBackupPermission();
      },
      onDismiss: () => {
        saveBackupMeta({ ...readBackupMeta(), asked: true });
      },
    });
  }

  /** Schedules an external backup file write (DES-45): one in flight, keeps only latest text. */
  private scheduleExternalWrite(copy: CopyEnvelope): void {
    this.externalPending = copy;
    if (this.externalWriting) return;
    void this.drainExternalWrites();
  }

  private async drainExternalWrites(): Promise<void> {
    this.externalWriting = true;
    try {
      while (this.externalPending) {
        const next = this.externalPending;
        this.externalPending = null;
        const res = await writeBackup(next);
        if (res.ok) {
          this.lastExternalText = next.text;
          saveBackupMeta({ ...readBackupMeta(), day: next.day, at: next.savedAt, error: null });
        } else {
          saveBackupMeta({ ...readBackupMeta(), error: res.error, errorAt: Date.now() });
        }
      }
    } finally {
      this.externalWriting = false;
    }
  }

  private maybeWriteExternal(copy: CopyEnvelope, isBackground: boolean): void {
    const day = localDay(Date.now());
    const meta = readBackupMeta();
    if (isBackground && copy.text !== this.lastExternalText) {
      this.scheduleExternalWrite(copy);
      return;
    }
    if (meta.day !== day && this.externalAttemptedDay !== day) {
      this.externalAttemptedDay = day;
      this.scheduleExternalWrite(copy);
    }
  }

  flush(force = false, isBackground = false): void {
    if (this.stopped || this.booting) return;
    if (this.dirty || force || this.saveFailed) {
      const activeBattle = this.battle && !this.battle.outcome ? this.battle : null;
      if (activeBattle && !activeBattle.zone && this.battleBefore) {
        // Provide origin/before to saves.writeCurrent without extending DES-31's signature.
        this.s.battle = {
          ...(this.s.battle ?? ({} as any)),
          origin: this.battleOrigin,
          before: this.battleBefore,
        };
      }
      const ok = writeCurrent(this.s, activeBattle);
      if (ok) {
        const recovered = this.saveFailed;
        this.saveFailed = false;
        this.dirty = false;
        if (recovered && this.map) this.renderHud();
        const copy = externalCopy();
        if (copy) this.maybeWriteExternal(copy, isBackground);
      } else {
        const changed = !this.saveFailed;
        this.saveFailed = true;
        this.dirty = true;
        if (changed && this.map) this.renderHud();
      }
    } else if (isBackground && this.lastExternalText !== null) {
      const copy = externalCopy();
      if (copy && copy.text !== this.lastExternalText) {
        this.scheduleExternalWrite(copy);
      }
    }
  }

  partyHpPct(): number {
    const m = maxStats(this.s.player);
    return this.s.player.cur.dignity / m.dignity;
  }
}
