/**
 * Client side of the /explore map.
 *
 * The map is not a web map in the usual sense: there is no Web Mercator and no
 * third-party tile server. `map-bake/` renders New Zealand once, in NZTM, into
 * two tile pyramids that share one pixel grid, and Leaflet shows them in its
 * "simple" CRS where one map unit at zoom MAX_NATIVE_ZOOM is one baked pixel.
 * Pins are projected with the same NZTM maths the bake used, so a pin sits on
 * the same pixel in both themes.
 */
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

import {HEIGHT, MAX_NATIVE_ZOOM, RES, WIDTH, toPixel} from '../../lib/map/grid';
import type {Place, ThemeId} from '../../data/map-places';
import type {MapPayload} from '../../lib/map/places';
import {chipsHtml, esc, niceDistance, popupHtml, svg} from './ui';

type Data = MapPayload;

const SCALE = 2 ** MAX_NATIVE_ZOOM;
const MAX_ZOOM = MAX_NATIVE_ZOOM + 2;
const THEMES: ThemeId[] = ['nz', 'me'];
const HASH: Record<ThemeId, string> = {nz: '#new-zealand', me: '#middle-earth'};

const toLatLng = (lat: number, lon: number) => {
  const [x, y] = toPixel(lat, lon);
  return L.latLng(-y / SCALE, x / SCALE);
};

const CANVAS = L.latLngBounds(L.latLng(-HEIGHT / SCALE, 0), L.latLng(0, WIDTH / SCALE));
/** Mainland NZ, North Cape to Stewart Island — the initial and "reset" view. */
const HOME = L.latLngBounds([
  toLatLng(-34.38, 172.68),
  toLatLng(-37.68, 178.55),
  toLatLng(-45.75, 166.45),
  toLatLng(-47.3, 167.7),
]);

export function mountExplorer(root: HTMLElement) {
  const data: Data = JSON.parse(root.querySelector<HTMLScriptElement>('[data-explorer-data]')!.textContent!);
  const mapEl = root.querySelector<HTMLElement>('[data-map]')!;
  const drawer = root.querySelector<HTMLElement>('[data-drawer]')!;
  const list = root.querySelector<HTMLElement>('[data-list]')!;
  const chips = root.querySelector<HTMLElement>('[data-chips]')!;
  const search = root.querySelector<HTMLInputElement>('[data-search]')!;
  const scaleBar = root.querySelector<HTMLElement>('[data-scale-bar]')!;
  const scaleText = root.querySelector<HTMLElement>('[data-scale-text]')!;
  const count = root.querySelector<HTMLElement>('[data-count]')!;

  let theme: ThemeId = location.hash === HASH.me ? 'me' : 'nz';
  const hidden: Record<ThemeId, Set<string>> = {nz: new Set(), me: new Set()};

  const map = L.map(mapEl, {
    crs: L.CRS.Simple,
    minZoom: 0,
    maxZoom: MAX_ZOOM,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 110,
    // maxBounds is set in pixels, per zoom — see updateBounds().
    maxBoundsViscosity: 0.85,
    zoomControl: false,
    attributionControl: false,
    keyboard: true,
  });

  // ── tiles: both themes stacked, the inactive one faded out ─────────────
  const tiles = {} as Record<ThemeId, L.TileLayer>;
  const ensureTiles = (t: ThemeId) => {
    if (tiles[t]) return;
    tiles[t] = L.tileLayer(`/map/${t}/{z}/{x}/{y}.webp`, {
      tileSize: 256,
      noWrap: true,
      bounds: CANVAS,
      minNativeZoom: 0,
      maxNativeZoom: MAX_NATIVE_ZOOM,
      maxZoom: MAX_ZOOM,
      keepBuffer: 3,
      className: `nzx-tiles nzx-tiles--${t}`,
    }).addTo(map);
  };

  // ── pins ───────────────────────────────────────────────────────────────
  const catOf = (t: ThemeId, id: string) => data.categories[t].find((c) => c.id === id)!;
  const markers = new Map<string, L.Marker>();
  const groups = {nz: L.layerGroup(), me: L.layerGroup()} as Record<ThemeId, L.LayerGroup>;
  const labelGroups = {nz: L.layerGroup(), me: L.layerGroup()} as Record<ThemeId, L.LayerGroup>;

  for (const p of data.places) {
    const cat = catOf(p.theme, p.category);
    const region = p.category === 'region';
    const icon = L.divIcon({
      className: `nzx-pin nzx-pin--${p.theme}${region ? ' nzx-pin--region' : ''}`,
      html: `<span class="nzx-pin__dot" data-cat="${esc(p.category)}">${region ? '' : svg(cat.icon)}</span><span class="nzx-pin__label">${esc(p.name)}</span>`,
      iconSize: region ? [14, 14] : [32, 32],
      iconAnchor: region ? [7, 7] : [16, 16],
      popupAnchor: [0, region ? -8 : -18],
    });
    const m = L.marker(toLatLng(p.lat, p.lon), {icon, title: p.name, riseOnHover: true, keyboard: true});
    m.bindPopup(popupHtml(p, cat, data.areaNames), {
      className: `nzx-popup nzx-popup--${p.theme}`,
      maxWidth: 300,
      minWidth: 240,
      autoPanPaddingTopLeft: L.point(24, 90),
      autoPanPaddingBottomRight: L.point(24, 60),
    });
    m.on('popupopen', () => setActive(p.id));
    m.on('popupclose', () => setActive(null));
    (m as L.Marker & {place: Place}).place = p;
    markers.set(p.id, m);
    groups[p.theme].addLayer(m);
  }

  for (const t of THEMES) {
    for (const lab of data.labels[t]) {
      const html = `<span class="nzx-label__in" style="--rot:${lab.rotate ?? 0}deg"><span class="nzx-label__text">${esc(lab.text)}</span>${
        lab.sub ? `<span class="nzx-label__sub">${esc(lab.sub)}</span>` : ''
      }</span>`;
      labelGroups[t].addLayer(
        L.marker(toLatLng(lab.lat, lab.lon), {
          icon: L.divIcon({className: `nzx-label nzx-label--${lab.kind} nzx-label--${t}`, html, iconSize: [0, 0]}),
          interactive: false,
          keyboard: false,
        }),
      );
    }
  }

  // ── list + filters ─────────────────────────────────────────────────────
  let active: string | null = null;
  function setActive(id: string | null) {
    active = id;
    markers.forEach((m, key) => m.getElement()?.classList.toggle('is-active', key === id));
    list.querySelectorAll<HTMLElement>('[data-place]').forEach((el) => el.classList.toggle('is-active', el.dataset.place === id));
  }

  const visiblePlaces = () => data.places.filter((p) => p.theme === theme && !hidden[theme].has(p.category));

  function renderChips() {
    chips.innerHTML = chipsHtml(data.categories[theme], data.places.filter((p) => p.theme === theme), hidden[theme]);
  }

  function renderList() {
    const q = search.value.trim().toLowerCase();
    const shown = visiblePlaces().filter((p) => !q || `${p.name} ${p.sub ?? ''}`.toLowerCase().includes(q));
    count.textContent = String(visiblePlaces().length);
    list.innerHTML =
      data.categories[theme]
        .map((c) => {
          const items = shown.filter((p) => p.category === c.id);
          if (!items.length) return '';
          return `<section class="nzx-list__group"><h3 class="nzx-list__heading">${esc(c.plural)}</h3><ul>${items
            .map(
              (p) => `<li><button type="button" class="nzx-item" data-place="${p.id}" data-cat="${c.id}">
                <span class="nzx-item__dot">${svg(c.icon)}</span>
                <span class="nzx-item__text"><span class="nzx-item__name">${esc(p.name)}</span>${
                  p.sub ? `<span class="nzx-item__sub">${esc(p.sub)}</span>` : ''
                }</span>${p.facts?.length ? `<span class="nzx-item__fact">${esc(p.facts[0])}</span>` : ''}</button></li>`,
            )
            .join('')}</ul></section>`;
        })
        .join('') || '<p class="nzx-list__empty">No places match.</p>';
    if (active) setActive(active);
  }

  function applyFilters() {
    for (const [, m] of markers) {
      const p = (m as L.Marker & {place: Place}).place;
      const show = p.theme === theme && !hidden[theme].has(p.category);
      if (show && !groups[theme].hasLayer(m)) groups[theme].addLayer(m);
      if (!show && p.theme === theme && groups[theme].hasLayer(m)) groups[theme].removeLayer(m);
    }
    renderList();
  }

  chips.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.nzx-chip');
    if (!btn) return;
    const id = btn.dataset.cat!;
    if (hidden[theme].has(id)) hidden[theme].delete(id);
    else hidden[theme].add(id);
    btn.setAttribute('aria-pressed', String(!hidden[theme].has(id)));
    applyFilters();
  });
  search.addEventListener('input', renderList);

  /** Width of the drawer when it is open beside the map (not over it as a bottom sheet). */
  const drawerSide = () =>
    root.classList.contains('is-drawer-open') && window.matchMedia('(min-width: 761px)').matches ? drawer.offsetWidth : 0;

  const focusPlace = (id: string) => {
    const m = markers.get(id);
    if (!m) return;
    const target = Math.max(map.getZoom(), 3.5);
    // Centre the place in the part of the map the drawer does not cover.
    const pt = map.project(m.getLatLng(), target).add([drawerSide() / 2, 0]);
    map.flyTo(map.unproject(pt, target), target, {duration: 0.9});
    map.once('moveend', () => m.openPopup());
    if (window.matchMedia('(max-width: 760px)').matches) setDrawer(false);
  };
  list.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-place]');
    if (btn) focusPlace(btn.dataset.place!);
  });
  list.addEventListener('mouseover', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-place]');
    markers.forEach((m, key) => m.getElement()?.classList.toggle('is-hover', key === btn?.dataset.place));
  });
  list.addEventListener('mouseleave', () => markers.forEach((m) => m.getElement()?.classList.remove('is-hover')));

  // ── drawer ─────────────────────────────────────────────────────────────
  const toggles = root.querySelectorAll<HTMLButtonElement>('[data-drawer-toggle]');
  let ready = false;
  function setDrawer(open: boolean) {
    const before = drawerSide();
    root.classList.toggle('is-drawer-open', open);
    drawer.setAttribute('aria-hidden', String(!open));
    drawer.inert = !open;
    toggles.forEach((b) => b.setAttribute('aria-expanded', String(open)));
    if (!ready) return;
    // Slide the view with the drawer so what was in the middle stays in the
    // middle of the part still visible, rather than disappearing under it.
    const shift = (drawerSide() - before) / 2;
    updateBounds();
    if (shift) map.panBy([shift, 0], {duration: 0.45, easeLinearity: 0.4});
  }

  /**
   * Pan limits, in screen pixels rather than map units: the canvas may be
   * dragged until a generous margin of it has gone past any edge — more on the
   * right while the drawer covers that side — at every zoom. A fixed
   * latitude/longitude padding is far too tight zoomed out and far too loose
   * zoomed in.
   */
  function updateBounds() {
    const size = map.getSize();
    const unit = 2 ** map.getZoom(); // CRS.Simple: screen px per map unit
    const padX = (size.x * 0.45) / unit;
    const padRight = padX + drawerSide() / unit;
    const padY = (size.y * 0.4) / unit;
    map.setMaxBounds(
      L.latLngBounds(
        L.latLng(CANVAS.getSouth() - padY, CANVAS.getWest() - padX),
        L.latLng(CANVAS.getNorth() + padY, CANVAS.getEast() + padRight),
      ),
    );
  }

  // ── wheel: scroll the page, Ctrl/⌘ + wheel zooms the map ───────────────
  const stage = root.querySelector<HTMLElement>('.nzx-stage')!;
  const hint = root.querySelector<HTMLElement>('[data-wheel-hint]')!;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  hint.querySelector('[data-key]')!.textContent = isMac ? '⌘' : 'Ctrl';
  let hintTimer = 0;
  stage.addEventListener(
    'wheel',
    (e) => {
      // Trackpad pinch arrives as a wheel event with ctrlKey set, so pinch
      // zoom keeps working with no key held.
      if (e.ctrlKey || e.metaKey) {
        hint.classList.remove('is-visible');
        return;
      }
      if (!mapEl.contains(e.target as Node)) return; // the drawer's list scrolls as normal
      // Captured on the stage, so it never reaches Leaflet: the page scrolls.
      e.stopPropagation();
      hint.classList.add('is-visible');
      window.clearTimeout(hintTimer);
      hintTimer = window.setTimeout(() => hint.classList.remove('is-visible'), 1400);
    },
    {capture: true, passive: true},
  );
  toggles.forEach((b) => b.addEventListener('click', () => setDrawer(!root.classList.contains('is-drawer-open'))));

  // ── theme ──────────────────────────────────────────────────────────────
  const tabs = root.querySelectorAll<HTMLButtonElement>('[data-theme-tab]');
  function setTheme(next: ThemeId, opts: {initial?: boolean} = {}) {
    theme = next;
    root.dataset.theme = next;
    ensureTiles(next);
    tabs.forEach((t) => {
      const on = t.dataset.themeTab === next;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    for (const t of THEMES) {
      if (t === next) {
        groups[t].addTo(map);
        labelGroups[t].addTo(map);
      } else {
        groups[t].remove();
        labelGroups[t].remove();
      }
    }
    map.closePopup();
    search.value = '';
    renderChips();
    applyFilters();
    if (!opts.initial) history.replaceState(null, '', HASH[next]);
  }
  tabs.forEach((t) => {
    t.addEventListener('click', () => setTheme(t.dataset.themeTab as ThemeId));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const other = THEMES.find((x) => x !== theme)!;
      setTheme(other);
      root.querySelector<HTMLButtonElement>(`[data-theme-tab="${other}"]`)!.focus();
    });
  });

  // ── zoom-dependent styling, scale bar ──────────────────────────────────
  function onZoom() {
    const z = map.getZoom();
    mapEl.style.setProperty('--zs', String(2 ** (z - 2)));
    mapEl.dataset.zoom = z < 1.75 ? 'far' : z < 3 ? 'mid' : 'near';
    // metres per CSS pixel at this zoom
    const mpp = RES * 2 ** (MAX_NATIVE_ZOOM - z);
    const metres = niceDistance(mpp * 110);
    scaleBar.style.width = `${metres / mpp}px`;
    scaleText.textContent = metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;
  }
  map.on('zoomend', () => {
    onZoom();
    updateBounds();
  });
  map.on('resize', updateBounds);

  // ── controls ───────────────────────────────────────────────────────────
  const fitHome = (animate = true) => {
    map.fitBounds(HOME, {
      paddingTopLeft: L.point(24, 76),
      paddingBottomRight: L.point(drawerSide() + 24, 40),
      animate,
    });
  };
  root.querySelector('[data-zoom-in]')!.addEventListener('click', () => map.zoomIn());
  root.querySelector('[data-zoom-out]')!.addEventListener('click', () => map.zoomOut());
  root.querySelector('[data-zoom-home]')!.addEventListener('click', () => fitHome());

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root.classList.contains('is-drawer-open') && drawer.contains(document.activeElement)) {
      setDrawer(false);
    }
  });

  // "Show on map" buttons outside the stage (the regions list).
  document.querySelectorAll<HTMLButtonElement>('[data-show-region]').forEach((b) =>
    b.addEventListener('click', () => {
      if (theme !== 'nz') setTheme('nz');
      hidden.nz.delete('region');
      renderChips();
      applyFilters();
      root.scrollIntoView({behavior: 'smooth', block: 'start'});
      window.setTimeout(() => focusPlace(`region-${b.dataset.showRegion}`), 450);
    }),
  );

  // ── go ─────────────────────────────────────────────────────────────────
  setDrawer(window.matchMedia('(min-width: 1100px)').matches);
  setTheme(theme, {initial: true});
  fitHome(false);
  map.setMinZoom(Math.max(0, map.getBoundsZoom(CANVAS, false) - 0.5));
  onZoom();
  updateBounds();
  ready = true;
  // The other theme's tiles warm up in the background once the first has painted.
  tiles[theme].once('load', () => window.setTimeout(() => ensureTiles(theme === 'nz' ? 'me' : 'nz'), 600));
  window.addEventListener('hashchange', () => {
    const t = location.hash === HASH.me ? 'me' : location.hash === HASH.nz ? 'nz' : null;
    if (t && t !== theme) setTheme(t, {initial: true});
  });
}
