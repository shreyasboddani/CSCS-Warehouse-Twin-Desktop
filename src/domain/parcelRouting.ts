import { localPoint } from "./design.js";
import type { DesignModule, DesignPoint } from "./design.js";

export const parcelDeck = (module: DesignModule) =>
  module.kind === "staging" ? .23 :
    ["induct", "palletize", "carousel", "lift"].includes(module.parcelStage ?? "") ? .9 : module.height;

export function parcelPort(module: DesignModule, side: "in" | "out", neighbor?: DesignModule) {
  if (side === "out" && module.parcelStage === "divert" && neighbor &&
    [module.exceptionTargetId, module.irregularTargetId].includes(neighbor.id)) {
    const right = localPoint(module, 1, 0);
    const projection = (neighbor.x - module.x) * (right.x - module.x) +
      (neighbor.z - module.z) * (right.z - module.z);
    return localPoint(module, Math.sign(projection) * module.width / 2, 0);
  }
  if (side === "in" && module.parcelStage === "turn" && neighbor) {
    const right = localPoint(module, 1, 0);
    const projection = (neighbor.x - module.x) * (right.x - module.x) +
      (neighbor.z - module.z) * (right.z - module.z);
    return localPoint(module, Math.sign(projection) * module.width / 2, 0);
  }
  return localPoint(module, 0, module.depth / 2 * (side === "in" ? -1 : 1));
}

const distance = (a: DesignPoint, b: DesignPoint) => Math.hypot(b.x - a.x, b.z - a.z);

export function parcelPathLength(points: DesignPoint[]) {
  return points.slice(1).reduce((total, point, index) => total + distance(points[index], point), 0);
}

export function parcelPose(points: DesignPoint[], fraction: number) {
  let remaining = parcelPathLength(points) * Math.max(0, Math.min(1, fraction));
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const length = distance(a, b);
    if (length > 0 && (remaining <= length || i === points.length - 1)) {
      const t = Math.min(1, remaining / length);
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t,
        heading: Math.atan2(b.x - a.x, b.z - a.z) };
    }
    remaining -= length;
  }
  return { ...points[0], heading: 0 };
}

export function parcelTurn(module: DesignModule, source: DesignModule) {
  const start = parcelPort(module, "in", source), end = parcelPort(module, "out");
  return Array.from({ length: 13 }, (_, i) => {
    const t = i / 12, before = 1 - t;
    return { x: before ** 2 * start.x + 2 * before * t * module.x + t ** 2 * end.x,
      z: before ** 2 * start.z + 2 * before * t * module.z + t ** 2 * end.z };
  });
}

export function parcelHandoff(source: DesignModule, target: DesignModule) {
  const exit = parcelPort(source, "out", target), entry = parcelPort(target, "in", source);
  const isBranch = source.parcelStage === "divert" &&
    [source.exceptionTargetId, source.irregularTargetId].includes(target.id);
  const deck = [exit, entry];
  return {
    deck,
    path: [
      ...(isBranch ? [{ x: source.x, z: source.z }] : []),
      ...deck,
      ...(!["staging", "quality"].includes(target.kind) ? [] : [{ x: target.x, z: target.z }]),
    ],
  };
}
