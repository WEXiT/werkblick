import * as THREE from 'three';
import { LOOKS, PATTERN, STRUCTURES } from '../materials';

/** Uniforms shared by all model materials. */
export const shared = {
  uPlane: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** 0: off, 1: cut, 2: show nothing but the section itself */
  uClip: { value: 0 },
  /** Fills the cut with this colour until its exact outline has been computed. */
  uFill: { value: 0 },
  uCap: { value: new THREE.Color('#8c969f') },
  uHover: { value: new THREE.Color('#ffffff') },
  uSelect: { value: new THREE.Color('#5aa2ea') },
  uEdge: { value: new THREE.Color('#1b2226') },
};

export const SKY = 32;
/** Uniforms of the realistic view, see `studio.ts`. */
export const light = {
  uEnv: { value: null as THREE.Texture | null },
  uEnvLod: { value: 0 },
  /** From view space into the surroundings */
  uTurn: { value: new THREE.Matrix3() },
  /** Light coming back from the floor of a room; w: 0 without one */
  uGround: { value: new THREE.Vector4() },
  /** Main light in view space, and its colour */
  uKey: { value: new THREE.Vector3(0, 0, 1) },
  uKeyColor: { value: new THREE.Color(1, 1, 1) },
  uKeyMap: { value: null as THREE.Texture | null },
  uKeyMatrix: { value: new THREE.Matrix4() },
  uKeyBlur: { value: 0.002 },
  /** Direction of the light sampled for ambient occlusion; w: 1 this one, -1 all of `uSky`, 0 none */
  uDome: { value: new THREE.Vector4(0, 0, 1, 0) },
  uDomeMap: { value: null as THREE.Texture | null },
  uDomeMatrix: { value: new THREE.Matrix4() },
  /** Shadows from `SKY` directions side by side; three rows of the matrix for each */
  uSkyMap: { value: null as THREE.Texture | null },
  uSky: { value: Array.from({ length: SKY * 3 }, () => new THREE.Vector4()) },
  /** Offset along the normal for both shadow maps */
  uBias: { value: new THREE.Vector2() },
  /** Rays spread a little in parallel projection, too: flat faces are not one single shade. */
  uSpread: { value: 0 },
  /** Size of the surface patterns */
  uTex: { value: 1 },
};

const state = /* glsl */ `
#ifdef USE_BATCHING
  uniform highp sampler2D uState;
  vec4 instanceState(float id) {
    int w = textureSize(uState, 0).x; int i = int(id);
    return texelFetch(uState, ivec2(i % w, i / w), 0);
  }
#else
  uniform vec4 uOwn;
#endif`;

const place = /* glsl */ `
#ifdef USE_BATCHING
  float bid = getIndirectIndex(gl_DrawID);
  mat4 m = modelMatrix * getBatchingMatrix(bid);
  vec4 st = instanceState(bid);
#else
  mat4 m = modelMatrix;
  vec4 st = uOwn;
#endif
  vec4 world = m * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;`;

const clip = /* glsl */ `
  if (vFree < 0.5 && (uClip > 1.5 || (uClip > 0.5 && dot(vWorld, uPlane.xyz) > uPlane.w))) discard;`;

/** Fourth component of a part's state, taken apart again in the shaders. */
export const flags = (mark: number, covers: boolean, uncut: boolean, look = 0, grain = 0) =>
  mark + (covers ? 4 : 0) + (uncut ? 8 : 0) + 16 * look + 8192 * grain;

const TABLE = `const vec4 LOOKS[${LOOKS.length}] = vec4[](${LOOKS.map((l) => `vec4(${[l.metal, l.rough, l.coat, PATTERN[l.pattern]].map((v) => v.toFixed(3)).join()})`).join()});
  const vec3 STRUCTURES[${STRUCTURES.length}] = vec3[](${STRUCTURES.map((t) => `vec3(${[PATTERN[t.pattern], ...t.rough].map((v) => v.toFixed(3)).join()})`).join()});`;

/** Share of the sky that the parts hide from a point, the same from every side of the view */
const hidden = /* glsl */ `
  uniform highp sampler2DShadow uSkyMap;
  uniform vec4 uSky[${SKY * 3}];
  float hidden(vec3 normal, float bias, float blur) {
    vec4 at = vec4(vWorld + normal * bias, 1.0);
    float turn = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))), sum = 0.0;
    for (int i = 0; i < ${SKY}; i++) {
      vec4 depth = uSky[i * 3 + 2];
      float c = dot(normal, -normalize(depth.xyz));
      if (c < 0.06) continue;
      float a = turn + float(i) * 2.39996;
      vec2 p = vec2(dot(uSky[i * 3], at), dot(uSky[i * 3 + 1], at)) + blur * sqrt(fract(float(i) * 0.618 + 0.5)) * vec2(cos(a), sin(a));
      if (any(lessThan(p, vec2(0.002))) || any(greaterThan(p, vec2(0.998)))) continue;
      sum += c * (1.0 - texture(uSkyMap, vec3((p + vec2(i % 8, i / 8)) / vec2(8.0, 4.0), min(dot(depth, at) - 0.0015, 1.0))));
    }
    return sum * 4.0 / ${SKY}.0;
  }`;

/** Physically based shading in linear light. */
export const shading = /* glsl */ `
  uniform samplerCube uEnv;
  uniform highp sampler2D uKeyMap, uDomeMap;
  uniform mat4 uKeyMatrix, uDomeMatrix;
  uniform mat3 uTurn;
  uniform vec4 uDome, uGround;
  uniform vec3 uKey, uKeyColor;
  uniform vec2 uBias;
  uniform float uEnvLod, uKeyBlur, uSpread, uTex;
  varying vec3 vLocal, vOwnNormal;
  flat varying mat3 vFrame;
  flat varying float vLook, vGrain;
  ${TABLE}
  vec3 linear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
  float hash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  /** Value noise, 0 to 1, and its slope */
  vec4 noise(vec3 x) {
    vec3 i = floor(x), f = fract(x), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
    float a = hash(i), b = hash(i + vec3(1, 0, 0)), c = hash(i + vec3(0, 1, 0)), d = hash(i + vec3(1, 1, 0));
    float e = hash(i + vec3(0, 0, 1)), g = hash(i + vec3(1, 0, 1)), h = hash(i + vec3(0, 1, 1)), k = hash(i + vec3(1, 1, 1));
    float k1 = b - a, k2 = c - a, k3 = e - a, k4 = a - b - c + d, k5 = a - c - e + h, k6 = a - b - e + g, k7 = -a + b + c - d + e - g - h + k;
    return vec4(a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z,
      du * (vec3(k1, k2, k3) + u.yzx * vec3(k4, k5, k6) + u.zxy * vec3(k6, k4, k5) + k7 * u.yzx * u.zxy));
  }
  /** Fine lines along an axis; fades out where they get smaller than a pixel. */
  float streak(vec3 q, vec3 along, float size) {
    vec3 s = q * (1.0 - along) / size + q * along * 0.03 / size;
    return mix(0.5, noise(s).x, 1.0 - smoothstep(0.35, 1.1, length(fwidth(s))));
  }
  vec3 env(vec3 dir, float rough) {
    vec3 d = uTurn * dir;
    return mix(textureLod(uEnv, d, uEnvLod * rough * (2.0 - rough)).rgb, uGround.rgb, uGround.w * (1.0 - smoothstep(-0.3 - 0.5 * rough, 0.02 + 0.5 * rough, d.y)));
  }
  float lit(highp sampler2D map, mat4 m, vec3 normal, float bias, float blur) {
    vec3 p = (m * vec4(vWorld + normal * bias, 1.0)).xyz;
    if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p.xy, vec2(1.0)))) return 1.0;
    p.z = min(p.z, 1.0); // floor and walls may lie beyond
    float turn = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))), sum = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = turn + float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 8.0) * blur;
      sum += step(p.z - 0.0006, texture2D(map, p.xy + r * vec2(cos(a), sin(a))).r);
    }
    return sum / 8.0;
  }
  /** Gradient of a pattern as a slope of the surface */
  vec3 relief(vec3 n, vec3 slope) { vec3 g = vFrame * slope; return normalize(n - (g - n * dot(g, n))); }
  /** Pebbles with creases between them: slope of the height */
  vec4 pebbles(vec3 p) {
    vec3 cell = floor(p), one = vec3(0.0), two = vec3(0.0);
    float near = 9.0, next = 9.0;
    for (int i = 0; i < 27; i++) {
      vec3 c = cell + vec3(i % 3, (i / 3) % 3, i / 9) - 1.0;
      vec3 s = c + 0.15 + 0.7 * vec3(hash(c), hash(c + 17.3), hash(c + 41.7)), d = p - s;
      float l = dot(d, d);
      if (l < near) { next = near; two = one; near = l; one = d; } else if (l < next) { next = l; two = d; }
    }
    near = sqrt(near); next = sqrt(next);
    float gap = next - near, k = 1.0 - smoothstep(0.0, 0.42, gap);
    return vec4((two / max(next, 0.01) - one / max(near, 0.01)) * k, k);
  }
  ${hidden}
  vec4 surface(vec3 base, vec3 n, vec3 eye, float look, float opacity) {
    int number = int(look + 0.5);
    vec4 l = LOOKS[number % 64];
    vec3 over = STRUCTURES[number / 64];
    float metal = l.x, rough = l.y, coat = l.z, streaks = 0.0;
    int kind = int(l.w + 0.5), put = int(over.x + 0.5);
    // Wood, carbon and clear materials stay what they are below a structure.
    bool stays = kind == 4 || kind == 5 || kind == 7;
    int pattern = number < 64 || stays ? kind : put;
    if (number >= 64) rough = clamp(rough, over.y, over.z);
    vec3 smoothN = n, q = vLocal * uTex, own = abs(normalize(vOwnNormal)), across = vec3(0.0);
    vec3 grain = vec3(equal(ivec3(int(vGrain + 0.5)), ivec3(0, 1, 2)));
    if (pattern == 1) {
      // Brushed along the part, on its ends along the next axis
      float end = smoothstep(0.6, 0.8, dot(own, grain));
      vec3 along = end > 0.5 ? grain.yzx : grain;
      float h = streak(q, along, 0.22) * 0.4 + streak(q, along, 0.55) * 0.35 + streak(q, along, 1.6) * 0.25 - 0.5;
      base *= 1.0 + h * mix(0.15, 0.34, metal);
      rough += h * 0.16;
      across = normalize(cross(n, vFrame * along) + 1e-5);
      n = normalize(n + across * h * 0.12);
      streaks = 1.0;
    } else if (pattern == 2) {
      vec4 a = noise(q * 1.1), b = noise(q * 2.7 + 9.0);
      float keep = 1.0 - smoothstep(0.4, 1.3, length(fwidth(q * 2.7)));
      vec3 g = vFrame * (a.yzw * 0.3 + b.yzw * 0.3 * keep);
      n = normalize(n - (g - n * dot(g, n)) * 0.42);
      base *= 0.86 + 0.28 * a.x;
    } else if (pattern == 3) {
      float keep = 1.0 - smoothstep(0.4, 1.3, length(fwidth(q * 4.0)));
      vec3 g = vFrame * noise(q * 4.0).yzw * keep;
      n = normalize(n - (g - n * dot(g, n)) * 0.045);
    } else if (pattern == 4) {
      // Year rings around the longer axis, and fibres
      vec3 p = q + (noise(q * 0.07).yzw * 3.5 + noise(q * 0.02 + 4.0).yzw * 11.0) * (1.0 - grain * 0.7), side = p * (1.0 - grain);
      side += (1.0 - grain) * vec3(23.0, 31.0, 17.0);
      float r = length(side) / 3.4 + noise(q * grain * 0.02).x * 2.0, wide = fwidth(r), ring = fract(r);
      float late = smoothstep(0.25, 0.92, ring) * (1.0 - smoothstep(0.93, 1.0, ring));
      late = mix(late, 0.4, smoothstep(0.35, 1.0, wide));
      float fibre = streak(q, grain, 0.35);
      base *= mix(vec3(1.12), vec3(0.62, 0.5, 0.4), late * 0.75) * (0.84 + 0.32 * fibre);
      rough += 0.12 * (fibre - 0.5);
    } else if (pattern == 5) {
      // Twill of flat strands, two over and two under
      vec2 uv = own.z > max(own.x, own.y) ? q.xy : own.x > own.y ? q.yz : q.zx;
      vec3 du = own.z > max(own.x, own.y) ? vec3(1, 0, 0) : own.x > own.y ? vec3(0, 1, 0) : vec3(0, 0, 1);
      uv /= 1.9;
      vec2 cell = floor(uv), f = fract(uv);
      bool warp = mod(cell.x + cell.y, 4.0) < 2.0;
      float keep = 1.0 - smoothstep(0.35, 1.0, length(fwidth(uv)));
      float tilt = (warp ? f.x : f.y) - 0.5;
      vec3 u = vFrame * du, v = cross(n, u), dir = warp ? u : v;
      base *= mix(0.62, (warp ? 0.9 : 0.42) * (1.0 - 0.7 * smoothstep(0.32, 0.5, abs(tilt))), keep);
      n = normalize(n + dir * tilt * 0.75 * keep);
      across = dir;
      streaks = 0.8 * keep;
    } else if (pattern == 6) {
      // Layers upwards, tracks on top
      float top = smoothstep(0.9, 0.98, own.z), h = top > 0.5 ? (q.x + q.y) / 1.1 : q.z / 0.75;
      float keep = 1.0 - smoothstep(0.35, 0.9, fwidth(h));
      vec3 up = vFrame * (top > 0.5 ? vec3(0.707, 0.707, 0.0) : vec3(0.0, 0.0, 1.0));
      float s = (fract(h) - 0.5) * 2.0;
      n = normalize(n + (up - n * dot(up, n)) * s * abs(s) * (top > 0.5 ? 0.3 : 0.62) * keep);
      base *= 1.0 - 0.3 * keep * smoothstep(0.75, 1.0, abs(s));
    }
    if (number >= 64 && stays) pattern = put;
    if (pattern == 13) {
      float keep = 1.0 - smoothstep(0.4, 1.3, length(fwidth(q * 3.2)));
      vec4 a = noise(q * 3.2);
      n = relief(n, a.yzw * 0.13 * keep);
      base *= 1.0 + (a.x - 0.5) * 0.08 * keep;
    } else if (pattern == 10) {
      float keep = 1.0 - smoothstep(0.4, 1.3, length(fwidth(q * 3.4)));
      vec4 a = noise(q * 1.5), b = noise(q * 3.4 + 7.0);
      n = relief(n, a.yzw * 0.2 + b.yzw * 0.24 * keep);
      base *= 0.93 + 0.14 * a.x;
    } else if (pattern == 8) {
      // Sintered powder: loose grains
      float keep = 1.0 - smoothstep(0.4, 1.3, length(fwidth(q * 5.0)));
      vec4 a = noise(q * 2.2), b = noise(q * 5.0 + 3.0);
      n = relief(n, a.yzw * 0.14 + b.yzw * 0.3 * keep);
      base *= 0.9 + 0.12 * a.x + 0.1 * b.x * keep;
    } else if (pattern == 9) {
      // Moulded with short glass fibres: evenly matt and slightly rough, the same in every direction
      float keep = 1.0 - smoothstep(0.4, 1.3, length(fwidth(q * 5.2)));
      vec4 a = noise(q * 2.3), b = noise(q * 5.2 + 5.0);
      n = relief(n, a.yzw * 0.05 + b.yzw * 0.1 * keep);
      base *= 0.98 + 0.05 * a.x + 0.07 * (b.x - 0.5) * keep;
      rough += 0.05 * (b.x - 0.5) * keep;
    } else if (pattern == 11) {
      vec3 p = q * 0.62 + noise(q * 0.5).yzw * 0.22;
      float keep = 1.0 - smoothstep(0.3, 0.9, length(fwidth(p)));
      vec4 c = pebbles(p);
      n = relief(n, c.xyz * 0.55 * keep + noise(q * 3.5).yzw * 0.05 * (1.0 - smoothstep(0.4, 1.3, length(fwidth(q * 3.5)))));
      base *= 1.0 - 0.26 * c.w * keep;
      rough += 0.12 * c.w * keep;
    } else if (pattern == 12) {
      vec3 along = dot(own, grain) > 0.75 ? grain.yzx : grain;
      float t = dot(q, along) / 1.8 * 6.2832, keep = 1.0 - smoothstep(0.8, 2.6, fwidth(t));
      n = relief(n, along * cos(t) * 0.75 * keep);
      base *= 1.0 - 0.22 * (0.5 - 0.5 * sin(t)) * keep;
    }
    bool clear = kind == 7;
    vec3 worldN = normalize(smoothN * mat3(viewMatrix));
    float sun = lit(uKeyMap, uKeyMatrix, worldN, uBias.x, uKeyBlur), open = 1.0;
    // One direction at a time; the average over all is the share of the sky a point sees. Counting what is hidden keeps free faces calm.
    if (uDome.w > 0.5) open = 1.0 - 4.0 * max(dot(smoothN, uDome.xyz), 0.0) * (1.0 - lit(uDomeMap, uDomeMatrix, worldN, uBias.y, 0.0012));
    else if (uDome.w < -0.5) open = max(0.0, 1.0 - hidden(worldN, uBias.y * 3.0, 0.01));
    float nv = clamp(dot(n, eye), 0.02, 1.0), nl = max(dot(n, uKey), 0.0);
    vec3 f0 = mix(vec3(0.04), base, metal);
    if (clear) {
      // Rough ones scatter what is behind them.
      float f = 0.04 + 0.96 * pow(1.0 - clamp(dot(n, eye), 0.0, 1.0), 5.0), milk = smoothstep(0.1, 0.6, rough) * 0.42, tint = coat * 0.4;
      float a = clamp(0.13 + milk + tint + f, 0.0, 1.0);
      return vec4(env(reflect(-eye, n), rough) * f + base * (env(-eye, 0.5) * (0.09 + tint * 0.55) + env(n, 1.0) * (milk + tint * 0.35)), a);
    }
    vec3 seen = vec3(0.0);
    if (streaks > 0.0) {
      // The reflection smears across the lines.
      float total = 0.0;
      for (int i = -3; i <= 3; i++) {
        float t = float(i) / 3.0, w = exp(-2.2 * t * t);
        vec3 k = normalize(n + across * t * 0.42 * streaks);
        seen += w * env(reflect(-eye, k), rough * 0.8);
        total += w;
      }
      seen /= total;
    } else seen = env(normalize(mix(reflect(-eye, n), n, rough * rough * rough * rough)), rough);
    vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
    float a4 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
    vec2 ab = vec2(-1.04, 1.04) * a4 + r.zw;
    vec3 shine = seen * (f0 * ab.x + ab.y) * (0.35 + 0.65 * open);
    vec3 h = normalize(uKey + eye);
    float nh = max(dot(n, h), 0.0), a2 = pow(max(rough, 0.32), 4.0), dd = nh * nh * (a2 - 1.0) + 1.0;
    shine += uKeyColor * f0 * sun * nl * min(a2 / (dd * dd) / (4.0 * mix(nv, 1.0, 0.5)), 4.0) * 0.6;
    vec3 body = base * (1.0 - metal) * (env(n, 1.0) * open + uKeyColor * nl * sun);
    if (coat < 0.0) {
      // Light spreads inside: shaded sides and thin edges stay bright.
      vec3 deep = base * (env(n, 1.0) * 0.55 + env(-eye, 1.0) * 0.35 + uKeyColor * (0.28 + 0.3 * dot(n, uKey)) * (0.45 + 0.55 * sun)) * (0.6 + 0.4 * open);
      body = mix(body, deep, -coat);
    }
    vec3 c = body + shine;
    if (coat > 0.0) {
      float f = 0.04 + 0.96 * pow(1.0 - clamp(dot(smoothN, eye), 0.0, 1.0), 5.0);
      c = c * (1.0 - f) + env(reflect(-eye, smoothN), 0.05) * f * (0.35 + 0.65 * open);
    }
    return vec4(c * opacity, opacity);
  }`;

export interface SurfaceOptions { opacity?: number; /** Shows a picture projected onto the surface, see `decals.ts`. */ decal?: Record<string, THREE.IUniform> }

/** rgb: part colour, a: see `flags` */
export function surfaceMaterial(stateTexture: THREE.Texture | null, { opacity = 1, decal }: SurfaceOptions = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared, ...light, ...decal,
      uOpacity: { value: opacity },
      ...(stateTexture ? { uState: { value: stateTexture } } : { uOwn: { value: new THREE.Vector4(0.7, 0.7, 0.7, 0) } }),
    },
    defines: decal ? { DECAL: 1 } : {},
    side: THREE.DoubleSide,
    transparent: opacity < 1 || !!decal,
    premultipliedAlpha: !!decal,
    depthWrite: opacity >= 1 && !decal,
    // Behind edges and, each one step closer, faces and areas with a colour of their own
    polygonOffset: true,
    polygonOffsetFactor: 3,
    polygonOffsetUnits: 3,
    vertexShader: /* glsl */ `
      #include <batching_pars_vertex>
      ${state}
      attribute vec4 faceColor;
      varying vec3 vNormal, vWorld, vView;
      varying vec4 vColor;
      varying float vMark, vFree;
      #ifdef REAL
        varying vec3 vLocal, vOwnNormal;
        flat varying mat3 vFrame;
        flat varying float vLook, vGrain;
      #endif
      #ifdef DECAL
        uniform mat4 uPlace;
        uniform vec3 uFacing;
        varying vec4 vStamp;
      #endif
      void main() {
        ${place}
        vNormal = mat3(viewMatrix) * mat3(m) * normal;
        vView = (viewMatrix * world).xyz;
        vColor = vec4(mix(st.rgb, faceColor.rgb, step(0.002, faceColor.a) * step(mod(st.a, 8.0), 3.5)), 1.0);
        vMark = mod(st.a, 4.0);
        vFree = step(7.5, mod(st.a, 16.0));
        #ifdef REAL
          vLocal = position;
          vOwnNormal = normal;
          vFrame = mat3(viewMatrix) * mat3(m);
          vLook = mod(floor(st.a / 16.0), 512.0);
          vGrain = floor(st.a / 8192.0);
        #endif
        #ifdef DECAL
          vStamp = vec4((uPlace * vec4(position, 1.0)).xyz, dot(mat3(m) * normal, uFacing));
        #endif
      }`,
    fragmentShader: /* glsl */ `
      uniform vec4 uPlane; uniform float uClip, uOpacity, uFill;
      uniform vec3 uHover, uSelect, uCap;
      varying vec3 vNormal, vWorld, vView;
      varying vec4 vColor;
      varying float vMark, vFree;
      #ifdef REAL
        ${shading}
      #endif
      #ifdef DECAL
        uniform sampler2D uPicture;
        uniform vec3 uRight, uUp;
        /** x: engraved, y: how far from its plane it reaches, zw: size of a pixel */
        uniform vec4 uStamp;
        varying vec4 vStamp;
      #endif
      void main() {
        ${clip}
        vec3 color = vColor.rgb;
        float alpha = uOpacity;
        #ifdef DECAL
          if (vStamp.x < 0.0 || vStamp.x > 1.0 || vStamp.y < 0.0 || vStamp.y > 1.0 || abs(vStamp.z) > uStamp.y || vStamp.w < 0.12) discard;
          vec4 ink = texture2D(uPicture, vStamp.xy);
          vec2 slope = vec2(0.0);
          if (uStamp.x > 0.5) {
            slope = vec2(texture2D(uPicture, vStamp.xy + vec2(uStamp.z, 0)).a - texture2D(uPicture, vStamp.xy - vec2(uStamp.z, 0)).a,
              texture2D(uPicture, vStamp.xy + vec2(0, uStamp.w)).a - texture2D(uPicture, vStamp.xy - vec2(0, uStamp.w)).a);
            color *= 0.55;
          } else color = ink.rgb / max(ink.a, 0.004);
          alpha *= ink.a;
          if (alpha < 0.004) discard;
        #else
          if (uFill > 0.5 && !gl_FrontFacing && vFree < 0.5) {
            color = mix(color, uCap, 0.45);
            #ifdef REAL
              gl_FragColor = vec4(linear(color) * alpha, alpha);
            #else
              gl_FragColor = vec4(color, alpha);
            #endif
            return;
          }
        #endif
        vec3 eye = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-vView);
        vec3 n = normalize(vNormal);
        // Two-sided: open shells and mirrored parts are lit like solids.
        if (dot(n, eye) < 0.0) n = -n;
        #ifdef REAL
          // Parallel views borrow a little perspective for livelier reflections, but never look from behind the surface.
          if (isOrthographic) {
            eye = normalize(vec3(-vView.xy * uSpread, 1.0));
            eye = normalize(eye - n * min(dot(n, eye) - 0.02, 0.0));
          }
        #endif
        #ifdef DECAL
          n = normalize(n + mat3(viewMatrix) * (uRight * slope.x + uUp * slope.y) * 0.9);
        #endif
        #ifdef REAL
          #ifdef DECAL
            gl_FragColor = surface(linear(color) * 0.72, n, eye, uStamp.x > 0.5 ? vLook : 0.0, alpha);
          #else
            gl_FragColor = surface(linear(color), n, eye, vLook, alpha);
          #endif
        #else
          vec3 key = normalize(vec3(0.35, 0.55, 0.75)), fill = normalize(vec3(-0.6, 0.1, 0.5));
          float d = 0.34 + 0.52 * max(dot(n, key), 0.0) + 0.24 * max(dot(n, fill), 0.0) + 0.08 * n.y;
          float s = pow(max(dot(n, normalize(key + eye)), 0.0), 42.0) * 0.16;
          vec3 c = color;
          if (vMark > 1.5) c = mix(c, uSelect, 0.62);
          else if (vMark > 0.5) c = mix(c, uHover, 0.28);
          c = c * d + s;
          #ifdef DECAL
            c *= alpha;
          #endif
          gl_FragColor = vec4(c, alpha);
        #endif
      }`,
  });
}

/** Switches a surface between the technical and the realistic view. */
export function setReal(m: THREE.ShaderMaterial, on: boolean) {
  if ('REAL' in m.defines === on) return;
  if (on) m.defines.REAL = 1; else delete m.defines.REAL;
  m.premultipliedAlpha = on || 'DECAL' in m.defines;
  m.needsUpdate = true;
}

/** Only the depth, for shadows and for hiding what lies behind the model. */
export function depthMaterial(stateTexture: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uState: { value: stateTexture } },
    side: THREE.DoubleSide,
    colorWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 3,
    polygonOffsetUnits: 3,
    vertexShader: /* glsl */ `
      #include <batching_pars_vertex>
      ${state}
      varying vec3 vWorld; varying float vFree;
      void main() { ${place} vFree = step(7.5, mod(st.a, 16.0)); }`,
    fragmentShader: /* glsl */ `
      uniform vec4 uPlane; uniform float uClip; varying vec3 vWorld; varying float vFree;
      void main() { ${clip} gl_FragColor = vec4(1.0); }`,
  });
}

export function edgeMaterial(stateTexture: THREE.Texture | null, opacity = 1): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uOpacity: { value: opacity },
      uTint: { value: 0 },
      ...(stateTexture ? { uState: { value: stateTexture } } : { uOwn: { value: new THREE.Vector4(0.7, 0.7, 0.7, 0) } }),
    },
    transparent: opacity < 1,
    vertexShader: /* glsl */ `
      #include <batching_pars_vertex>
      ${state}
      varying vec3 vWorld; varying vec4 vState; varying float vFree;
      void main() { ${place} vState = vec4(st.rgb, mod(st.a, 4.0)); vFree = step(7.5, mod(st.a, 16.0)); }`,
    fragmentShader: /* glsl */ `
      uniform vec4 uPlane; uniform float uClip, uOpacity, uTint;
      uniform vec3 uEdge, uSelect;
      varying vec3 vWorld; varying vec4 vState; varying float vFree;
      void main() {
        ${clip}
        vec3 c = mix(uEdge, vState.rgb, uTint);
        gl_FragColor = vec4(vState.a > 1.5 ? mix(uEdge, uSelect, 0.75) : c, uOpacity);
      }`,
  });
}

/** Small squares for the points that can be caught, a few pixels in front of the edges they lie on. They appear once there is room around them. */
export function snapMaterial(color: string, uncut: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uColor: { value: new THREE.Color(color).convertLinearToSRGB() }, uSize: { value: 3 }, uNear: { value: 0 }, vFree: { value: uncut ? 1 : 0 } },
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uSize, uNear; attribute float gap; varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0), v = viewMatrix * w;
        vWorld = w.xyz;
        if (isOrthographic) v.z += uNear; else v.xyz *= 1.0 - uNear;
        gl_Position = projectionMatrix * v;
        gl_PointSize = uSize;
        if (gap > 0.0 && gap * 3.0 < 11.0 * uNear * (isOrthographic ? 1.0 : -v.z)) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec4 uPlane; uniform float uClip, vFree; uniform vec3 uColor; varying vec3 vWorld;
      void main() { ${clip} gl_FragColor = vec4(uColor, 1.0); }`,
  });
}

/** What a section has cut away, as if made of glass; the opposite of `clip`. Lines are not shaded. */
export function restMaterial(color: THREE.Color, opacity: number, lines: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uColor: { value: color }, uOpacity: { value: opacity } },
    defines: lines ? { LINES: 1 } : {},
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorld, vNormal;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        #ifndef LINES
          vNormal = mat3(viewMatrix) * mat3(modelMatrix) * normal;
        #endif
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec4 uPlane; uniform float uOpacity; uniform vec3 uColor; varying vec3 vWorld, vNormal;
      void main() {
        if (dot(vWorld, uPlane.xyz) <= uPlane.w) discard;
        float a = uOpacity;
        #ifndef LINES
          // Denser where the surface turns away, as with glass
          a *= 1.0 + 2.0 * pow(1.0 - abs(normalize(vNormal).z), 2.0);
        #endif
        gl_FragColor = vec4(uColor, a);
      }`,
  });
}

/** Hatching of cut surfaces: directions across the lines, as long as lines per unit */
export const hatch = { uFirst: { value: new THREE.Vector3() }, uSecond: { value: new THREE.Vector3() }, uHatch: { value: 0 } };
/** Cut surface; neighbouring parts are hatched in different directions, as on drawings. */
export function capMaterial(second: boolean): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uAcross: second ? hatch.uSecond : hatch.uFirst, uHatch: hatch.uHatch });
    s.vertexShader = `varying vec3 vCut;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCut = position;');
    s.fragmentShader = `varying vec3 vCut; uniform vec3 uAcross; uniform float uHatch;\n${s.fragmentShader}`.replace('#include <color_fragment>', `#include <color_fragment>
      if (uHatch > 0.5) {
        float at = dot(vCut, uAcross), wide = fwidth(at), line = abs(fract(at) - 0.5) / max(wide, 1e-6);
        float dark = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)) > 0.35 ? 0.0 : 1.0;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dark), 0.42 * (1.0 - smoothstep(0.4, 1.1, line)) * (1.0 - smoothstep(0.2, 0.5, wide)));
      }`);
  };
  return m;
}

/** Flat translucent overlay for picked faces. */
export function overlayMaterial(color: string, opacity: number, uncut = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uColor: { value: new THREE.Color(color).convertLinearToSRGB() }, uOpacity: { value: opacity }, vFree: { value: uncut ? 1 : 0 } },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform vec4 uPlane; uniform float uClip, uOpacity, vFree; uniform vec3 uColor; varying vec3 vWorld;
      void main() { ${clip} gl_FragColor = vec4(uColor, uOpacity); }`,
  });
}
