// Where the camera is, as plain numbers. All of it can be tested without 3D.

export interface View {
  /** The point that it looks at. */
  x: number;
  y: number;
  z: number;
  /** Around that point, and up from the ground, in radians. */
  yaw: number;
  pitch: number;
  distance: number;
}

export interface Limits {
  near: number;
  far: number;
  /** How far the point may leave the middle. */
  reach: number;
  low: number;
  high: number;
}

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

export function eye(v: View): { x: number; y: number; z: number } {
  const flat = Math.cos(v.pitch) * v.distance;
  return { x: v.x + Math.sin(v.yaw) * flat, y: v.y + Math.sin(v.pitch) * v.distance, z: v.z + Math.cos(v.yaw) * flat };
}

export const turn = (v: View, dx: number, dy: number): View => ({ ...v, yaw: v.yaw - dx * 0.006, pitch: v.pitch + dy * 0.005 });

export const zoom = (v: View, by: number): View => ({ ...v, distance: v.distance * by });

/** Moves along the ground, so that it stays under the finger. */
export function slide(v: View, dx: number, dy: number, height: number): View {
  const scale = v.distance / height;
  const [right, back] = [-dx * scale, -dy * scale * 1.4];
  return { ...v, x: v.x + Math.cos(v.yaw) * right + Math.sin(v.yaw) * back, z: v.z - Math.sin(v.yaw) * right + Math.cos(v.yaw) * back };
}

export function within(v: View, l: Limits): View {
  const pull = Math.min(1, l.reach / Math.max(1e-6, Math.hypot(v.x, v.z)));
  return { ...v, x: v.x * pull, z: v.z * pull, pitch: clamp(v.pitch, l.low, l.high), distance: clamp(v.distance, l.near, l.far) };
}

const shortWay = (from: number, to: number) => {
  const d = (to - from) % (2 * Math.PI);
  return Math.abs(d) > Math.PI ? d - Math.sign(d) * 2 * Math.PI : d;
};

/** One step of a flight. It depends on the time, not on how often it is drawn. */
export function toward(v: View, goal: View, seconds: number, speed: number): View {
  const k = 1 - Math.exp(-seconds * speed);
  const step = (a: number, b: number) => a + (b - a) * k;
  return {
    x: step(v.x, goal.x),
    y: step(v.y, goal.y),
    z: step(v.z, goal.z),
    yaw: v.yaw + shortWay(v.yaw, goal.yaw) * k,
    pitch: step(v.pitch, goal.pitch),
    distance: step(v.distance, goal.distance),
  };
}

/** Too close to the goal to see a difference. */
export const near = (v: View, goal: View): boolean =>
  Math.hypot(v.x - goal.x, v.y - goal.y, v.z - goal.z, v.distance - goal.distance) < goal.distance * 0.002 &&
  Math.abs(shortWay(v.yaw, goal.yaw)) + Math.abs(v.pitch - goal.pitch) < 0.002;
