/**
 * The ported `/map` page body, with its hero and region lists cut out and a
 * `<!--wf:slot-->` marker in their place — the shell the map pages render into.
 *
 * Built on `/map` so the explorer pages keep the site's head, nav, subscribe
 * band, footer and scripts byte-for-byte. Fails loudly if the ported markup
 * moves, rather than rendering a page with two heroes or none.
 */
import {bodyFor} from '../ported';

export const MAP_SOURCE = 'map';

const HERO = '<div data-ix="move-down-on-load" class="hero-medium map-of-nz">';
const SUBSCRIBE = '<div class="subscribe">';
// The old page's SVGInjector loader and call targeted the image map that is gone.
const SVG_INJECTOR = /<!-- https:\/\/github\.com\/iconic\/SVGInjector -->[\s\S]*?SVGInjector\(\$\("#map2"\)\);[\s\S]*?<\/script>/;

export function mapPageBody(): string {
  const html = bodyFor(MAP_SOURCE);
  const a = html.indexOf(HERO);
  const b = html.indexOf(SUBSCRIBE, a);
  if (a < 0 || b < 0) throw new Error(`map page: ${a < 0 ? 'hero' : 'subscribe band'} not found in main.${MAP_SOURCE}.html`);
  if (!SVG_INJECTOR.test(html)) throw new Error(`map page: SVGInjector block not found in main.${MAP_SOURCE}.html`);
  return (html.slice(0, a) + '<!--wf:slot-->\n    ' + html.slice(b)).replace(SVG_INJECTOR, '');
}
