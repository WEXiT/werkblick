import * as THREE from 'three';
import { ROOMS, type RoomId } from '../materials';
import { light, setReal, shading, SKY } from './materials';

// The room a part can be shown in: a floor and four walls with the part in the middle. They
// are seen from inside only, so that the walls in front never hide the part, and turning the
// view shows one after the other. All sizes go with the part.

/** Distance of the walls from the middle and their height, in radii of the part. Close to the part the
 *  room goes on to `FAR` where its walls towards the viewer are missing, so that no gap shows there. */
const HALF = 2.4, HIGH = 3.6, FAR = 12;
/** Height of the view, in radii of the part, from which on the room is seen as a whole, and where that is complete */
const WHOLE = [4.4, 6] as const;
/** Light the floors send back */
const GLOW = ['#000', '#dcdee0', '#9b9c9b', '#b08a63', '#4a4e54'];
/** What the part stands on: bottom, top, front, back, left, right */
const UP = [[0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0]] as const;

export class Room {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly up = new THREE.Vector3(0, 0, 1);
  /** Encloses the room */
  readonly extent = new THREE.Sphere();
  readonly glow = new THREE.Color();
  on = false;

  constructor() {
    const position: number[] = [], normal: number[] = [];
    const wall = (o: number[], u: number[], v: number[], n: number[]) => {
      for (const [a, b] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) { position.push(...o.map((x, i) => x + a * u[i] + b * v[i])); normal.push(...n); }
    };
    wall([0, -FAR, 0], [FAR, 0, 0], [0, 2 * FAR, 0], [0, 0, 1]);
    wall([0, HALF, 0], [FAR, 0, 0], [0, 0, HIGH], [0, -1, 0]);
    wall([0, -HALF, 0], [-FAR, 0, 0], [0, 0, HIGH], [0, 1, 0]);
    wall([-HALF, 0, 0], [0, FAR, 0], [0, 0, HIGH], [1, 0, 0]);
    wall([HALF, 0, 0], [0, -FAR, 0], [0, 0, HIGH], [-1, 0, 0]);
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(position, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    this.mesh = new THREE.Mesh(g, material());
    this.mesh.frustumCulled = this.mesh.visible = false;
    const at = new THREE.Vector3();
    this.mesh.onBeforeRender = (_r, _s, camera) => {
      const c = camera as THREE.OrthographicCamera | THREE.PerspectiveCamera;
      const seen = c instanceof THREE.PerspectiveCamera
        ? 2 * at.setFromMatrixPosition(c.matrixWorld).distanceTo(this.mesh.position) * Math.tan(THREE.MathUtils.degToRad(c.fov / 2)) / c.zoom
        : (c.top - c.bottom) / c.zoom;
      this.mesh.material.uniforms.uMore.value = 1 - THREE.MathUtils.smoothstep(seen / this.mesh.scale.x, ...WHOLE);
    };
  }

  /** Puts the room around the parts in `box`; `base` is the number of the side they stand on. */
  set(id: RoomId, base: number, box: THREE.Box3, real: boolean) {
    this.up.fromArray(UP[base] ?? UP[0]);
    this.on = this.mesh.visible = id !== 'none' && !box.isEmpty();
    if (!this.on) return;
    const { mesh, up } = this, ball = box.getBoundingSphere(new THREE.Sphere()), r = Math.max(ball.radius, 1e-3);
    const low = Math.min(up.dot(box.min), up.dot(box.max));
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), up);
    // A hair below the part, whose lowest faces would otherwise flicker
    mesh.position.copy(ball.center).addScaledVector(up, low - up.dot(ball.center) - r * 0.002);
    mesh.scale.setScalar(r);
    mesh.updateMatrixWorld();
    this.extent.set(ball.center, r * Math.hypot(FAR, FAR, HIGH));
    const style = ROOMS.findIndex(([x]) => x === id);
    mesh.material.uniforms.uStyle.value = style;
    this.glow.set(GLOW[style]);
    setReal(mesh.material, real);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

function material() {
  return new THREE.ShaderMaterial({
    uniforms: { ...light, uStyle: { value: 1 }, uMore: { value: 1 } },
    polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4,
    vertexShader: /* glsl */ `
      varying vec3 vNormal, vWorld, vView, vRoom, vSide;
      flat varying vec2 vFront;
      #ifdef REAL
        varying vec3 vLocal, vOwnNormal;
        flat varying mat3 vFrame;
        flat varying float vLook, vGrain;
      #endif
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vRoom = position; vSide = normal; vWorld = world.xyz;
        vNormal = normalMatrix * normal;
        vView = (viewMatrix * world).xyz;
        // Walls the viewer looks at from behind are missing.
        if (isOrthographic) {
          vec2 to = normalize(transpose(mat3(modelMatrix)) * vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z)).xy;
          vFront = sign(to) * step(1e-4, abs(to));
        } else {
          vec2 to = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xy;
          vFront = sign(to) * step(${HALF.toFixed(1)}, abs(to));
        }
        #ifdef REAL
          vLocal = position; vOwnNormal = normal; vFrame = mat3(1.0); vLook = vGrain = 0.0;
        #endif
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */ `
      uniform int uStyle;
      /** How much there is of the room beyond its missing walls */
      uniform float uMore;
      varying vec3 vNormal, vWorld, vView, vRoom, vSide;
      /** Sides on which the viewer is outside the room: 1, -1 or 0 for neither */
      flat varying vec2 vFront;
      #ifdef REAL
        ${shading}
      #else
        uniform highp sampler2DShadow uSkyMap;
        uniform vec4 uSky[${SKY * 3}];
        /** Soft shadow right below the part */
        float below(vec3 up) {
          float turn = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))), sum = 0.0, all_ = 0.0;
          for (int i = 0; i < ${SKY}; i++) {
            vec4 depth = uSky[i * 3 + 2], at = vec4(vWorld, 1.0);
            float c = dot(up, -normalize(depth.xyz));
            if (c < 0.62) continue;
            all_ += 10.0;
            for (int k = 0; k < 10; k++) {
              float a = turn + float(k) * 2.39996, r = 0.09 * sqrt((float(k) + 0.5) / 10.0);
              vec2 p = vec2(dot(uSky[i * 3], at), dot(uSky[i * 3 + 1], at)) + r * vec2(cos(a), sin(a));
              if (any(lessThan(p, vec2(0.002))) || any(greaterThan(p, vec2(0.998)))) continue;
              sum += 1.0 - texture(uSkyMap, vec3((p + vec2(i % 8, i / 8)) / vec2(8.0, 4.0), min(dot(depth, at), 1.0)));
            }
          }
          return sum / max(all_, 1.0);
        }
      #endif
      float rnd(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float soft(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(rnd(i), rnd(i + vec2(1, 0)), f.x), mix(rnd(i + vec2(0, 1)), rnd(i + vec2(1, 1)), f.x), f.y);
      }
      float cloud(vec2 p) { return soft(p) * 0.5 + soft(p * 2.1 + 3.0) * 0.25 + soft(p * 4.3 + 7.0) * 0.15 + soft(p * 9.1 + 1.0) * 0.1; }
      /** Joint around d = 0, never thinner than a pixel but paler then */
      float joint(float d, float w) { float f = max(fwidth(d), 1e-5); return (1.0 - smoothstep(max(w, f) - f * 0.5, max(w, f) + f * 0.5, abs(d))) * min(1.0, w / f); }
      float fine(vec2 p) { return 1.0 - smoothstep(0.4, 1.2, length(fwidth(p))); }
      void main() {
        bool ground = vSide.z > 0.5;
        vec2 past = step(${(HALF + 1e-3).toFixed(4)}, abs(vRoom.xy));
        if (past.x + past.y > 0.0 && (dot(past, abs(sign(vRoom.xy) - vFront)) > 0.0 || uMore <= fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))))) discard;
        vec2 p = ground ? vRoom.xy : vec2(abs(vSide.x) > 0.5 ? vRoom.y : vRoom.x, vRoom.z);
        vec3 color; float gloss = 0.0, rough = 0.6;
        if (uStyle == 1) {
          color = ground ? vec3(0.9, 0.905, 0.91) : vec3(0.93, 0.935, 0.94);
          gloss = ground ? 0.5 : 0.0; rough = 0.3;
        } else if (uStyle == 2) {
          if (ground) {
            color = vec3(0.6, 0.605, 0.6) * (0.88 + 0.24 * cloud(p * 1.4)) * (0.95 + 0.1 * mix(0.5, soft(mat2(0.8, 0.6, -0.6, 0.8) * p * 31.0) * 0.55 + soft(mat2(0.6, -0.8, 0.8, 0.6) * p * 67.0) * 0.45, fine(p * 45.0)));
            vec2 slab = abs(fract(p / 2.5) - 0.5) * 2.5 - 1.25;
            color *= 1.0 - 0.45 * max(joint(slab.x, 0.012), joint(slab.y, 0.012));
            gloss = 0.35; rough = 0.45;
          } else {
            // Bricks painted white above a low grey band
            vec2 b = vec2(p.x / 0.62, p.y / 0.2); b.x += 0.5 * mod(floor(b.y), 2.0);
            vec2 d = (abs(fract(b) - 0.5) - 0.5) * vec2(0.62, 0.2);
            color = mix(vec3(0.83, 0.83, 0.81), vec3(0.5, 0.52, 0.54), 1.0 - smoothstep(0.599, 0.601, p.y));
            color *= (0.95 + 0.08 * rnd(floor(b))) * (1.0 - 0.17 * max(joint(d.x, 0.01), joint(d.y, 0.01)));
          }
        } else if (uStyle == 3) {
          if (ground) {
            float row = floor(p.y / 0.42), at = p.x / 3.2 + rnd(vec2(row, 4.0)) * 7.0, plank = floor(at), tone = rnd(vec2(plank, row));
            vec2 g = vec2(p.x * 0.9 + tone * 40.0, p.y * 14.0 + tone * 90.0);
            float grain = mix(0.5, cloud(g + soft(g * vec2(0.6, 0.1)) * 2.0), fine(g));
            color = mix(vec3(0.55, 0.42, 0.3), vec3(0.74, 0.6, 0.45), 0.45 * tone + 0.55 * grain);
            color *= 1.0 - 0.6 * max(joint((abs(fract(p.y / 0.42) - 0.5) - 0.5) * 0.42, 0.006), joint((abs(fract(at) - 0.5) - 0.5) * 3.2, 0.006));
            gloss = 0.55; rough = 0.35;
          } else {
            color = vec3(0.9, 0.87, 0.82);
            float board = 1.0 - smoothstep(0.279, 0.281, p.y);
            color = mix(color, vec3(0.96), board) * (1.0 - 0.3 * joint(p.y - 0.28, 0.012));
          }
        } else {
          color = ground ? vec3(0.21, 0.22, 0.235) : vec3(0.27, 0.285, 0.305);
          if (ground) {
            vec2 tile = abs(fract(p / 1.6) - 0.5) * 1.6 - 0.8;
            color *= (0.95 + 0.1 * rnd(floor(p / 1.6))) * (1.0 - 0.4 * max(joint(tile.x, 0.008), joint(tile.y, 0.008)));
            gloss = 1.0; rough = 0.16;
          }
        }
        // Corners get less light.
        vec2 side = sign(vRoom.xy) + step(vRoom.xy, vec2(0.0)) * step(0.0, vRoom.xy), wall = max(vec2(0.0), ${HALF.toFixed(1)} - abs(vRoom.xy));
        // No corner where the wall is missing and the room goes on
        wall += 20.0 * uMore * (1.0 - min(vec2(1.0), abs(side - vFront)));
        float open = 1.0 - 0.3 * exp(-2.5 * (ground ? min(wall.x, wall.y) : min(vRoom.z, abs(vSide.x) > 0.5 ? wall.y : wall.x)));
        #ifdef REAL
          vec3 eye = isOrthographic ? normalize(vec3(-vView.xy * uSpread, 1.0)) : normalize(-vView), n = normalize(vNormal), base = linear(color) * 0.82;
          vec3 worldN = normalize(n * mat3(viewMatrix));
          float sun = lit(uKeyMap, uKeyMatrix, worldN, uBias.x, uKeyBlur * 1.5);
          // Only what the part takes away is sampled: free areas stay calm while the view moves.
          // On walls, which the part never touches, the single shadows would only show as blotches.
          if (ground && uDome.w > 0.5) open -= 4.0 * max(dot(n, uDome.xyz), 0.0) * (1.0 - lit(uDomeMap, uDomeMatrix, worldN, uBias.y, 0.004));
          else if (ground && uDome.w < -0.5) open -= hidden(worldN, uBias.y, 0.035);
          vec3 around = env(n, 1.0);
          // Walls get the light the rest of the room sends back, which has no colour of its own.
          if (!ground) around = mix(around, vec3(dot(around, vec3(0.2126, 0.7152, 0.0722))), 0.8) * 1.5;
          vec3 c = base * (around * open + uKeyColor * max(dot(n, uKey), 0.0) * sun);
          float f = 0.04 + 0.96 * pow(1.0 - clamp(dot(n, eye), 0.0, 1.0), 5.0);
          c += env(reflect(-eye, n), rough) * f * gloss * max(0.0, 0.4 + 0.6 * open);
          gl_FragColor = vec4(c, 1.0);
        #else
          if (ground) open *= 1.0 - 0.45 * below(normalize(vNormal * mat3(viewMatrix)));
          gl_FragColor = vec4(color * open * (ground ? 1.0 : abs(vSide.x) > 0.5 ? 0.95 : 0.9), 1.0);
        #endif
      }`,
  });
}
