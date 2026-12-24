import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { LightId } from '../materials';
import { light, SKY } from './materials';
import type { Model } from './model';
import type { Room } from './room';

// The realistic view. Surroundings and main light are fixed to the viewer, as if
// the part were turned by hand in a studio. A still picture is the average of many
// drawings, each lit from another direction and shifted by less than a pixel: that
// yields soft shadows, darker corners and smooth edges. A moving view is a single
// drawing with shadows fixed to the parts, so that nothing flickers.

interface Preset {
  /** Main light: direction in view space, colour and size */
  key: [number, number, number]; color: string; power: number; size: number;
  exposure: number;
  sky: [string, number]; horizon: [string, number]; floor: [string, number];
  /** Lamps: direction, width, height, colour, brightness, soft rim */
  lamps: [[number, number, number], number, number, string, number, number][];
}

const PRESETS: Record<LightId, Preset> = {
  studio: {
    key: [-0.45, 0.8, 0.6], color: '#ffffff', power: 0.68, size: 0.16, exposure: 0.84,
    sky: ['#ffffff', 0.62], horizon: ['#f4f6f8', 0.56], floor: ['#d9dcdf', 0.4],
    lamps: [[[-0.5, 1, 0.55], 1.5, 1.1, '#ffffff', 4.6, 0.25], [[1, 0.25, 0.35], 0.5, 1.9, '#ffffff', 3.4, 0.3], [[-1, 0.1, -0.1], 0.35, 1.7, '#eef4ff', 2.6, 0.3], [[0.4, 0.05, 1], 1.5, 0.8, '#ffffff', 1.25, 0.8], [[0.1, 0.5, -1], 1.8, 0.35, '#ffffff', 2, 0.4], [[0.1, 0.94, -0.4], 2.2, 1, '#ffffff', 1, 1], [[0.82, -0.47, -0.33], 1.4, 1.4, '#ffffff', 0.75, 1]],
  },
  day: {
    key: [0.55, 0.75, 0.5], color: '#fff1d8', power: 1.7, size: 0.05, exposure: 0.84,
    sky: ['#5f9be6', 0.85], horizon: ['#e4eefb', 1.05], floor: ['#8d8674', 0.32],
    lamps: [[[0.55, 0.75, 0.5], 0.22, 0.22, '#fff0d0', 34, 0.5], [[-0.8, 0.45, -0.5], 1.4, 0.5, '#ffffff', 1.3, 0.9], [[0.2, 0.35, 1], 1.7, 0.4, '#ffffff', 0.7, 0.9]],
  },
  dark: {
    key: [-0.75, 0.6, 0.35], color: '#f4f8ff', power: 0.62, size: 0.1, exposure: 1.05,
    sky: ['#39424e', 0.14], horizon: ['#39424e', 0.3], floor: ['#39424e', 0.24],
    lamps: [[[-1, 0.35, 0.3], 0.26, 2.2, '#f2f7ff', 8, 0.35], [[1, 0.15, 0.05], 0.18, 2.4, '#dbe8ff', 6.5, 0.35], [[0.1, 1, 0.1], 1.9, 0.22, '#ffffff', 6, 0.4], [[0.45, 0.25, 1], 1.1, 0.4, '#e8f0ff', 1.1, 0.8], [[0.1, 0.94, -0.4], 2.2, 1, '#e8f0ff', 0.75, 1], [[0.82, -0.47, -0.33], 1.5, 1.5, '#dbe8ff', 0.42, 1], [[-0.82, -0.47, -0.33], 1.3, 1.3, '#dbe8ff', 0.12, 1]],
  },
  warm: {
    key: [0.6, 0.7, 0.55], color: '#ffe2b8', power: 0.95, size: 0.2, exposure: 0.9,
    sky: ['#f3e3cc', 0.5], horizon: ['#ecd6b6', 0.62], floor: ['#b98f68', 0.5],
    lamps: [[[0.9, 0.5, 0.45], 0.95, 1.2, '#ffe6bf', 4.6, 0.12], [[0.2, 1, 0.1], 0.5, 0.5, '#ffd9a0', 7, 0.5], [[-1, 0.2, 0.2], 0.5, 1.3, '#ffcf95', 1.5, 0.6], [[-0.3, 0.2, 1], 1, 0.5, '#fff0dc', 0.9, 0.8], [[0.1, 0.94, -0.4], 2.2, 1.1, '#fff0dc', 1.15, 1], [[0.82, -0.47, -0.33], 1.4, 1.4, '#ffe0b4', 0.75, 1]],
  },
};

const FULL = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Drawings averaged for a still picture */
export const SAMPLES = 64;

export interface Shot { scene: THREE.Scene; camera: THREE.OrthographicCamera | THREE.PerspectiveCamera; models: Model[]; bounds: THREE.Sphere; height: number; room?: Room | null }

/** From the studio (y up, z towards the viewer) into a room (z up), as the isometric view sees it */
const INTO = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 1, 0).normalize(), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, -1, 0).normalize()))
  // Lamps a little to the side, or both visible sides of a part would be equally bright
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -0.6));

export class Studio {
  private readonly rooms = new Map<LightId, THREE.WebGLRenderTarget>();
  private preset = PRESETS.studio;
  /** Main light and turn of the surroundings, before they are related to the view */
  private readonly sun = new THREE.Vector3(0, 0, 1);
  private readonly around = new THREE.Matrix4();
  private readonly key = shadow(2048);
  private readonly dome = shadow(1024);
  /** Shadows from all around for moving views, in tiles, and those to be drawn anew */
  private sky: THREE.WebGLRenderTarget | null = null;
  private old: number[] = [];
  private step = SKY;
  private readonly lamp = new THREE.OrthographicCamera();
  /** One drawing; the picture for a moving view; two to add up in turn */
  private frame: THREE.WebGLRenderTarget | null = null;
  private draft: THREE.WebGLRenderTarget | null = null;
  private sums: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private count = 0;
  /** Size of patterns, 1 is usual */
  grain = 1;
  private drafted = false;
  /** Pale floors and walls send much light back: a shorter exposure in rooms */
  private dim = 1;
  private readonly average = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: { uOld: { value: null }, uNew: { value: null }, uPart: { value: 1 } }, vertexShader: FULL, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    fragmentShader: /* glsl */ `uniform sampler2D uOld, uNew; uniform float uPart; varying vec2 vUv;
      void main() { gl_FragColor = mix(texture2D(uOld, vUv), min(texture2D(uNew, vUv), vec4(60.0)), uPart); }`,
  }));
  private readonly finish = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: { uDraft: { value: null }, uSum: { value: null }, uPart: { value: 1 }, uExposure: { value: 1 } }, vertexShader: FULL, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    // Khronos PBR neutral: keeps the colours of the parts, only softens highlights.
    fragmentShader: /* glsl */ `uniform sampler2D uDraft, uSum; uniform float uPart, uExposure; varying vec2 vUv;
      vec3 neutral(vec3 c) {
        float x = min(c.r, min(c.g, c.b)), o = x < 0.08 ? x - 6.25 * x * x : 0.04;
        c -= o;
        float p = max(c.r, max(c.g, c.b)), s = 0.76;
        if (p < s) return c;
        float d = 1.0 - s, q = 1.0 - d * d / (p + d - s);
        c *= q / p;
        return mix(c, vec3(q), 1.0 - 1.0 / (0.15 * (p - q) + 1.0));
      }
      void main() {
        vec4 t = mix(texture2D(uDraft, vUv), texture2D(uSum, vUv), uPart);
        if (t.a < 0.002) { gl_FragColor = vec4(0.0); return; }
        vec3 c = clamp(neutral(t.rgb / t.a * uExposure), 0.0, 1.0);
        c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
        // Less than one step of brightness, against bands in soft gradients
        c += (fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))) - 0.5) / 255.0;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0) * t.a, t.a);
      }`,
  }));

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** `turn`: degrees around the vertical of the picture */
  setLight(id: LightId, turn: number) {
    let room = this.rooms.get(id);
    this.preset = PRESETS[id];
    if (!room) this.rooms.set(id, (room = this.build(this.preset)));
    const a = THREE.MathUtils.degToRad(turn);
    light.uEnv.value = room.texture;
    light.uEnvLod.value = (room.texture.mipmaps?.length || 1) - 1;
    this.around.makeRotationY(-a);
    this.sun.set(...this.preset.key).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
    light.uKeyColor.value.set(this.preset.color).multiplyScalar(this.preset.power);
    this.reset();
  }

  private build(p: Preset): THREE.WebGLRenderTarget {
    const scene = new THREE.Scene(), color = ([c, k]: [string, number]) => new THREE.Color(c).multiplyScalar(k);
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 48, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: { uSky: { value: color(p.sky) }, uHorizon: { value: color(p.horizon) }, uFloor: { value: color(p.floor) } },
      vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 uSky, uHorizon, uFloor; varying vec3 vP;
        void main() { float y = normalize(vP).y; gl_FragColor = vec4(y > 0.0 ? mix(uHorizon, uSky, pow(y, 0.6)) : mix(uHorizon, uFloor, smoothstep(0.0, 0.35, -y)), 1.0); }`,
    })));
    for (const [dir, w, h, c, power, soft] of p.lamps) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 10, h * 10), new THREE.ShaderMaterial({
        side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { uColor: { value: color([c, power]) }, uSoft: { value: soft } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform vec3 uColor; uniform float uSoft; varying vec2 vUv;
          void main() { vec2 d = smoothstep(vec2(0.0), vec2(0.5 * uSoft), 0.5 - abs(vUv - 0.5)); gl_FragColor = vec4(uColor, d.x * d.y); }`,
      }));
      m.position.set(...dir).normalize().multiplyScalar(10);
      m.lookAt(0, 0, 0);
      scene.add(m);
    }
    const maker = new THREE.PMREMGenerator(this.renderer);
    const out = maker.fromScene(scene, 0, 0.1, 100, { size: 512 }) as unknown as THREE.WebGLRenderTarget;
    maker.dispose();
    for (const o of scene.children as THREE.Mesh[]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    return out;
  }

  /** The view has changed: begin a new picture. */
  reset() {
    this.count = 0;
    this.drafted = false;
  }

  get samples() {
    return this.count;
  }

  /** `smooth`: edges are smoothed within one drawing, for moving views. */
  private size(smooth: boolean) {
    const r = this.renderer, { x, y } = r.getDrawingBufferSize(new THREE.Vector2()), samples = smooth ? 4 : 0;
    if (this.frame?.width === x && this.frame.height === y && this.frame.samples === samples) return;
    this.drop();
    const make = (type: THREE.TextureDataType, depth = false) => new THREE.WebGLRenderTarget(x, y, { type, depthBuffer: depth, samples: depth ? samples : 0, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    const fine = r.extensions.has('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType;
    this.frame = make(THREE.HalfFloatType, true);
    this.draft = make(THREE.HalfFloatType, true);
    this.sums = [make(fine), make(fine)];
    this.reset();
  }

  private drop() {
    for (const t of [this.frame, this.draft, ...(this.sums ?? [])]) t?.dispose();
    this.frame = this.draft = this.sums = null;
  }

  /** Points the lamp at the parts from `dir` (world space); `matrix` leads into its picture. */
  private point({ center, radius }: THREE.Sphere, dir: THREE.Vector3, matrix: THREE.Matrix4) {
    const c = this.lamp, r = Math.max(radius, 1e-3) * 1.02;
    c.position.copy(center).addScaledVector(dir, r * 2);
    c.up.set(Math.abs(dir.z) > 0.9 ? 1 : 0, 0, Math.abs(dir.z) > 0.9 ? 0 : 1);
    c.lookAt(center);
    c.left = c.bottom = -r;
    c.right = c.top = r;
    c.near = r * 0.9;
    c.far = r * 3.1;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
  }

  /** Draws the depth of all solid parts for the lamp, `clear` ones too if wanted. */
  private depth({ scene, models, room }: Shot, target: THREE.WebGLRenderTarget, clear: boolean) {
    const seen = room?.mesh.visible;
    if (room) room.mesh.visible = false;
    models.forEach((m) => m.onlyDepth(true, clear));
    this.renderer.setRenderTarget(target);
    this.renderer.clear();
    if (models.length) this.renderer.render(scene, this.lamp);
    models.forEach((m) => m.onlyDepth(false, clear));
    if (room) room.mesh.visible = seen!;
  }

  /** The parts have changed. With `soon`, their shadows follow over the next few pictures. */
  outdated(soon = false) {
    this.step = soon && this.sky && !(this.old.length && this.step === SKY) ? 8 : SKY;
    this.old = Array.from({ length: SKY }, (_, i) => i);
  }

  /** Brings the shadows for moving views up to date. They stay with the parts, so nothing changes while the view turns. True if more is to come. */
  shade(shot: Shot): boolean {
    if (!shot.models.length) return false;
    this.sky ??= shadow(4096, 2048, true);
    const matrix = new THREE.Matrix4(), dir = new THREE.Vector3(), e = matrix.elements;
    for (const i of this.old.splice(0, this.step)) {
      // Evenly spread over the sphere
      const z = 1 - (2 * i + 1) / SKY, a = i * 2.39996323, s = Math.sqrt(1 - z * z);
      this.point(shot.bounds, dir.set(s * Math.cos(a), s * Math.sin(a), z), matrix);
      for (let k = 0; k < 3; k++) light.uSky.value[i * 3 + k].set(e[k], e[k + 4], e[k + 8], e[k + 12]);
      for (const box of [this.sky.viewport, this.sky.scissor]) box.set((i % 8) * 512, Math.floor(i / 8) * 512, 512, 512);
      this.sky.scissorTest = true;
      this.depth(shot, this.sky, i % 3 === 0);
    }
    light.uSkyMap.value = this.sky.depthTexture;
    this.renderer.setRenderTarget(null);
    return this.old.length > 0;
  }

  /** The light goes with the viewer or, in a room, stays where it is. */
  private aim({ room, camera }: Shot) {
    light.uKey.value.copy(this.sun);
    const turn = this.around.clone();
    light.uGround.value.set(0, 0, 0, 0);
    if (room) {
      const { glow } = room, k = this.preset.horizon[1] * 2.6;
      light.uGround.value.set(glow.r * k, glow.g * k, glow.b * k, 0.85);
      const into = room.mesh.quaternion.clone().multiply(INTO), view = new THREE.Quaternion().setFromRotationMatrix(camera.matrixWorld);
      light.uKey.value.applyQuaternion(into).applyQuaternion(view.clone().invert());
      turn.multiply(new THREE.Matrix4().makeRotationFromQuaternion(into.invert().multiply(view)));
    }
    light.uTurn.value.setFromMatrix4(turn);
  }

  /** Drawing number `n` of an average, or a single one. `steady`: with the shadows for moving views */
  private draw(shot: Shot, target: THREE.WebGLRenderTarget, n: number | null, steady = n === null) {
    this.aim(shot);
    this.dim = shot.room ? 0.9 : 1;
    const { bounds, camera, scene } = shot, key = light.uKey.value.clone(), soft = this.preset.size;
    // Evenly spread directions, in an order that is balanced from the start
    const part = (k: number) => (((n ?? 0) + 0.5) * k) % 1;
    if (n !== null) {
      const side = new THREE.Vector3(0.3, 0.2, 1).cross(key).normalize(), up = key.clone().cross(side), a = part(0.7548776662) * 2 * Math.PI, r = Math.sqrt(part(0.5698402910)) * soft;
      key.addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
    }
    light.uSpread.value = 0.55 / shot.height;
    light.uTex.value = 1 / THREE.MathUtils.clamp(bounds.radius / 60, 0.4, 5) / this.grain;
    light.uBias.value.set((bounds.radius / 2048) * 3.2, (bounds.radius / 1024) * 3.2);
    this.point(bounds, key.transformDirection(camera.matrixWorld), light.uKeyMatrix.value);
    this.depth(shot, this.key, n !== null && n % 3 === 0);
    light.uKeyMap.value = this.key.depthTexture;
    light.uKeyBlur.value = n === null ? soft * 0.09 : 0.0012;
    if (steady) this.shade(shot);
    light.uDome.value.w = steady && shot.models.length ? -1 : 0;
    const p = camera.projectionMatrix.elements, ortho = camera instanceof THREE.OrthographicCamera, old = ortho ? [p[12], p[13]] : [p[8], p[9]];
    if (n !== null) {
      const z = 1 - 2 * part(0.6180339887), a = part(0.7548776662) * 2 * Math.PI, s = Math.sqrt(1 - z * z), dir = new THREE.Vector3(s * Math.cos(a), s * Math.sin(a), z);
      if (!steady) {
        light.uDome.value.set(dir.x, dir.y, dir.z, 1);
        this.point(bounds, dir.transformDirection(camera.matrixWorld), light.uDomeMatrix.value);
        this.depth(shot, this.dome, n % 3 === 1);
        light.uDomeMap.value = this.dome.depthTexture;
      }
      const [x, y] = [(part(0.8191725134) - 0.5) * (2 / target.width), (part(0.6710436067) - 0.5) * (2 / target.height)];
      if (ortho) { p[12] += x; p[13] += y; } else { p[8] += x; p[9] += y; }
    }
    this.renderer.setRenderTarget(target);
    this.renderer.clear();
    this.renderer.render(scene, camera);
    if (ortho) [p[12], p[13]] = old; else [p[8], p[9]] = old;
    this.renderer.setRenderTarget(null);
  }

  /** One quick drawing, for views in motion. */
  sketch(shot: Shot) {
    this.size(true);
    this.draw(shot, this.draft!, null);
    this.drafted = true;
  }

  /** Improves the picture by one more drawing. */
  refine(shot: Shot, smooth: boolean, steady = false) {
    this.size(smooth);
    this.draw(shot, this.frame!, this.count, steady);
    const u = (this.average.material as THREE.ShaderMaterial).uniforms, [to, from] = this.sums!;
    u.uOld.value = from.texture;
    u.uNew.value = this.frame!.texture;
    u.uPart.value = 1 / ++this.count;
    this.renderer.setRenderTarget(to);
    this.average.render(this.renderer);
    this.renderer.setRenderTarget(null);
    this.sums!.reverse();
  }

  /** A small picture of its own, for samples of materials */
  ball(shot: Shot, target: THREE.WebGLRenderTarget) {
    const { width, height } = target;
    if (this.frame?.width !== width) {
      this.drop();
      this.frame = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4 });
      this.draft = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4 });
      this.sums = [new THREE.WebGLRenderTarget(1, 1), new THREE.WebGLRenderTarget(1, 1)];
    }
    this.draw(shot, this.draft!, null);
    this.count = 0;
    this.drafted = true;
    this.develop(target);
  }

  /** Brings the picture so far to the screen, or to `target`. */
  develop(target: THREE.WebGLRenderTarget | null = null) {
    const u = (this.finish.material as THREE.ShaderMaterial).uniforms;
    u.uDraft.value = this.draft!.texture;
    u.uSum.value = this.sums![1].texture;
    u.uPart.value = this.drafted ? THREE.MathUtils.clamp((this.count - 3) / 20, 0, 1) : 1; // the first few are too uneven
    u.uExposure.value = this.preset.exposure * this.dim;
    this.renderer.setRenderTarget(target);
    this.finish.render(this.renderer);
    this.renderer.setRenderTarget(null);
  }

  /** Frees what depends on the size of the picture. */
  dispose() {
    this.drop();
    this.rooms.forEach((r) => r.dispose());
    this.rooms.clear();
    for (const t of [this.key, this.dome, this.sky]) { t?.depthTexture?.dispose(); t?.dispose(); }
    for (const q of [this.average, this.finish]) { (q.material as THREE.Material).dispose(); q.dispose(); }
  }
}

function shadow(width: number, height = width, compare = false): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
  depthTexture.minFilter = depthTexture.magFilter = compare ? THREE.LinearFilter : THREE.NearestFilter;
  if (compare) depthTexture.compareFunction = THREE.LessEqualCompare;
  return new THREE.WebGLRenderTarget(width, height, { depthTexture, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
}
