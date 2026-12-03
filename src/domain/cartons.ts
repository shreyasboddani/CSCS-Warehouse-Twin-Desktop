import type { CartonStyle, ItemMasterEntry } from "./itemMaster.js";

type Volume = { x: number; y: number; z: number; width: number; height: number; depth: number };
type Stock = { item?: ItemMasterEntry; quantity: number };
type Carton = Volume & { style: Exclude<CartonStyle, "auto">; units: number };
type Size = Pick<ItemMasterEntry, "width" | "height" | "depth">;
const packageShapes = new WeakMap<ItemMasterEntry, Map<string, Size[]>>();

export const maxCartonsPerBin = 32;
export const storageBinSize = (binsPerBay: number) => ({
  width: 0.98, depth: 2.12 / binsPerBay, height: 1.08,
});

function cartonDimensions(item: ItemMasterEntry, units: number, shelf: Size): Size[] {
  if (units === 1) return [item];
  let cache = packageShapes.get(item);
  if (!cache) {
    cache = new Map();
    packageShapes.set(item, cache);
  }
  const key = `${item.width}/${item.depth}/${item.height}/${shelf.width}/${shelf.depth}/${shelf.height}/${units}`;
  const stored = cache.get(key);
  if (stored) return stored;
  const choices: { size: Size; score: number }[] = [];
  const horizontalLimit = Math.max(shelf.width, shelf.depth) - .012;
  const maxColumns = Math.min(units, Math.floor(horizontalLimit / item.width));
  const maxRows = Math.floor(horizontalLimit / item.depth);
  for (let columns = 1; columns <= maxColumns; columns++) {
    for (let rows = 1; rows <= Math.min(maxRows, Math.ceil(units / columns)); rows++) {
      const layers = Math.ceil(units / (columns * rows));
      const width = item.width * columns + .012;
      const depth = item.depth * rows + .012;
      const height = item.height * layers + .012;
      if (height > shelf.height || !((width <= shelf.width && depth <= shelf.depth) ||
          (depth <= shelf.width && width <= shelf.depth))) continue;
      const footprint = width * depth;
      const waste = columns * rows * layers / units;
      choices.push({ size: { width, depth, height }, score: waste * (footprint * .5 + width * height + depth * height) });
    }
  }
  const shapes = choices.sort((a, b) => a.score - b.score).slice(0, 10).map(({ size }) => size);
  if (cache.size >= 128) cache.clear();
  cache.set(key, shapes);
  return shapes;
}

/** Uses upright cartons and partitions free space so every stacked carton has support. */
export function packCartons(stock: Stock[], { width, depth, height }: ReturnType<typeof storageBinSize>) {
  const shelf = { width, depth, height };
  const free: Volume[] = [{ x: -width / 2, y: 0, z: -depth / 2, width, height, depth }];
  const cartons: Carton[] = [];
  const gap = 0.008;
  let shown = 0;
  let total = 0;
  for (const { item, quantity } of stock) {
    total += quantity;
    if (!item) continue;
    const eaches = /^(ea|each|eaches|unit|units|piece|pieces|pcs)$/i.test(item.unit);
    const small = Math.max(item.width, item.depth, item.height) <= .165;
    const manual = item.packaging?.unitsPerCarton;
    let target = manual ?? (eaches && small && quantity >= 4 ? 8 : 1);
    const style = item.packaging?.style && item.packaging.style !== "auto" ? item.packaging.style : "kraft";
    for (let remaining = quantity; remaining > 0 && cartons.length < maxCartonsPerBin;) {
      let units = Math.min(target, remaining);
      let index = -1, w = 0, d = 0, h = 0;
      do {
        const shapes = cartonDimensions(item, units, shelf);
        index = free.findIndex((space) => shapes.some((size) => {
          if (size.height > space.height) return false;
          if (size.width <= space.width && size.depth <= space.depth) [w, d] = [size.width, size.depth];
          else if (size.depth <= space.width && size.width <= space.depth) [w, d] = [size.depth, size.width];
          else return false;
          h = size.height;
          return true;
        }));
        if (index >= 0 || manual || units === 1) break;
        units -= 1;
      } while (units > 0);
      if (index < 0) break;
      const [{ x, y, z, width, depth, height }] = free.splice(index, 1);
      cartons.push({ x, y, z, width: w, height: h, depth: d, style, units });
      shown += units;
      remaining -= units;
      if (!manual) target = units;
      // Back and side spaces stay on the same shelf. The upper space is supported only by this carton.
      if (width > w + gap) free.push({ x: x + w + gap, y, z, width: width - w - gap, depth, height });
      if (depth > d + gap) free.push({ x, y, z: z + d + gap, width: w, depth: depth - d - gap, height });
      if (height > h) free.push({ x, y: y + h, z, width: w, depth: d, height: height - h });
    }
  }
  return { cartons, unrepresented: total - shown };
}
