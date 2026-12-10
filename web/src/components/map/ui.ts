/** Markup shared by the Leaflet map (explorer.ts) and the WebGL map (terrain3d.ts). */
import type {Category, Place} from '../../data/map-places';

const ICONS: Record<Category['icon'], string> = {
  boot: '<path d="M4.5 1.8h4.2l.9 4.6 3.6 2.2c.8.5 1.3 1.3 1.3 2.2v1.7H2.2V9.3l1.7-1.1z" fill="currentColor"/><path d="M2.2 12.5h12.3v1.7H2.2z" fill="currentColor" opacity=".55"/>',
  peak: '<path d="M.8 14 6.2 4.2l2.4 4 1.5-2.4L15.2 14z" fill="currentColor"/><path d="m6.2 4.2 1.6 2.7-1.1.6-.9-.9-.9.9-.8-.5z" fill="#fff" opacity=".9"/>',
  star: '<path d="m8 1.4 1.9 4.2 4.6.5-3.4 3.1 1 4.5L8 11.4l-4.1 2.3 1-4.5L1.5 6.1l4.6-.5z" fill="currentColor"/>',
  region: '<circle cx="8" cy="8" r="3.4" fill="currentColor"/>',
  ring: '<circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="2.4"/>',
  clapper: '<path d="M2 6.4h12v7.2H2z" fill="currentColor"/><path d="m1.7 3.6 11.6-1.9.4 2.6-11.6 1.9z" fill="currentColor" opacity=".75"/>',
  eye: '<path d="M.9 8S3.8 3.2 8 3.2 15.1 8 15.1 8 12.2 12.8 8 12.8.9 8 .9 8z" fill="currentColor"/><ellipse cx="8" cy="8" rx="1.1" ry="3.2" fill="#1b0f08"/>',
};

export const svg = (icon: Category['icon']) =>
  `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${ICONS[icon]}</svg>`;

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]!);

/** The card shown when a pin is opened. */
export function popupHtml(p: Place, cat: Category, areaNames: Record<string, string>) {
  const facts = (p.facts ?? []).map((f) => `<li>${esc(f)}</li>`).join('');
  const area = p.area && areaNames[p.area];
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
}

/** The chip row for one theme's categories. */
export function chipsHtml(categories: Category[], places: Place[], hidden: Set<string>) {
  return categories
    .map((c) => {
      const n = places.filter((p) => p.category === c.id).length;
      if (!n) return '';
      const on = !hidden.has(c.id);
      return `<button type="button" class="nzx-chip" data-cat="${c.id}" aria-pressed="${on}">
        <span class="nzx-chip__dot">${svg(c.icon)}</span>${esc(c.plural)}<span class="nzx-chip__n">${n}</span></button>`;
    })
    .join('');
}

/** "50 km", "200 m": the largest round distance not over `maxMetres`. */
export function niceDistance(maxMetres: number) {
  const pow = 10 ** Math.floor(Math.log10(maxMetres));
  for (const m of [5, 2, 1]) if (m * pow <= maxMetres) return m * pow;
  return pow;
}
