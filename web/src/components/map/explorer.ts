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
import type {Category, MapLabel, Place, ThemeId} from '../../data/map-places';

type Data = {
  categories: Record<ThemeId, Category[]>;
  places: Place[];
  labels: Record<ThemeId, MapLabel[]>;
  areaNames: Record<string, string>;
};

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

const ICONS: Record<Category['icon'], string> = {
  boot: '<path d="M4.5 1.8h4.2l.9 4.6 3.6 2.2c.8.5 1.3 1.3 1.3 2.2v1.7H2.2V9.3l1.7-1.1z" fill="currentColor"/><path d="M2.2 12.5h12.3v1.7H2.2z" fill="currentColor" opacity=".55"/>',
  peak: '<path d="M.8 14 6.2 4.2l2.4 4 1.5-2.4L15.2 14z" fill="currentColor"/><path d="m6.2 4.2 1.6 2.7-1.1.6-.9-.9-.9.9-.8-.5z" fill="#fff" opacity=".9"/>',
  star: '<path d="m8 1.4 1.9 4.2 4.6.5-3.4 3.1 1 4.5L8 11.4l-4.1 2.3 1-4.5L1.5 6.1l4.6-.5z" fill="currentColor"/>',
  region: '<circle cx="8" cy="8" r="3.4" fill="currentColor"/>',
  ring: '<circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="2.4"/>',
  clapper: '<path d="M2 6.4h12v7.2H2z" fill="currentColor"/><path d="m1.7 3.6 11.6-1.9.4 2.6-11.6 1.9z" fill="currentColor" opacity=".75"/>',
  eye: '<path d="M.9 8S3.8 3.2 8 3.2 15.1 8 15.1 8 12.2 12.8 8 12.8.9 8 .9 8z" fill="currentColor"/><ellipse cx="8" cy="8" rx="1.1" ry="3.2" fill="#1b0f08"/>',
};
const svg = (icon: Category['icon']) =>
  `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${ICONS[icon]}</svg>`;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]!);

function niceDistance(maxMetres: number) {
  const pow = 10 ** Math.floor(Math.log10(maxMetres));
  for (const m of [5, 2, 1]) if (m * pow <= maxMetres) return m * pow;
  return pow;
}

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
    maxBounds: CANVAS.pad(0.08),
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

  const popupHtml = (p: Place) => {
    const cat = catOf(p.theme, p.category);
    const facts = (p.facts ?? []).map((f) => `<li>${esc(f)}</li>`).join('');
    const area = p.area && data.areaNames[p.area];
    const link =
      p.category === 'region'
        ? `<a class="nzx-pop__link" href="/area/${esc(p.area!)}">Explore the region <span aria-hidden="true">→</span></a>`
        : area
          ? `<a class="nzx-pop__link" href="/area/${esc(p.area!)}">Tours in ${esc(area)} <span aria-hidden="true">→</span></a>`
          : '';
    return `<article class="nzx-pop" data-cat="${esc(p.category)}">
      <p class="nzx-pop__cat"><span class="nzx-pop__glyph">${svg(cat.icon)}</span>${esc(cat.label)}</p>
      <h3 class="nzx-pop__title">${esc(p.name)}</h3>
      ${p.sub ? `<p class="nzx-pop__sub">${esc(p.sub)}</p>` : ''}
      ${facts ? `<ul class="nzx-pop__facts">${facts}</ul>` : ''}
      ${p.blurb ? `<p class="nzx-pop__blurb">${esc(p.blurb)}</p>` : ''}
      ${link}
    </article>`;
  };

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
    m.bindPopup(popupHtml(p), {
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
    chips.innerHTML = data.categories[theme]
      .map((c) => {
        const n = data.places.filter((p) => p.theme === theme && p.category === c.id).length;
        if (!n) return '';
        const on = !hidden[theme].has(c.id);
        return `<button type="button" class="nzx-chip" data-cat="${c.id}" aria-pressed="${on}">
          <span class="nzx-chip__dot">${svg(c.icon)}</span>${esc(c.plural)}<span class="nzx-chip__n">${n}</span></button>`;
      })
      .join('');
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

  const focusPlace = (id: string) => {
    const m = markers.get(id);
    if (!m) return;
    const target = Math.max(map.getZoom(), 3.5);
    map.flyTo(m.getLatLng(), target, {duration: 0.9});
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
  function setDrawer(open: boolean) {
    root.classList.toggle('is-drawer-open', open);
    drawer.setAttribute('aria-hidden', String(!open));
    drawer.inert = !open;
    toggles.forEach((b) => b.setAttribute('aria-expanded', String(open)));
  }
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
  map.on('zoomend', onZoom);

  // ── controls ───────────────────────────────────────────────────────────
  const fitHome = (animate = true) => {
    const open = root.classList.contains('is-drawer-open') && window.matchMedia('(min-width: 761px)').matches;
    map.fitBounds(HOME, {
      paddingTopLeft: L.point(24, 76),
      paddingBottomRight: L.point(open ? drawer.offsetWidth + 24 : 24, 40),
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
  map.setMinZoom(Math.max(0, map.getBoundsZoom(CANVAS, false) - 0.25));
  onZoom();
  // The other theme's tiles warm up in the background once the first has painted.
  tiles[theme].once('load', () => window.setTimeout(() => ensureTiles(theme === 'nz' ? 'me' : 'nz'), 600));
  window.addEventListener('hashchange', () => {
    const t = location.hash === HASH.me ? 'me' : location.hash === HASH.nz ? 'nz' : null;
    if (t && t !== theme) setTheme(t, {initial: true});
  });
}
