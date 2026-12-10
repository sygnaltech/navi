/**
 * Shaders for the WebGL map (/explore2).
 *
 * Nothing here samples a photograph. The terrain is a mesh displaced by the
 * elevation model, and every pixel's colour is computed from data: elevation,
 * slope, aspect and land-cover classes (map-bake/export3d.py). Lighting is
 * computed per pixel from the full-resolution heightmap — not per vertex — so
 * ridgelines stay sharp however coarse the mesh, and cast shadows are traced
 * through the heightmap toward the sun.
 *
 * World units are kilometres; north is -Z, east is +X. Texture v runs south to
 * north (row 0 is the southern edge), matching PlaneGeometry's uv.
 *
 * Written for three's ShaderMaterial on WebGL2 (GLSL ES 3.00): `texture()`,
 * `textureLod()` and `fwidth()` are core; three supplies the `varying` and
 * `gl_FragColor` compatibility defines and `linearToOutputTexel`.
 */

export const vertexShader = /* glsl */ `
uniform sampler2D uHeight;
uniform float uExag;

varying vec2 vUv;
varying vec3 vWorld;

void main() {
  vUv = uv;
  float h = textureLod(uHeight, uv, 0.0).r;
  vec3 p = position;
  // The sea is drawn as a flat surface at 0 m; the seafloor's depth only
  // colours it. Land rises by the exaggerated height, in kilometres.
  p.y += max(h, 0.0) * uExag * 0.001;
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const fragmentShader = /* glsl */ `
uniform sampler2D uHeight;   // R: metres (half float, with a full mip chain)
uniform sampler2D uCover;   // R lake, G forest, B river, A land
uniform sampler2D uExtra;    // R dryness, G coast distance, B ice (land) / glacial (lake)
uniform vec2 uTexel;         // 1 / heightmap size
uniform vec3 uSun;           // unit vector toward the sun
uniform float uExag;
uniform float uTheme;        // 0 New Zealand .. 1 Middle-earth
uniform float uTime;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;

varying vec2 vUv;
varying vec3 vWorld;

const float CELL = 500.0; // metres per heightmap texel

// ── noise ──────────────────────────────────────────────────────────────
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

vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }

// ── terrain sampling ───────────────────────────────────────────────────
float H(vec2 uv) { return texture(uHeight, uv).r; }

// Surface normal from the heightmap with vertical exaggeration e. World +Z is
// south, and texture v grows northwards, so the z slope is (south - north).
vec3 terrainNormal(vec2 uv, float e) {
  float hl = H(uv - vec2(uTexel.x, 0.0));
  float hr = H(uv + vec2(uTexel.x, 0.0));
  float hs = H(uv - vec2(0.0, uTexel.y));
  float hn = H(uv + vec2(0.0, uTexel.y));
  float dx = (hr - hl) * e / (2.0 * CELL);
  float dz = (hs - hn) * e / (2.0 * CELL);
  return normalize(vec3(-dx, 1.0, -dz));
}

// Soft cast shadow: march from this point toward the sun through the
// heightmap and keep the closest the ray comes to passing under the terrain.
float sunShadow(vec2 uv, float h0) {
  if (uSun.y <= 0.01) return 0.0;
  vec2 dir = normalize(vec2(uSun.x, -uSun.z));           // in uv space: +u east, +v north
  float tanAlt = uSun.y / max(length(uSun.xz), 1e-4);
  float start = h0 * uExag + 15.0 * uExag;
  float res = 1.0;
  float dist = 350.0;                                     // metres
  for (int i = 0; i < 26; i++) {
    vec2 p = uv + dir * (dist / CELL) * uTexel;
    if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) break;
    // Explicit LOD: implicit derivatives are undefined in a loop that can
    // break early. Coarser mips further out also soften distant shadows.
    float terrain = max(textureLod(uHeight, p, float(i) * 0.12).r, 0.0) * uExag;
    float ray = start + dist * tanAlt;
    res = min(res, 9.0 * (ray - terrain) / dist);
    if (res < -0.2) break;
    dist *= 1.2;
  }
  return clamp(res, 0.0, 1.0);
}

vec3 skyColour(vec3 dir) {
  return mix(uSkyHorizon, uSkyZenith, pow(clamp(dir.y, 0.0, 1.0), 0.6));
}

// Ocean colour by depth (metres below sea level), sRGB stops.
vec3 seaColour(float depth) {
  vec3 c = vec3(0.250, 0.560, 0.560);
  c = mix(c, vec3(0.160, 0.470, 0.520), smoothstep(0.0, 15.0, depth));
  c = mix(c, vec3(0.095, 0.375, 0.465), smoothstep(15.0, 50.0, depth));
  c = mix(c, vec3(0.070, 0.300, 0.420), smoothstep(50.0, 130.0, depth));
  c = mix(c, vec3(0.050, 0.205, 0.330), smoothstep(130.0, 400.0, depth));
  c = mix(c, vec3(0.040, 0.150, 0.265), smoothstep(400.0, 1200.0, depth));
  c = mix(c, vec3(0.030, 0.105, 0.200), smoothstep(1200.0, 3000.0, depth));
  c = mix(c, vec3(0.020, 0.075, 0.150), smoothstep(3000.0, 6000.0, depth));
  return toLinear(c);
}

// ── New Zealand: natural colour, lit by the sun ─────────────────────────
vec3 shadeNZ(float h, vec4 cover, vec3 extra, float landA, float waterA) {
  vec2 wp = vWorld.xz;
  float n1 = fbm(wp * 0.35);   // ~3 km variation
  float n2 = fbm(wp * 2.7);    // ~400 m texture

  vec3 nT = terrainNormal(vUv, 1.0);                     // true slope, for land cover
  float slope = degrees(acos(clamp(nT.y, 0.0, 1.0)));
  float northFacing = -nT.z / max(length(nT.xz), 1e-4);  // +1 faces north (the sunny side here)

  // Land cover, from the ground up.
  vec3 pasture = mix(vec3(0.34, 0.46, 0.19), vec3(0.43, 0.53, 0.24), n2);
  vec3 dryGrass = mix(vec3(0.66, 0.58, 0.36), vec3(0.58, 0.52, 0.33), n2);
  vec3 bush = mix(vec3(0.10, 0.19, 0.08), vec3(0.16, 0.26, 0.11), n2);
  vec3 tussock = mix(vec3(0.62, 0.53, 0.31), vec3(0.52, 0.46, 0.29), n1);
  vec3 rock = mix(vec3(0.45, 0.43, 0.40), vec3(0.60, 0.58, 0.54), n2);
  vec3 snowC = vec3(0.95, 0.97, 1.0);

  vec3 c = mix(pasture, dryGrass, smoothstep(0.12, 0.75, extra.r + (n1 - 0.5) * 0.3));
  float alpine = smoothstep(1000.0, 1450.0, h + (n1 - 0.5) * 300.0);
  c = mix(c, tussock, alpine * 0.9);
  float forest = smoothstep(0.18, 0.65, cover.g + (n2 - 0.5) * 0.3) * (1.0 - alpine);
  c = mix(c, bush, forest);
  float rocky = max(smoothstep(33.0, 50.0, slope) * smoothstep(300.0, 1200.0, h),
                    smoothstep(1700.0, 2300.0, h + (n1 - 0.5) * 400.0));
  c = mix(c, rock, rocky);
  float snowLine = 2250.0 + 260.0 * northFacing + (n1 - 0.5) * 380.0;
  float snow = smoothstep(snowLine - 150.0, snowLine + 260.0, h) * (1.0 - smoothstep(46.0, 62.0, slope));
  snow = max(snow, smoothstep(0.2, 0.7, extra.b) * (1.0 - cover.r));
  c = mix(c, snowC, snow);
  // (GLSL leaves smoothstep undefined for reversed edges, hence 1 - smoothstep.)
  c = mix(c, vec3(0.80, 0.75, 0.60), (1.0 - smoothstep(2.0, 12.0, h)) * (1.0 - forest) * 0.5); // coastal flats
  c = mix(c, vec3(0.30, 0.48, 0.55), smoothstep(0.12, 0.6, cover.b) * 0.85);            // rivers
  vec3 albedo = toLinear(c);

  // Lighting: sun with cast shadows, sky, and occlusion from local relief.
  vec3 n = terrainNormal(vUv, uExag);
  // Fine ground detail the 500 m heightmap cannot carry, as a normal tilt.
  float e = 0.06;
  vec2 g = vec2(fbm(wp * 9.0 + vec2(e, 0.0)) - fbm(wp * 9.0 - vec2(e, 0.0)),
                fbm(wp * 9.0 + vec2(0.0, e)) - fbm(wp * 9.0 - vec2(0.0, e)));
  n = normalize(n + vec3(g.x, 0.0, g.y) * (0.6 + 1.6 * rocky) * (1.0 - snow * 0.7));

  float diffuse = max(dot(n, uSun), 0.0);
  float shadow = sunShadow(vUv, h);
  float lo = textureLod(uHeight, vUv, 3.5).r;           // ~5 km average, from the mip chain
  float ao = clamp(1.0 + (h - lo) / 1100.0, 0.55, 1.18);
  vec3 sunLight = vec3(1.0, 0.95, 0.86) * 2.9;
  vec3 skyLight = toLinear(uSkyZenith) * 1.25 * (0.55 + 0.45 * n.y);
  vec3 land = albedo * (sunLight * diffuse * shadow + skyLight * ao);
  // A little sheen on snow facing the sun.
  vec3 V = normalize(cameraPosition - vWorld);
  land += snow * pow(max(dot(reflect(-uSun, n), V), 0.0), 24.0) * 0.25 * shadow;

  // Water: depth colour under a rippled, sky-reflecting surface.
  vec2 q = wp * 7.0 + vec2(uTime * 0.12, uTime * 0.09);
  vec3 wn = normalize(vec3((vnoise(q) - 0.5) * 0.22 + (vnoise(q * 2.7 + 5.0) - 0.5) * 0.1,
                           1.0,
                           (vnoise(q + 9.3) - 0.5) * 0.22 + (vnoise(q * 2.3 + 2.0) - 0.5) * 0.1));
  float depth = max(-h, 0.0);
  vec3 sea = seaColour(depth);
  float shore = 1.0 - smoothstep(0.0, 6.0, extra.g * 127.5);
  sea = mix(sea, toLinear(vec3(0.30, 0.62, 0.60)), shore * 0.35);
  vec3 lakeC = mix(toLinear(vec3(0.07, 0.22, 0.36)), toLinear(vec3(0.36, 0.70, 0.77)), extra.b);
  vec3 body = mix(sea, lakeC, cover.r);
  float lightOnWater = 0.55 + 0.45 * max(uSun.y, 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(wn, V), 0.0), 5.0);
  vec3 R = reflect(-V, wn);
  float glint = pow(max(dot(R, uSun), 0.0), 220.0) * 6.0;
  vec3 water = body * lightOnWater * 1.6;
  water = mix(water, toLinear(skyColour(R)), fres * 0.65) + vec3(1.0, 0.95, 0.85) * glint;

  return mix(land, water, waterA);
}

// ── Middle-earth: parchment, ink and contour ───────────────────────────
float inkLine(float v, float width) {
  // Antialiased line wherever v crosses an integer.
  float d = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-5);
  return 1.0 - clamp(d - width + 0.5, 0.0, 1.0);
}

vec3 shadeME(float h, vec4 cover, vec3 extra, float landA, float waterA) {
  vec2 wp = vWorld.xz;
  vec3 paper = vec3(0.925, 0.865, 0.735);
  float stain = fbm(wp * 0.012) ;
  paper *= 0.9 + 0.12 * stain + 0.035 * (vnoise(wp * 3.0) - 0.5);
  vec3 ink = vec3(0.20, 0.14, 0.09);
  vec3 inkBlue = vec3(0.20, 0.27, 0.32);

  // Land: parchment, a sepia relief wash lit from the north-west as old maps
  // were, deepening with height.
  vec3 n = terrainNormal(vUv, 2.2);
  float lit = clamp(dot(n, normalize(vec3(-0.55, 0.75, -0.45))) / 0.75, 0.0, 1.25);
  vec3 land = paper * 1.03;
  land = mix(land, vec3(0.62, 0.50, 0.34) * (paper / 0.9), smoothstep(150.0, 1800.0, h) * 0.42);
  land = mix(land, ink * 1.5, clamp(1.0 - lit, 0.0, 1.0) * 0.5);
  land = mix(land, paper * 1.06, smoothstep(2000.0, 2700.0, h) * 0.55);

  // Hachures: short strokes that run downhill, denser on steeper ground.
  vec3 nT = terrainNormal(vUv, 1.0);
  float slope = degrees(acos(clamp(nT.y, 0.0, 1.0)));
  vec2 down = normalize(nT.xz + 1e-5);
  float across = dot(wp, vec2(-down.y, down.x)) * 4.0;
  float along = dot(wp, down) * 1.2;
  // Each stroke line is broken into dashes, offset per line so they stagger.
  float dash = abs(fract(along + hash12(vec2(floor(across), 0.0))) - 0.5);
  float stroke = inkLine(across, 0.9) * smoothstep(0.1, 0.18, dash);
  land = mix(land, ink, stroke * smoothstep(6.0, 26.0, slope) * 0.75);

  // Contours every 200 m, an index contour every 1,000 m.
  float contour = inkLine(h / 200.0, 0.8) * 0.28 + inkLine(h / 1000.0, 1.1) * 0.35;
  land = mix(land, ink, contour * step(0.0, h) * (1.0 - cover.r));

  // Forest: little inked trees on a jittered grid.
  vec2 g = wp / 1.6;
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5 - (vec2(hash12(cell), hash12(cell + 7.7)) - 0.5) * 0.4;
  float r = length(f * vec2(1.0, 0.85));
  float aa = fwidth(r) + 1e-4;
  float hasTree = step(hash12(cell + 3.1), cover.g * 1.25) * step(slope, 26.0);
  float canopy = (1.0 - smoothstep(0.3 - aa, 0.3, r)) * hasTree;
  float outline = (smoothstep(0.24 - aa, 0.24, r) - smoothstep(0.3, 0.3 + aa, r)) * hasTree;
  land = mix(land, mix(land, vec3(0.55, 0.58, 0.40), 0.6), canopy);
  land = mix(land, ink, outline * 0.85);

  land = mix(land, inkBlue, smoothstep(0.15, 0.55, cover.b) * 0.9);              // rivers

  // Sea: a cool wash and ripple lines that echo the coast.
  float d = extra.g * 127.5;                                                      // 500 m cells
  float ripples = 0.0;
  ripples += inkLine(d / 2.0 + 0.5, 0.7) * (1.0 - smoothstep(1.0, 9.0, d));
  ripples += inkLine(d / 4.0 + 0.5, 0.7) * smoothstep(8.0, 10.0, d) * (1.0 - smoothstep(14.0, 22.0, d));
  vec3 sea = paper * vec3(0.79, 0.85, 0.89);
  sea = mix(sea, inkBlue, ripples * 0.45);

  // Lakes: a wash with an inked shore.
  vec3 lake = mix(paper * vec3(0.72, 0.83, 0.82), sea, 0.2);
  vec3 c = mix(land, sea, 1.0 - landA);
  c = mix(c, lake, cover.r);
  float coast = inkLine(cover.a + 0.5, 1.2);       // where land fraction crosses 0.5
  float shore = inkLine(cover.r + 0.5, 1.0);
  c = mix(c, ink, max(coast, shore * 0.8) * 0.95);
  return toLinear(c);
}

void main() {
  float h = H(vUv);
  vec4 cover = texture(uCover, vUv);
  vec3 extra = texture(uExtra, vUv).rgb;
  float landA = smoothstep(0.3, 0.7, cover.a);
  float waterA = max(1.0 - landA, smoothstep(0.35, 0.65, cover.r));

  vec3 col;
  if (uTheme < 0.002) {
    col = shadeNZ(h, cover, extra, landA, waterA);
  } else if (uTheme > 0.998) {
    col = shadeME(h, cover, extra, landA, waterA);
  } else {
    col = mix(shadeNZ(h, cover, extra, landA, waterA), shadeME(h, cover, extra, landA, waterA), uTheme);
  }

  // Aerial perspective: distance haze.
  float dist = length(vWorld - cameraPosition);
  float fog = 1.0 - exp(-dist * uFogDensity);
  col = mix(col, toLinear(uFogColor), fog * 0.9);

  // Simple filmic shoulder (the renderer's tone mapping is off so the
  // parchment theme keeps its exact colours).
  col = col / (1.0 + col * mix(0.18, 0.0, uTheme));

  // Fade out at the edges of the data.
  vec2 edge = min(vUv, 1.0 - vUv);
  float alpha = smoothstep(0.0, 0.025, min(edge.x, edge.y * 1.4));
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;

/**
 * A sea that runs to the horizon beneath the data, so the edges of the
 * heightmap dissolve into ocean and haze instead of ending at a hard border.
 * Drawn first, without depth, as a backdrop.
 */
export const oceanVertexShader = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const oceanFragmentShader = /* glsl */ `
uniform float uTheme;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec3 vWorld;
void main() {
  vec3 nz = pow(vec3(0.026, 0.092, 0.18), vec3(2.2));
  vec3 me = pow(vec3(0.925, 0.865, 0.735) * vec3(0.79, 0.85, 0.89), vec3(2.2));
  vec3 c = mix(nz, me, uTheme);
  float fog = 1.0 - exp(-length(vWorld - cameraPosition) * uFogDensity);
  c = mix(c, pow(uFogColor, vec3(2.2)), fog * 0.9);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}
`;
