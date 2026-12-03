import { Box3, Vector3 } from "three";

export type FacilityView = "orbit" | "plan" | "side";

export function facilityBounds(width: number, depth: number, height: number, yard = 0) {
  return new Box3(new Vector3(-width / 2 - yard, -.65, -depth / 2 - yard),
    new Vector3(width / 2 + yard, height + .5, depth / 2 + yard));
}

/** Fits the actual projected bounds, including the long end of a narrow facility. */
export function frameFacility(bounds: Box3, aspect: number, view: FacilityView, verticalFov: number) {
  const target = bounds.getCenter(new Vector3());
  const offset = view === "plan" ? new Vector3(0, 1, 0)
    : view === "side" ? new Vector3(0, 0, 1) : new Vector3(.48, .63, .86).normalize();
  const up = view === "plan" ? new Vector3(0, 0, -1) : new Vector3(0, 1, 0);
  const right = up.clone().cross(offset).normalize();
  const vertical = offset.clone().cross(right);
  const tangent = Math.tan(verticalFov * Math.PI / 360);
  let distance = 0, screenHeight = 0;
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        const point = new Vector3(x, y, z).sub(target);
        const halfHeight = Math.max(Math.abs(point.dot(right)) / aspect, Math.abs(point.dot(vertical)));
        screenHeight = Math.max(screenHeight, halfHeight);
        distance = Math.max(distance, point.dot(offset) + halfHeight * 1.13 / tangent);
      }
    }
  }
  return { target, position: target.clone().addScaledVector(offset, distance + 2),
    height: Math.max(5, screenHeight * 2.20) };
}
