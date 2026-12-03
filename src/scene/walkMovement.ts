import type { Point2 } from "../domain/navigation";

export const walkEyeHeight = 1.72;
const turnSpeed = 1.85;
const pitchLimit = Math.PI * .42;
const gravity = 13;
const jumpVelocity = 3.7;

export const walkKeys = ["w", "a", "s", "d", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Shift", "Space"] as const;
type WalkKey = typeof walkKeys[number];

export function walkKey(event: Pick<KeyboardEvent, "code" | "key">): WalkKey | undefined {
  const key = /^Key[WASD]$/.test(event.code) ? event.code[3].toLowerCase() :
    event.code === "Space" || event.key === " " ? "Space" : event.key.toLowerCase() === "shift" ? "Shift" :
      event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return walkKeys.find(value => value === key);
}

export function clampWalkPitch(pitch: number) {
  return Math.max(-pitchLimit, Math.min(pitchLimit, pitch));
}

export function createWalkMotion() {
  const velocity = { x: 0, z: 0 };
  let height = 0, rise = 0;
  function stop() {
    velocity.x = 0;
    velocity.z = 0;
  }
  return {
    stop,
    reset() {
      stop();
      height = 0;
      rise = 0;
    },
    jump() {
      if (height === 0 && rise === 0) rise = jumpVelocity;
    },
    get active() {
      return height > 0 || rise !== 0 || Math.hypot(velocity.x, velocity.z) > .012;
    },
    step(position: Point2, yaw: number, pitch: number, keys: ReadonlySet<string>, dt: number,
      canOccupy: (point: Point2) => boolean) {
      const axis = (positive: WalkKey, negative: WalkKey) => Number(keys.has(positive)) - Number(keys.has(negative));
      yaw += axis("ArrowLeft", "ArrowRight") * turnSpeed * dt;
      pitch = clampWalkPitch(pitch + axis("ArrowUp", "ArrowDown") * turnSpeed * dt);
      const forward = axis("w", "s"), side = axis("d", "a");
      const input = forward !== 0 || side !== 0;
      const speed = (keys.has("Shift") ? 5.15 : 3.25) / Math.max(1, Math.hypot(forward, side));
      const targetX = (-Math.sin(yaw) * forward + Math.cos(yaw) * side) * speed;
      const targetZ = (-Math.cos(yaw) * forward - Math.sin(yaw) * side) * speed;
      const ease = 1 - Math.exp(-dt * (input ? 17 : 25));
      velocity.x += (targetX - velocity.x) * ease;
      velocity.z += (targetZ - velocity.z) * ease;
      if (Math.abs(velocity.x) < .009) velocity.x = 0;
      if (Math.abs(velocity.z) < .009) velocity.z = 0;
      let { x, z } = position;
      if (velocity.x) {
        const next = x + velocity.x * dt;
        if (canOccupy({ x: next, z })) x = next;
        else velocity.x = 0;
      }
      if (velocity.z) {
        const next = z + velocity.z * dt;
        if (canOccupy({ x, z: next })) z = next;
        else velocity.z = 0;
      }
      if (height || rise) {
        height += rise * dt - .5 * gravity * dt * dt;
        rise -= gravity * dt;
        if (height <= 0) {
          height = 0;
          rise = 0;
        }
      }
      return { x, z, yaw, pitch, height };
    },
  };
}
