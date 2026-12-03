import assert from "node:assert/strict";
import test from "node:test";
import { createWalkMotion, walkKey } from "../src/scene/walkMovement.ts";

test("walk arrows rotate without translating and WASD moves relative to the camera", () => {
  const motion = createWalkMotion();
  const origin = { x: 0, z: 0 };
  const clear = () => true;
  const look = motion.step(origin, 0, 0, new Set(["ArrowRight", "ArrowUp"]), .04, clear);
  assert.equal(look.x, 0);
  assert.equal(look.z, 0);
  assert.ok(look.yaw < 0 && look.pitch > 0);
  const move = motion.step(origin, -Math.PI / 2, look.pitch, new Set(["w", "Shift"]), .04, clear);
  assert.ok(move.x > .07 && Math.abs(move.z) < .001);
  const blocked = motion.step(move, -Math.PI / 2, look.pitch, new Set(["w"]), .04, () => false);
  assert.equal(blocked.x, move.x);
  assert.equal(blocked.z, move.z);
  assert.equal(walkKey({ code: "KeyW", key: "W" }), "w");
  assert.equal(walkKey({ code: "Space", key: " " }), "Space");
  assert.equal(walkKey({ code: "ArrowDown", key: "ArrowDown" }), "ArrowDown");
});

test("jump rises, lands exactly at eye height, and cannot jump again while airborne", () => {
  const motion = createWalkMotion();
  const dt = 1 / 120;
  motion.jump();
  let peak = 0;
  for (let frame = 0; frame < 90; frame++) {
    const pose = motion.step({ x: 0, z: 0 }, 0, 0, new Set(), dt, () => true);
    peak = Math.max(peak, pose.height);
    if (frame === 30) motion.jump();
    if (frame === 88) assert.equal(pose.height, 0);
  }
  assert.ok(peak > .45 && peak < .56);
  assert.equal(motion.active, false);
  motion.jump();
  assert.ok(motion.step({ x: 0, z: 0 }, 0, 0, new Set(), dt, () => true).height > 0);
  motion.reset();
  assert.equal(motion.active, false);
});
