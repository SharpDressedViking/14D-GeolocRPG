import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ENEMIES } from '../data/enemies';
import { PLACES } from '../data/places';
import { ZONE_RULES } from '../data/zones';
import type { Base, MapStyle, Poi, Spawn, Zone } from '../types';

/** Fixed zoom outside debug mode: about 145 m across on a phone (quarter steps need zoomSnap 0.25). */
export const MAP_ZOOM = 18.25;
export const MAP_STYLES: { id: MapStyle; name: string }[] = [
  { id: 'parchment', name: '📜 Parchment' },
  { id: 'night', name: '🌙 Night' },
  { id: 'plain', name: '🗺️ Plain' },
];

export class GameMap {
  map: L.Map;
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
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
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
  setSpawns(spawns: Spawn[], inRange: Set<string>, onClick: (sp: Spawn) => void): void {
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
      const lvl = Math.max(...sp.enemies.map((e) => e.level));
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
