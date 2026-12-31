import { tr } from '../i18n';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ENEMIES } from '../data/enemies';
import { PLACES } from '../data/places';
import { ZONE_RULES } from '../data/zones';
import type { Base, MapStyle, Poi, Spawn, Zone } from '../types';

/** Fixed zoom outside debug mode: about 205 m across on a phone (quarter steps need zoomSnap 0.25). Was 18.25 (~145 m) until 20/12. */
export const MAP_ZOOM = 17.75;
export const MAP_STYLES: { id: MapStyle; name: string }[] = [
  { id: 'night', name: '🌙 Night' },
  { id: 'parchment', name: '📜 Parchment' },
  { id: 'plain', name: '🗺️ Plain' },
];

export class GameMap {
  map: L.Map;
  private tileLayer: L.TileLayer;
  private tilesPaused = false;
  private player: L.Marker;
  private range: L.Circle;
  private poiLayer = L.layerGroup();
  private zoneLayer = L.layerGroup();
  private spawnLayer = L.layerGroup();
  private baseLayer = L.layerGroup();
  private storyLayer = L.layerGroup();
  private follow = true;

  constructor(el: HTMLElement, onMapClick: (lat: number, lon: number) => void, onPoiClick: (p: Poi) => void) {
    this.onPoiClick = onPoiClick;
    this.map = L.map(el, { zoomControl: false, attributionControl: true, zoomSnap: 0.25, bounceAtZoomLimits: false }).setView([45.4642, 9.19], MAP_ZOOM);
    this.tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(this.map);
    this.player = L.marker([0, 0], {
      icon: L.divIcon({ className: 'player-marker', html: '<div class="player-dot">🧍</div>', iconSize: [36, 36], iconAnchor: [18, 18] }),
      zIndexOffset: 1000,
      interactive: false,
    });
    this.range = L.circle([0, 0], { radius: 25, color: '#ffcc33', weight: 1, fillOpacity: 0.08, interactive: false });
    this.zoneLayer.addTo(this.map);
    this.baseLayer.addTo(this.map);
    this.poiLayer.addTo(this.map);
    this.spawnLayer.addTo(this.map);
    this.storyLayer.addTo(this.map);
    this.map.on('click', (e: L.LeafletMouseEvent) => onMapClick(e.latlng.lat, e.latlng.lng));
    this.map.on('dragstart', () => (this.follow = false));
    // A view reset (big jump) repositions every marker: that must not glide.
    this.map.on('viewprereset', () => this.snap());
    this.map.getContainer().classList.add('map-glide');
  }

  private snapFrame = 0;

  /** Next marker moves are instant: spawn glide is off until two frames have been drawn. */
  snap(): void {
    const el = this.map.getContainer();
    el.classList.remove('map-glide');
    cancelAnimationFrame(this.snapFrame);
    this.snapFrame = requestAnimationFrame(() => {
      this.snapFrame = requestAnimationFrame(() => el.classList.add('map-glide'));
    });
  }

  private onPoiClick: (p: Poi) => void;

  /** Drops the tile layer while tiles are loading so in-flight requests are aborted (DES-22). */
  pause(): void {
    if (this.tilesPaused) return;
    if (this.tileLayer.isLoading()) {
      this.map.removeLayer(this.tileLayer);
      this.tilesPaused = true;
    }
  }

  /** Restores the tile layer after pause() (DES-22). */
  resume(): void {
    if (!this.tilesPaused && this.map.hasLayer(this.tileLayer)) return;
    this.tilesPaused = false;
    if (!this.map.hasLayer(this.tileLayer)) this.tileLayer.addTo(this.map);
  }

  /** Tears down the Leaflet instance so a later GameMap can reuse the container (DES-34). */
  destroy(): void {
    this.pause();
    this.map.remove();
  }

  /** `snap`: jump there without any pan animation (resume from background, after a fight). */
  setPlayer(lat: number, lon: number, snap = false): void {
    if (snap) this.snap();
    const first = !this.map.hasLayer(this.player);
    this.player.setLatLng([lat, lon]);
    this.range.setLatLng([lat, lon]);
    if (first) {
      this.player.addTo(this.map);
      this.range.addTo(this.map);
      this.map.setView([lat, lon], this.locked ? MAP_ZOOM : Math.max(this.map.getZoom(), 16));
    } else if (this.follow || this.locked) {
      // A jump bigger than the screen (debug off -> real GPS, long GPS gap) must reset the view:
      // an animated pan across kilometres leaves the tile pane millions of px away and the
      // phone draws it as a black blot (no tiles load until the next reset).
      // (`animate: false` alone is no better: Leaflet still shifts the pane instead of resetting.)
      const size = this.map.getSize();
      const far = !size.contains(this.map.latLngToContainerPoint([lat, lon]).subtract(size.divideBy(2)));
      if (far) this.map.setView([lat, lon], this.map.getZoom(), { reset: true } as L.ZoomPanOptions); // `reset` is real Leaflet API, missing from the typings
      else if (snap) this.map.setView([lat, lon], this.map.getZoom(), { animate: false });
      else this.map.panTo([lat, lon]);
    }
  }

  recenter(): void {
    this.follow = true;
    const ll = this.player.getLatLng();
    if (ll.lat !== 0 || ll.lng !== 0) this.map.setView(ll, this.locked ? MAP_ZOOM : Math.max(this.map.getZoom(), 16));
  }

  private locked = false;

  /** Outside debug mode the view is fixed on the player: no pan/drag, pinch, double tap, wheel or keyboard zoom. */
  setZoomLocked(locked: boolean): void {
    this.locked = locked;
    this.map.getContainer().classList.toggle('map-locked', locked); // enables marker glide (style.css)
    const handlers = [this.map.dragging, this.map.touchZoom, this.map.doubleClickZoom, this.map.scrollWheelZoom, this.map.boxZoom, this.map.keyboard];
    for (const hd of handlers) {
      if (locked) hd.disable();
      else hd.enable();
    }
    if (locked) {
      this.map.setMinZoom(MAP_ZOOM);
      this.map.setMaxZoom(MAP_ZOOM);
      this.follow = true;
      const ll = this.player.getLatLng();
      if (this.map.hasLayer(this.player)) this.map.setView(ll, MAP_ZOOM, { animate: false });
      else this.map.setZoom(MAP_ZOOM, { animate: false });
    } else {
      this.map.setMinZoom(3);
      this.map.setMaxZoom(19);
    }
  }

  setStyle(style: MapStyle): void {
    const el = this.map.getContainer();
    for (const st of MAP_STYLES) el.classList.toggle(`map-style-${st.id}`, st.id === style);
  }

  private spawnMarkers = new Map<string, { m: L.Marker; key: string; sp: Spawn }>();

  /** Updates spawn markers in place so wandering groups glide instead of flickering. */
  setSpawns(spawns: Spawn[], inRange: Set<string>, onClick: (sp: Spawn) => void, levelOf: (level: number) => number = (l) => l): void {
    const alive = new Set(spawns.map((sp) => sp.id));
    for (const [id, e] of this.spawnMarkers) {
      if (!alive.has(id)) {
        this.spawnLayer.removeLayer(e.m);
        this.spawnMarkers.delete(id);
      }
    }
    for (const sp of spawns) {
      const lead = ENEMIES[sp.enemies[0].id];
      const n = sp.enemies.length;
      const lvl = Math.max(...sp.enemies.map((e) => levelOf(e.level)));
      const cls = ['spawn-marker', inRange.has(sp.id) ? 'in-range' : ''].filter(Boolean).join(' ');
      const html = `<div class="spawn-icon">${lead.icon}</div><div class="spawn-badge">${n > 1 ? `×${n} ` : ''}L${lvl}</div>`;
      const key = cls + html;
      const icon = () => L.divIcon({ className: cls, html, iconSize: [30, 30], iconAnchor: [15, 15] });
      const cur = this.spawnMarkers.get(sp.id);
      if (cur) {
        cur.sp = sp;
        cur.m.setLatLng([sp.lat, sp.lon]);
        if (cur.key !== key) {
          cur.m.setIcon(icon());
          cur.key = key;
        }
        continue;
      }
      const m = L.marker([sp.lat, sp.lon], { icon: icon(), zIndexOffset: 500 });
      const entry = { m, key, sp };
      m.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onClick(entry.sp);
      });
      m.addTo(this.spawnLayer);
      this.spawnMarkers.set(sp.id, entry);
    }
  }

  setZones(zones: Zone[], cooling: Set<string>, onClick: (z: Zone) => void): void {
    this.zoneLayer.clearLayers();
    for (const z of zones) {
      if (!z.found) continue;
      const done = z.cleared || cooling.has(z.id);
      L.circle([z.lat, z.lon], {
        radius: ZONE_RULES.radius,
        color: done ? '#888' : z.story ? '#e0a400' : '#d33',
        weight: 2,
        dashArray: '6 4',
        fillOpacity: done ? 0.04 : 0.12,
        interactive: false,
      }).addTo(this.zoneLayer);
      const m = L.marker([z.lat, z.lon], {
        icon: L.divIcon({
          className: `poi-marker poi-hostile${done ? ' cooling' : ''}`,
          html: `<div class="poi-icon">${z.cleared ? '✅' : z.story ? '📣' : '☠️'}</div>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
      });
      m.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onClick(z);
      });
      m.addTo(this.zoneLayer);
    }
  }

  setPois(pois: Poi[], highlight: Set<string>, questTargets: Set<string>, cooling: Set<string>): void {
    this.poiLayer.clearLayers();
    for (const p of pois) {
      const def = PLACES[p.type];
      const cls = ['poi-marker', `poi-${p.type}`];
      if (highlight.has(p.id)) cls.push('in-range');
      if (questTargets.has(p.id)) cls.push('quest-target');
      if (cooling.has(p.id)) cls.push('cooling');
      const m = L.marker([p.lat, p.lon], {
        icon: L.divIcon({
          className: cls.join(' '),
          html: `<div class="poi-icon">${def.icon}</div>${questTargets.has(p.id) ? '<div class="poi-quest">❗</div>' : ''}`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
      });
      m.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        this.onPoiClick(p);
      });
      m.addTo(this.poiLayer);
    }
  }

  /** The player's Base: one marker, drawn under places and enemies. */
  /** The current story place (campaign): a gold marker. */
  setStory(place: { lat: number; lon: number } | null, inRange: boolean, onClick: () => void): void {
    this.storyLayer.clearLayers();
    if (!place) return;
    const m = L.marker([place.lat, place.lon], {
      icon: L.divIcon({
        className: `poi-marker poi-story${inRange ? ' in-range' : ''}`,
        html: '<div class="poi-icon">📣</div>',
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      }),
      zIndexOffset: 500,
    });
    m.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      onClick();
    });
    m.addTo(this.storyLayer);
  }

  private track: { lat: number; lon: number; label: string; icon: string } | null = null;
  private trackFrom: { lat: number; lon: number } | null = null;
  private trackRing: L.CircleMarker | null = null;
  private trackEl: HTMLElement | null = null;

  /**
   * Active mission objective: a ring on it when it is on screen, otherwise an arrow at the screen edge pointing
   * at it, with its icon and distance (user, 19/12).
   */
  setTarget(t: { lat: number; lon: number; label: string; icon: string } | null, from: { lat: number; lon: number } | null): void {
    this.track = t;
    this.trackFrom = from;
    if (!this.trackEl) {
      this.trackEl = document.createElement('div');
      this.trackEl.className = 'track-arrow';
      this.map.getContainer().appendChild(this.trackEl);
      this.map.on('move zoom resize', () => this.drawTrack());
    }
    this.drawTrack();
  }

  private drawTrack(): void {
    const el = this.trackEl!;
    const t = this.track;
    if (!t) {
      el.style.display = 'none';
      this.trackRing?.remove();
      this.trackRing = null;
      return;
    }
    if (!this.trackRing) {
      this.trackRing = L.circleMarker([t.lat, t.lon], { radius: 24, className: 'track-ring', interactive: false });
      this.trackRing.addTo(this.map);
    } else this.trackRing.setLatLng([t.lat, t.lon]);
    const size = this.map.getSize();
    const pt = this.map.latLngToContainerPoint([t.lat, t.lon]);
    // Screen parts covered by the HUD and the objective tracker (top) and by the chips and tab bar (bottom).
    const seen = { top: 160, bottom: 120, side: 12 };
    const visible = pt.x >= seen.side && pt.x <= size.x - seen.side && pt.y >= seen.top && pt.y <= size.y - seen.bottom;
    // The arrow and its label stay clear of those and of the screen edge.
    const inset = { top: 200, bottom: 170, side: 64 };
    if (visible) {
      el.style.display = 'none';
      return;
    }
    const cx = size.x / 2;
    const cy = size.y / 2;
    const dx = pt.x - cx;
    const dy = pt.y - cy;
    // Where the line from the centre to the target leaves the uncovered box.
    const kx = dx > 0 ? (size.x - inset.side - cx) / dx : dx < 0 ? (inset.side - cx) / dx : Infinity;
    const ky = dy > 0 ? (size.y - inset.bottom - cy) / dy : dy < 0 ? (inset.top - cy) / dy : Infinity;
    const k = Math.min(kx, ky);
    const x = cx + dx * k;
    const y = cy + dy * k;
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    const from = this.trackFrom;
    const dist = from ? this.map.distance([from.lat, from.lon], [t.lat, t.lon]) : 0;
    const d = dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist / 10) * 10} m`;
    el.style.display = '';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.title = tr(t.label);
    el.innerHTML = `<div class="track-pointer" style="transform: rotate(${deg}deg)"><span>➤</span></div>` +
      `<div class="track-label"><span class="track-icon">${t.icon}</span>${d}</div>`;
  }

  setBase(base: Base | null, inRange: boolean, onClick: () => void): void {
    this.baseLayer.clearLayers();
    if (!base) return;
    const m = L.marker([base.lat, base.lon], {
      icon: L.divIcon({
        className: `poi-marker poi-base${inRange ? ' in-range' : ''}`,
        html: '<div class="poi-icon">🛋️</div>',
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      }),
      zIndexOffset: -100,
    });
    m.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      onClick();
    });
    m.addTo(this.baseLayer);
  }
}
