/**
 * The data both map pages hand to the browser: the static pins, plus one pin
 * per region from the dataset, and the region names for "Tours in …" links.
 */
import {CATEGORIES, LABELS, PLACES, REGION_PINS, type Place} from '../../data/map-places';
import type {AreaLink} from '../cms';

export function mapPayload(areas: AreaLink[]) {
  const regionPlaces: Place[] = areas
    .filter((a) => REGION_PINS[a.slug])
    .map((a) => ({
      id: `region-${a.slug}`,
      theme: 'nz',
      category: 'region',
      name: a.name,
      sub: a.island === 'south' ? 'South Island' : 'North Island',
      lat: REGION_PINS[a.slug].lat,
      lon: REGION_PINS[a.slug].lon,
      blurb: a.brief ?? '',
      area: a.slug,
    }));

  const areaNames = Object.fromEntries(areas.map((a) => [a.slug, a.name]));
  const known = new Set(areas.map((a) => a.slug));
  // A pin may only link to a region page that exists in the dataset.
  const places = [...PLACES.map((p) => (p.area && !known.has(p.area) ? {...p, area: undefined} : p)), ...regionPlaces];

  return {categories: CATEGORIES, places, labels: LABELS, areaNames};
}

export type MapPayload = ReturnType<typeof mapPayload>;

/** JSON for an inline `<script type="application/json">`, safe against `</script>`. */
export const payloadJson = (areas: AreaLink[]) => JSON.stringify(mapPayload(areas)).replace(/</g, '\\u003c');
