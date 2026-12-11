/**
 * Shaders for the live map (/explore3).
 *
 * As at /explore2, no photograph is sampled: the terrain is drawn from
 * elevation and land-cover DATA (map-bake/export_live.py). What changes:
 *
 *  - The terrain is a set of 64 km chunks at five levels of detail, down to
 *    one vertex per 250 m near the camera, so ridges stand up in 3D instead
 *    of only being shaded.
 *  - Relief is drawn harder: a fine-scale slope boost, cast shadows, baked
 *    sky visibility and cool sky-lit shadows against a warm sun.
 *  - No veil. Haze only starts beyond what you are looking at, colour is
 *    graded with a filmic curve instead of being lifted toward grey, and
 *    every colour constant is converted from sRGB exactly once.
 *  - The sea never ends. One water function is shared by the terrain and an
 *    endless ocean plane; past the data its depth eases into the abyss, so
 *    there is no edge to find.
 *
 * World units are kilometres; north is -Z, east is +X. Texture v runs south
 * to north (row 0 is the southern edge).
 */

/**
 * Noise, and the terrain's fine relief: ridges and gullies below the 250 m
 * heightmap, strongest on mountains, absent on flats and at the coast. The
 * vertex shader displaces the mesh by it and the fragment shader lights it,
 * so both must use this one function.
 */
const noise = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}
// Metres of relief to add at world km wp, on ground at height h.
float fineRelief(vec2 wp, float h) {
  float rug = 0.18 + 0.82 * smoothstep(150.0, 1300.0, h);
  float s = 0.0;
  float a = 0.5;
  vec2 p = wp * 1.4;
  for (int i = 0; i < 4; i++) {
    float r = 1.0 - abs(vnoise(p) * 2.0 - 1.0); // ridged: sharp crests, soft gullies
    s += a * r * r;
    p = p * 2.1 + vec2(5.3, 1.7);
    a *= 0.5;
  }
  return (s - 0.33) * 110.0 * rug * smoothstep(4.0, 40.0, h);
}
`;

/** GLSL shared by every surface: noise, colour, the sea, haze, grading. */
const common = /* glsl */ `
${noise}
uniform sampler2D uHeight;    // metres, half float, full mip chain
uniform vec2 uSize;           // map size in km
uniform vec2 uTexel;          // 1 / heightmap size
uniform float uCell;          // metres per heightmap texel
uniform vec3 uSun;            // unit vector toward the sun
uniform float uTheme;         // 0 New Zealand .. 1 Middle-earth
uniform float uTime;
uniform float uFogStart;      // km from the camera where haze begins
uniform vec3 uHorizon;        // sRGB
uniform vec3 uZenith;         // sRGB

vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }

vec2 worldToUv(vec2 xz) { return vec2(xz.x / uSize.x + 0.5, 0.5 - xz.y / uSize.y); }

// 0 inside the data, rising to 1 over its last 30 km and beyond it.
float edgeBlend(vec2 uv) {
  vec2 km = min(uv, 1.0 - uv) * uSize;
  return 1.0 - smoothstep(0.0, 30.0, min(km.x, km.y));
}

// Seafloor depth (metres, positive down) that continues past the data: the
// map's own bathymetry, heavily smoothed at its border and easing into the
// abyss over a few hundred kilometres. Both the terrain and the endless
// ocean call this, so they agree exactly where they meet.
float farDepth(vec2 uv) {
  float edge = textureLod(uHeight, clamp(uv, 0.0, 1.0), 6.0).r;
  vec2 out2 = max(max(-uv, uv - 1.0), 0.0) * uSize;
  float away = length(out2);
  return mix(max(-edge, 200.0), 4800.0, smoothstep(0.0, 450.0, away));
}

vec3 skyDome(vec3 dir) {
  float t = pow(clamp(dir.y, 0.0, 1.0), 0.45);
  return mix(lin(uHorizon), lin(uZenith), t);
}

vec3 skyColour(vec3 dir) {
  vec3 c = skyDome(dir);
  // A warm glow around the sun.
  float s = max(dot(dir, uSun), 0.0);
  c += vec3(1.0, 0.82, 0.6) * (pow(s, 12.0) * 0.35 + pow(s, 400.0) * 3.0);
  return c;
}

// ── water ────────────────────────────────────────────────────────────────
vec3 seaBody(float depth) {
  vec3 c = vec3(0.30, 0.78, 0.74);
  c = mix(c, vec3(0.12, 0.64, 0.70), smoothstep(0.0, 8.0, depth));
  c = mix(c, vec3(0.05, 0.48, 0.64), smoothstep(8.0, 40.0, depth));
  c = mix(c, vec3(0.03, 0.36, 0.58), smoothstep(40.0, 120.0, depth));
  c = mix(c, vec3(0.02, 0.24, 0.48), smoothstep(120.0, 500.0, depth));
  c = mix(c, vec3(0.012, 0.15, 0.38), smoothstep(500.0, 1800.0, depth));
  c = mix(c, vec3(0.008, 0.09, 0.27), smoothstep(1800.0, 4800.0, depth));
  return lin(c);
}

vec3 waveNormal(vec2 wp, float dist) {
  // Wave detail fades with distance so the far sea does not sparkle.
  // Each octave fades before it is small enough on screen to alias.
  float k1 = 1.0 - smoothstep(15.0, 160.0, dist);
  float k2 = 1.0 - smoothstep(3.0, 30.0, dist);
  vec2 q = wp * 6.0 + vec2(uTime * 0.11, uTime * 0.07);
  vec2 q2 = wp * 23.0 - vec2(uTime * 0.21, uTime * 0.16);
  float a = (vnoise(q) - 0.5) * 0.18 * k1 + (vnoise(q2) - 0.5) * 0.09 * k2;
  float b = (vnoise(q + 9.3) - 0.5) * 0.18 * k1 + (vnoise(q2 + 4.1) - 0.5) * 0.09 * k2;
  return normalize(vec3(a, 1.0, b));
}

// Lit water over a body colour. glacial: 0 clear .. 1 milky blue (lakes).
vec3 shadeWater(vec3 body, vec2 wp, vec3 world, float shadow) {
  vec3 V = normalize(cameraPosition - world);
  float dist = length(cameraPosition - world);
  vec3 n = waveNormal(wp, dist);
  float sunUp = max(uSun.y, 0.0);
  vec3 lit = body * (0.35 + 1.9 * sunUp * (0.55 + 0.45 * shadow));
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
  vec3 R = reflect(-V, n);
  R.y = abs(R.y);
  // Reflect the sky without the sun's disc: the far sea is near-mirror flat,
  // and a mirrored sun reads as a grey blot. Sun glitter comes from the
  // waves instead, and only where they are drawn.
  vec3 c = mix(lit, skyDome(R), fres * 0.7);
  float k = 1.0 - smoothstep(3.0, 25.0, dist);
  float glint = pow(max(dot(R, uSun), 0.0), 400.0) * 8.0 * k;
  c += vec3(1.0, 0.93, 0.8) * glint * shadow;
  return c;
}

// The parchment sea of the Middle-earth theme.
vec3 paperColour(vec2 wp) {
  vec3 paper = vec3(0.925, 0.865, 0.735);
  paper *= 0.9 + 0.12 * fbm(wp * 0.012) + 0.035 * (vnoise(wp * 3.0) - 0.5);
  return paper;
}

// ── haze + grading ─────────────────────────────────────────────────────
vec3 aerial(vec3 c, vec3 world) {
  vec3 d = world - cameraPosition;
  float dist = length(d);
  float k = 1.0 - exp(-max(dist - uFogStart, 0.0) / 2600.0);
  vec3 dir = d / max(dist, 1e-3);
  vec3 flatDir = normalize(vec3(dir.x, 0.0, dir.z) + vec3(1e-4, 0.03, 1e-4));
  vec3 haze = mix(skyColour(flatDir), lin(vec3(0.21, 0.14, 0.07)), uTheme);
  return mix(c, haze, clamp(k, 0.0, 1.0));
}

// ACES filmic (Narkowicz fit): deep shadows, saturated midtones, soft
// highlights. Only the natural-colour theme; parchment keeps its colours.
vec3 grade(vec3 c) {
  vec3 x = c * 0.95;
  vec3 aces = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  return mix(aces, c, uTheme);
}
`;

export const terrainVertex = /* glsl */ `
${noise}
uniform sampler2D uHeight;
uniform vec2 uSize;
uniform float uExag;
attribute float aSkirt;   // km to drop this vertex (edge skirts hide LOD cracks)
attribute float aLod;     // log2(vertex spacing / heightmap cell): -1 is finer than the data

varying vec2 vUv;
varying vec3 vWorld;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec2 uv = vec2(world.x / uSize.x + 0.5, 0.5 - world.z / uSize.y);
  vUv = uv;
  float h = textureLod(uHeight, uv, max(aLod, 0.0)).r;
  // Fine relief stands up in the geometry where the mesh is dense enough.
  if (h > 0.0) h += fineRelief(world.xz, h) * (1.0 - smoothstep(0.0, 1.5, aLod));
  world.y = max(h, 0.0) * uExag * 0.001 - aSkirt * (0.4 + 0.25 * uExag);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const terrainFragment = /* glsl */ `
${common}
uniform sampler2D uCover;     // R lake, G forest, B river, A sky visibility
uniform sampler2D uExtra;     // R dryness, G coast distance, B ice / glacial
uniform float uExag;

varying vec2 vUv;
varying vec3 vWorld;

// Height gradient (metres per metre) at a filtered level: texels further
// apart at coarser mips, so distant slopes are smooth instead of shimmering.
vec2 slopeAt(vec2 uv, float lod) {
  float s = exp2(lod);
  vec2 t = uTexel * s;
  float hl = textureLod(uHeight, uv - vec2(t.x, 0.0), lod).r;
  float hr = textureLod(uHeight, uv + vec2(t.x, 0.0), lod).r;
  float hs = textureLod(uHeight, uv - vec2(0.0, t.y), lod).r;
  float hn = textureLod(uHeight, uv + vec2(0.0, t.y), lod).r;
  float d = 2.0 * uCell * s;
  // x grows east; world +z is south while v grows north.
  return vec2(hr - hl, hs - hn) / d;
}

vec3 normalFrom(vec2 g, float e) { return normalize(vec3(-g.x * e, 1.0, -g.y * e)); }

// Soft cast shadow, marched toward the sun through the heightmap.
float sunShadow(vec2 uv, float h0, float lod) {
  if (uSun.y <= 0.01) return 0.0;
  vec2 dir = normalize(vec2(uSun.x, -uSun.z));
  float tanAlt = uSun.y / max(length(uSun.xz), 1e-4);
  float start = max(h0, 0.0) * uExag + 8.0 * uExag;
  float res = 1.0;
  float dist = uCell * 1.2 * exp2(lod);
  for (int i = 0; i < 30; i++) {
    vec2 p = uv + dir * (dist / uCell) * uTexel;
    if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) break;
    float level = lod + float(i) * 0.13;
    float terrain = max(textureLod(uHeight, p, level).r, 0.0) * uExag;
    float ray = start + dist * tanAlt;
    res = min(res, 7.0 * (ray - terrain) / dist);
    if (res < -0.2) break;
    dist *= 1.17;
  }
  return smoothstep(0.0, 1.0, clamp(res, 0.0, 1.0));
}

// ── New Zealand ─────────────────────────────────────────────────────────
vec3 shadeNZ(float h, vec4 cover, vec3 extra, float landA, float lakeA, float lod, float dist) {
  vec2 wp = vWorld.xz;
  float n1 = fbm(wp * 0.25);
  float n2 = fbm(wp * 2.2);
  float n3 = vnoise(wp * 9.0);

  vec2 g = slopeAt(vUv, lod);
  vec2 gBroad = slopeAt(vUv, lod + 3.0);
  // The fine relief the vertex shader raised (see fineRelief), as a slope:
  // lit per pixel, even where the mesh is too coarse to raise it.
  float fr = (1.0 - smoothstep(30.0, 260.0, dist)) * step(0.0, h);
  vec2 gr = vec2(0.0);
  if (fr > 0.0) {
    float de = 0.03; // km
    gr = vec2(fineRelief(wp + vec2(de, 0.0), h) - fineRelief(wp - vec2(de, 0.0), h),
              fineRelief(wp + vec2(0.0, de), h) - fineRelief(wp - vec2(0.0, de), h)) / (2.0 * de * 1000.0) * fr;
  }
  // Crags too steep to hold snow break through as rock.
  float slope = degrees(atan(length(g + gr * 1.6)));
  vec3 nTrue = normalFrom(g, 1.0);
  float northFacing = -nTrue.z / max(length(nTrue.xz), 1e-4);

  // Land cover, from the ground up. Soft scores, mixed, never hard patches.
  vec3 pasture = mix(vec3(0.36, 0.52, 0.17), vec3(0.47, 0.60, 0.22), n2);
  pasture = mix(pasture, vec3(0.30, 0.46, 0.16), smoothstep(0.55, 0.8, n3) * 0.4);
  vec3 dryGrass = mix(vec3(0.76, 0.66, 0.40), vec3(0.66, 0.58, 0.36), n2);
  vec3 bush = mix(vec3(0.11, 0.26, 0.09), vec3(0.17, 0.34, 0.12), n2 * 0.7 + n3 * 0.3);
  vec3 tussock = mix(vec3(0.72, 0.60, 0.36), vec3(0.60, 0.52, 0.33), n1);
  vec3 rock = mix(vec3(0.50, 0.48, 0.45), vec3(0.64, 0.62, 0.58), n2);
  vec3 snowC = vec3(0.97, 0.98, 1.0);

  float dryness = smoothstep(0.1, 0.7, extra.r + (n1 - 0.5) * 0.35);
  vec3 c = mix(pasture, dryGrass, dryness);
  float alpine = smoothstep(950.0, 1450.0, h + (n1 - 0.5) * 320.0);
  c = mix(c, tussock, alpine * 0.9);
  float forest = smoothstep(0.12, 0.55, cover.g + (n2 - 0.5) * 0.22) * (1.0 - alpine * 0.8);
  c = mix(c, bush, forest);
  float rocky = max(smoothstep(32.0, 48.0, slope) * smoothstep(250.0, 1100.0, h),
                    smoothstep(1650.0, 2250.0, h + (n1 - 0.5) * 420.0));
  c = mix(c, rock, rocky);
  float snowLine = 2150.0 + 260.0 * northFacing + (n1 - 0.5) * 380.0;
  float snow = smoothstep(snowLine - 150.0, snowLine + 250.0, h) * (1.0 - smoothstep(44.0, 60.0, slope));
  snow = max(snow, smoothstep(0.2, 0.65, extra.b) * (1.0 - lakeA));
  c = mix(c, snowC, snow);
  // Beaches and river flats: a pale rim just above the tide.
  float beach = (1.0 - smoothstep(1.5, 9.0, h)) * (1.0 - forest) * smoothstep(0.0, 1.0, landA);
  c = mix(c, vec3(0.88, 0.82, 0.66), beach * 0.75);
  // Braided rivers: grey-blue gravel and water.
  c = mix(c, vec3(0.50, 0.62, 0.64), smoothstep(0.3, 0.8, cover.b) * 0.75);
  vec3 albedo = lin(c);

  // Lighting. The fine-scale slope is boosted against the broad trend, so
  // ridges and gullies read at any relief setting.
  vec2 gLit = g + (g - gBroad) * 0.7 + gr;
  vec3 n = normalFrom(gLit, uExag);
  // Ground texture below the heightmap's resolution, as a normal tilt; fades
  // out with distance before it can alias.
  float near = 1.0 - smoothstep(20.0, 160.0, dist);
  float e = 0.05;
  vec2 q = wp * 8.0;
  vec2 gd = vec2(fbm(q + vec2(e, 0.0)) - fbm(q - vec2(e, 0.0)), fbm(q + vec2(0.0, e)) - fbm(q - vec2(0.0, e)));
  n = normalize(n + vec3(gd.x, 0.0, gd.y) * near * (0.25 + 1.0 * rocky) * (1.0 - snow * 0.6));

  float diffuse = max(dot(n, uSun), 0.0);
  float shadow = sunShadow(vUv, h, lod);
  float skyVis = mix(0.55, 1.0, cover.a);
  float lo = textureLod(uHeight, vUv, lod + 3.5).r;
  float cavity = clamp(1.0 + (h - lo) / 1400.0, 0.6, 1.12);
  vec3 sunLight = vec3(1.0, 0.93, 0.80) * 3.1;
  vec3 skyLight = lin(vec3(0.55, 0.70, 0.95)) * 1.05 * (0.6 + 0.4 * n.y);
  vec3 bounce = albedo * vec3(0.25, 0.22, 0.15) * max(-n.y + 0.4, 0.0);
  // Faces turned from the sun keep their form: a cool fill from the opposite
  // sky, and the fine relief's gullies darkened (its crests caught).
  vec3 fillDir = normalize(vec3(-uSun.x, 0.55, -uSun.z));
  float fill = max(dot(n, fillDir), 0.0);
  float rel = fr > 0.0 ? fineRelief(wp, h) : 0.0;
  float gully = mix(1.0, 0.62 + 0.5 * smoothstep(-45.0, 45.0, rel), fr);
  vec3 land = albedo * (sunLight * diffuse * shadow + (skyLight * skyVis * cavity + lin(vec3(0.42, 0.52, 0.72)) * 0.55 * fill) * gully) + bounce * 0.3;
  vec3 V = normalize(cameraPosition - vWorld);
  land += snow * pow(max(dot(reflect(-uSun, n), V), 0.0), 20.0) * 0.35 * shadow;

  // Water: the sea by depth; lakes by glacial flour.
  float depth = mix(max(-h, 0.0), farDepth(vUv), edgeBlend(vUv));
  vec3 sea = seaBody(depth);
  // Light through shallow water picks up the seafloor's relief.
  float shallow = 1.0 - smoothstep(5.0, 60.0, depth);
  vec3 nb = normalFrom(g, 30.0);
  sea *= mix(1.0, 0.75 + 0.5 * max(dot(nb, uSun), 0.0), shallow * 0.6);
  vec3 lake = mix(lin(vec3(0.04, 0.22, 0.36)), lin(vec3(0.30, 0.74, 0.80)), extra.b);
  vec3 body = mix(sea, lake, lakeA);
  vec3 water = shadeWater(body, wp, vWorld, mix(1.0, shadow, lakeA));
  // Surf: a broken white line along the shore, washing in.
  // Only the thin strip where the sea meets the shore, not every shallow bay.
  float surfBand = smoothstep(-0.9, -0.15, h) * (1.0 - smoothstep(0.4, 1.2, extra.g * 127.5)) * (1.0 - lakeA) * (1.0 - landA);
  float wash = vnoise(wp * 3.0 + vec2(uTime * 0.25, 0.0)) * vnoise(wp * 11.0 - uTime * 0.3);
  float surfNear = 1.0 - smoothstep(10.0, 70.0, dist);
  water = mix(water, lin(vec3(0.95, 0.97, 0.98)) * (0.6 + 0.6 * max(uSun.y, 0.0)), surfBand * smoothstep(0.2, 0.5, wash) * surfNear * 0.7);

  float waterA = max(1.0 - landA, lakeA);
  return mix(land, water, waterA);
}

// ── Middle-earth: parchment, ink and contour ───────────────────────────
float inkLine(float v, float width) {
  float d = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-5);
  return 1.0 - clamp(d - width + 0.5, 0.0, 1.0);
}

vec3 shadeME(float h, vec4 cover, vec3 extra, float landA, float lakeA, float lod) {
  vec2 wp = vWorld.xz;
  vec3 paper = paperColour(wp);
  vec3 ink = vec3(0.20, 0.14, 0.09);
  vec3 inkBlue = vec3(0.20, 0.27, 0.32);

  vec2 g = slopeAt(vUv, lod);
  vec3 n = normalFrom(g, 2.6);
  float lit = clamp(dot(n, normalize(vec3(-0.55, 0.75, -0.45))) / 0.75, 0.0, 1.25);
  float shadow = sunShadow(vUv, h, lod);
  vec3 land = paper * 1.03;
  land = mix(land, vec3(0.62, 0.50, 0.34) * (paper / 0.9), smoothstep(150.0, 1800.0, h) * 0.42);
  land = mix(land, ink * 1.5, clamp(1.0 - lit * (0.6 + 0.4 * shadow), 0.0, 1.0) * 0.55);
  land = mix(land, paper * 1.06, smoothstep(2000.0, 2700.0, h) * 0.55);

  float slope = degrees(atan(length(g)));
  vec2 down = normalize(g + 1e-5);
  float across = dot(wp, vec2(-down.y, down.x)) * 4.0;
  float along = dot(wp, down) * 1.2;
  float dash = abs(fract(along + hash12(vec2(floor(across), 0.0))) - 0.5);
  float stroke = inkLine(across, 0.9) * smoothstep(0.1, 0.18, dash);
  land = mix(land, ink, stroke * smoothstep(6.0, 26.0, slope) * 0.75);

  float contour = inkLine(h / 200.0, 0.8) * 0.28 + inkLine(h / 1000.0, 1.1) * 0.35;
  land = mix(land, ink, contour * step(0.0, h) * (1.0 - lakeA));

  vec2 tg = wp / 1.6;
  vec2 cell = floor(tg);
  vec2 f = fract(tg) - 0.5 - (vec2(hash12(cell), hash12(cell + 7.7)) - 0.5) * 0.4;
  float r = length(f * vec2(1.0, 0.85));
  float aa = fwidth(r) + 1e-4;
  float hasTree = step(hash12(cell + 3.1), cover.g * 1.3) * step(slope, 26.0);
  float canopy = (1.0 - smoothstep(0.3 - aa, 0.3, r)) * hasTree;
  float outline = (smoothstep(0.24 - aa, 0.24, r) - smoothstep(0.3, 0.3 + aa, r)) * hasTree;
  land = mix(land, mix(land, vec3(0.55, 0.58, 0.40), 0.6), canopy);
  land = mix(land, ink, outline * 0.85);
  land = mix(land, inkBlue, smoothstep(0.15, 0.55, cover.b) * 0.9);

  float d = extra.g * 127.5;
  float ripples = inkLine(d / 2.0 + 0.5, 0.7) * (1.0 - smoothstep(1.0, 9.0, d));
  ripples += inkLine(d / 4.0 + 0.5, 0.7) * smoothstep(8.0, 10.0, d) * (1.0 - smoothstep(14.0, 22.0, d));
  ripples *= 1.0 - edgeBlend(vUv);
  vec3 sea = paper * vec3(0.79, 0.85, 0.89);
  sea = mix(sea, inkBlue, ripples * 0.45);

  vec3 lake = mix(paper * vec3(0.72, 0.83, 0.82), sea, 0.2);
  vec3 c = mix(land, sea, 1.0 - landA);
  c = mix(c, lake, lakeA);
  float coast = inkLine(landA + 0.5, 1.2);
  float shore = inkLine(lakeA + 0.5, 1.0);
  c = mix(c, ink, max(coast, shore * 0.8) * 0.95);
  return lin(c);
}

void main() {
  float h = texture(uHeight, vUv).r;
  vec4 cover = texture(uCover, vUv);
  vec3 extra = texture(uExtra, vUv).rgb;
  // The coast is where the heightmap crosses sea level: smooth at any zoom.
  float landA = clamp(h / max(fwidth(h), 0.5) + 0.5, 0.0, 1.0);
  float lakeA = smoothstep(0.35, 0.65, cover.r);
  // Mip level of this pixel's footprint on the heightmap.
  vec2 px = vUv / uTexel;
  float lod = clamp(log2(max(length(dFdx(px)), length(dFdy(px)))), 0.0, 8.0);
  float dist = length(vWorld - cameraPosition);

  vec3 col;
  if (uTheme < 0.002) {
    col = shadeNZ(h, cover, extra, landA, lakeA, lod, dist);
  } else if (uTheme > 0.998) {
    col = shadeME(h, cover, extra, landA, lakeA, lod);
  } else {
    col = mix(shadeNZ(h, cover, extra, landA, lakeA, lod, dist), shadeME(h, cover, extra, landA, lakeA, lod), uTheme);
  }
  col = grade(aerial(col, vWorld));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

/**
 * Islands too small for the 250 m heightmap (live/islands.ts): their own
 * 15 m grid, lit and graded like the terrain. Each vertex carries its height
 * in metres and its gradient; where the land meets the sea the grid drops
 * below sea level, so the coast is a cliff the terrain's sea surface cuts.
 */
export const islandVertex = /* glsl */ `
uniform float uExag;
attribute float aH;     // metres above sea level (negative at the cliff foot)
attribute vec2 aGrad;   // dh/dx, dh/dz in metres per metre; x east, z south
varying vec3 vWorld;
varying float vH;
varying vec2 vGrad;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  world.y = aH * uExag * 0.001;
  vWorld = world.xyz;
  vH = aH;
  vGrad = aGrad;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const islandFragment = /* glsl */ `
${common}
uniform float uExag;
varying vec3 vWorld;
varying float vH;
varying vec2 vGrad;

vec3 normalFrom(vec2 g, float e) { return normalize(vec3(-g.x * e, 1.0, -g.y * e)); }

float inkLine(float v, float width) {
  float d = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-5);
  return 1.0 - clamp(d - width + 0.5, 0.0, 1.0);
}

void main() {
  vec2 wp = vWorld.xz;
  float h = vH;
  vec2 g = vGrad;
  float dist = length(vWorld - cameraPosition);
  float slope = degrees(atan(length(g)));

  // ── New Zealand: forest over the tops, pale rock on the cliffs ──
  float n2 = fbm(wp * 2.2);
  float n3 = vnoise(wp * 9.0);
  float n4 = vnoise(wp * 45.0);
  // Coastal forest, pōhutukawa crowns standing out olive among it.
  vec3 forest = mix(vec3(0.06, 0.17, 0.05), vec3(0.12, 0.25, 0.08), n2 * 0.5 + n4 * 0.5);
  forest = mix(forest, vec3(0.20, 0.27, 0.11), smoothstep(0.62, 0.85, vnoise(wp * 70.0)) * 0.5);
  // The cliffs: grey-buff volcanic rock, dark-streaked, with orange lichen.
  vec3 rock = mix(vec3(0.36, 0.34, 0.31), vec3(0.55, 0.52, 0.46), n3 * 0.6 + n4 * 0.4);
  rock *= 0.8 + 0.25 * vnoise(wp * vec2(140.0, 20.0));
  rock = mix(rock, vec3(0.62, 0.44, 0.24), smoothstep(0.6, 0.8, vnoise(wp * vec2(30.0, 90.0) + 3.1)) * 0.3);
  float cliff = smoothstep(40.0, 58.0, slope + (n4 - 0.5) * 10.0);
  vec3 c = mix(forest, rock, cliff);
  // The wave-washed foot of the cliffs, bleached pale.
  c = mix(c, vec3(0.70, 0.68, 0.62), (1.0 - smoothstep(2.0, 9.0, h)) * 0.5);
  vec3 albedo = lin(c);

  vec3 n = normalFrom(g, uExag);
  // Canopy and rock texture below the grid, faded out before it can alias.
  float near = 1.0 - smoothstep(4.0, 40.0, dist);
  float e = 0.05;
  vec2 q = wp * 55.0;
  vec2 gd = vec2(fbm(q + vec2(e, 0.0)) - fbm(q - vec2(e, 0.0)), fbm(q + vec2(0.0, e)) - fbm(q - vec2(0.0, e)));
  n = normalize(n + vec3(gd.x, 0.0, gd.y) * near * (0.5 + 0.8 * cliff));

  float diffuse = max(dot(n, uSun), 0.0);
  vec3 sunLight = vec3(1.0, 0.93, 0.80) * 3.1;
  vec3 skyLight = lin(vec3(0.55, 0.70, 0.95)) * 1.05 * (0.6 + 0.4 * n.y);
  vec3 fillDir = normalize(vec3(-uSun.x, 0.55, -uSun.z));
  float fill = max(dot(n, fillDir), 0.0);
  vec3 nz = albedo * (sunLight * diffuse + skyLight * 0.85 + lin(vec3(0.42, 0.52, 0.72)) * 0.55 * fill);
  // Swell breaking white against the foot of the cliffs.
  float wash = vnoise(wp * 40.0 + vec2(uTime * 0.6, 0.0)) * vnoise(wp * 90.0 - uTime * 0.5);
  float foam = (1.0 - smoothstep(0.0, 5.0, h)) * smoothstep(0.15, 0.45, wash) * (1.0 - smoothstep(10.0, 60.0, dist));
  nz = mix(nz, lin(vec3(0.95, 0.97, 0.98)) * (0.6 + 0.6 * max(uSun.y, 0.0)), foam * 0.8);

  // ── Middle-earth: parchment, shaded in ink, the coast ruled ──
  vec3 paper = paperColour(wp);
  vec3 ink = vec3(0.20, 0.14, 0.09);
  float lit = clamp(dot(normalFrom(g, 2.6), normalize(vec3(-0.55, 0.75, -0.45))) / 0.75, 0.0, 1.25);
  vec3 me = mix(paper * 1.03, ink * 1.5, clamp(1.0 - lit, 0.0, 1.0) * 0.55);
  me = mix(me, ink, inkLine(h / 50.0, 0.8) * 0.28 * step(4.0, h));
  me = mix(me, ink, (1.0 - smoothstep(1.0, 6.0, h)) * 0.9);

  vec3 col = mix(nz, lin(me), uTheme);
  col = grade(aerial(col, vWorld));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

/** The sea beyond the data, out to the horizon. */
export const oceanVertex = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const oceanFragment = /* glsl */ `
${common}
varying vec3 vWorld;
void main() {
  vec2 uv = worldToUv(vWorld.xz);
  vec3 nz = shadeWater(seaBody(farDepth(uv)), vWorld.xz, vWorld, 1.0);
  vec3 me = lin(paperColour(vWorld.xz) * vec3(0.79, 0.85, 0.89));
  vec3 c = mix(nz, me, uTheme);
  c = grade(aerial(c, vWorld));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}
`;

/** Sky dome: horizon haze up to a deep zenith, so the sea meets a real horizon. */
export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vDir = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const skyFragment = /* glsl */ `
${common}
varying vec3 vDir;
void main() {
  vec3 dir = normalize(vDir);
  vec3 nz = skyColour(dir);
  vec3 me = lin(mix(vec3(0.21, 0.14, 0.07), vec3(0.10, 0.06, 0.03), clamp(dir.y * 3.0, 0.0, 1.0)));
  vec3 c = grade(mix(nz, me, uTheme));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}
`;
