import * as THREE from 'three';

const FOV = 30;

/** Camera state independent of the projection: target, orientation, view height. */
export class CameraRig {
  readonly ortho = new THREE.OrthographicCamera();
  readonly persp = new THREE.PerspectiveCamera(FOV);
  readonly target = new THREE.Vector3();
  readonly rotation = new THREE.Quaternion();
  height = 100;
  perspective = false;
  private animation: { from: Pose; to: Pose; start: number } | null = null;

  get camera(): THREE.OrthographicCamera | THREE.PerspectiveCamera {
    return this.perspective ? this.persp : this.ortho;
  }

  get direction() {
    return new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
  }

  /** Writes the pose to the active camera. `scene` bounds the depth range. */
  update(aspect: number, scene: THREE.Sphere, closest = 0.002) {
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(this.rotation);
    const r = Math.max(scene.radius, 1e-3) * 1.3; // includes dimension lines beside the model
    const c = this.camera;
    const distance = this.perspective ? this.height / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) : r * 2 + this.target.distanceTo(scene.center);
    c.position.copy(this.target).addScaledVector(back, distance);
    c.quaternion.copy(this.rotation);
    const depth = c.position.clone().sub(scene.center).dot(back);
    if (c instanceof THREE.PerspectiveCamera) {
      c.aspect = aspect;
      c.near = Math.max(depth - r, distance * closest, 1e-4);
      c.far = Math.max(depth + r, c.near * 1.01);
    } else {
      c.top = this.height / 2;
      c.bottom = -c.top;
      c.right = c.top * aspect;
      c.left = -c.right;
      c.near = depth - r;
      c.far = depth + r;
    }
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  /** With `upright`, that direction stays up and the horizon level. */
  rotate(dx: number, dy: number, pivot: THREE.Vector3, upright?: THREE.Vector3) {
    this.animation = null;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.rotation);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.rotation);
    if (upright) {
      const slope = Math.asin(THREE.MathUtils.clamp(this.direction.dot(upright), -1, 1)), most = Math.PI / 2 - 0.02;
      dy = slope - THREE.MathUtils.clamp(slope - dy, -most, most);
      up.copy(upright);
    }
    const q = new THREE.Quaternion().setFromAxisAngle(up, -dx).multiply(new THREE.Quaternion().setFromAxisAngle(right, -dy));
    this.rotation.premultiply(q).normalize();
    this.target.sub(pivot).applyQuaternion(q).add(pivot);
  }

  /** `dx`, `dy` in fractions of the view height. */
  pan(dx: number, dy: number) {
    this.animation = null;
    this.target.add(new THREE.Vector3(-dx * this.height, dy * this.height, 0).applyQuaternion(this.rotation));
  }

  /** Zooms towards a point given relative to the view centre. */
  zoom(factor: number, dx: number, dy: number, limit: number) {
    this.animation = null;
    const next = THREE.MathUtils.clamp(this.height * factor, limit * 1e-5, limit * 20);
    const k = 1 - next / this.height;
    this.pan(-dx * k, -dy * k);
    this.height = next;
  }

  animateTo(to: Partial<Pose>) {
    this.animation = { from: this.pose(), to: { ...this.pose(), ...to }, start: performance.now() };
  }

  pose(): Pose {
    return { target: this.target.clone(), rotation: this.rotation.clone(), height: this.height };
  }

  /** Advances a running transition; returns whether another frame is needed. */
  step(now: number): boolean {
    const a = this.animation;
    if (!a) return false;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = still ? 1 : Math.min(1, Math.max(0, (now - a.start) / 260));
    const e = 1 - (1 - t) ** 3;
    this.target.lerpVectors(a.from.target, a.to.target, e);
    this.rotation.slerpQuaternions(a.from.rotation, a.to.rotation, e);
    this.height = a.from.height * (a.to.height / a.from.height) ** e;
    if (t >= 1) this.animation = null;
    return t < 1;
  }
}

export interface Pose { target: THREE.Vector3; rotation: THREE.Quaternion; height: number }

export type StandardView = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso';

/** Orientation looking along `dir` with `up` pointing upwards. */
export function lookAlong(dir: THREE.Vector3, up: THREE.Vector3): THREE.Quaternion {
  const safe = Math.abs(dir.clone().normalize().dot(up.clone().normalize())) > 0.999
    ? new THREE.Vector3(0, 1, 0).cross(dir).lengthSq() > 1e-6 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0) : up;
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), dir, safe));
}

const Z = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);
export const VIEWS: Record<StandardView, THREE.Quaternion> = {
  front: lookAlong(new THREE.Vector3(0, 1, 0), Z),
  back: lookAlong(new THREE.Vector3(0, -1, 0), Z),
  left: lookAlong(new THREE.Vector3(1, 0, 0), Z),
  right: lookAlong(new THREE.Vector3(-1, 0, 0), Z),
  top: lookAlong(new THREE.Vector3(0, 0, -1), Y),
  bottom: lookAlong(new THREE.Vector3(0, 0, 1), Y.clone().negate()),
  iso: lookAlong(new THREE.Vector3(-1, 1, -0.82), Z),
};
