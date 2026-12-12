import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { PLACES } from '../data/places';
import type { Poi } from '../types';

export class GameMap {
  map: L.Map;
  private player: L.Marker;
  private range: L.Circle;
  private poiLayer = L.layerGroup();
  private follow = true;

  constructor(el: HTMLElement, onMapClick: (lat: number, lon: number) => void, onPoiClick: (p: Poi) => void) {
    this.onPoiClick = onPoiClick;
    this.map = L.map(el, { zoomControl: false, attributionControl: true }).setView([45.4642, 9.19], 17);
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
    this.poiLayer.addTo(this.map);
    this.map.on('click', (e: L.LeafletMouseEvent) => onMapClick(e.latlng.lat, e.latlng.lng));
    this.map.on('dragstart', () => (this.follow = false));
  }

  private onPoiClick: (p: Poi) => void;

  setPlayer(lat: number, lon: number): void {
    const first = !this.map.hasLayer(this.player);
    this.player.setLatLng([lat, lon]);
    this.range.setLatLng([lat, lon]);
    if (first) {
      this.player.addTo(this.map);
      this.range.addTo(this.map);
      this.map.setView([lat, lon], 17);
    } else if (this.follow) {
      this.map.panTo([lat, lon], { animate: true });
    }
  }

  recenter(): void {
    this.follow = true;
    const ll = this.player.getLatLng();
    if (ll.lat !== 0 || ll.lng !== 0) this.map.setView(ll, Math.max(this.map.getZoom(), 16));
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
      if (p.type === 'hostile') {
        L.circle([p.lat, p.lon], { radius: def.radius, color: '#d33', weight: 1, fillOpacity: 0.07, interactive: false }).addTo(this.poiLayer);
      }
    }
  }
}
