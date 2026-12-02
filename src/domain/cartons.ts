import type { ItemMasterEntry } from "./itemMaster.js";

type Volume = { x: number; y: number; z: number; width: number; height: number; depth: number };
type Stock = { item?: ItemMasterEntry; quantity: number };

export const maxCartonsPerBin = 32;
export const storageBinSize = (binsPerBay: number) => ({
  width: 0.98, depth: 2.12 / binsPerBay, height: 1.08,
});

/** Uses upright cartons and partitions free space so every stacked carton has support. */
export function packCartons(stock: Stock[], { width, depth, height }: ReturnType<typeof storageBinSize>) {
  const free: Volume[] = [{ x: -width / 2, y: 0, z: -depth / 2, width, height, depth }];
  const cartons: Volume[] = [];
  const gap = 0.008;
  let shown = 0;
  let total = 0;
  for (const { item, quantity } of stock) {
    total += quantity;
    if (!item) continue;
    const orientations = [[item.width, item.depth], [item.depth, item.width]];
    for (let unit = 0; unit < quantity && shown < maxCartonsPerBin; unit++) {
      let w = 0;
      let d = 0;
      const index = free.findIndex((space) => orientations.some(([across, along]) => {
        if (across > space.width || along > space.depth || item.height > space.height) return false;
        w = across;
        d = along;
        return true;
      }));
      if (index < 0) break;
      const [{ x, y, z, width, depth, height }] = free.splice(index, 1);
      const h = item.height;
      cartons.push({ x, y, z, width: w, height: h, depth: d });
      shown++;
      // Back and side spaces stay on the same shelf. The upper space is supported only by this carton.
      if (width > w + gap) free.push({ x: x + w + gap, y, z, width: width - w - gap, depth, height });
      if (depth > d + gap) free.push({ x, y, z: z + d + gap, width: w, depth: depth - d - gap, height });
      if (height > h) free.push({ x, y: y + h, z, width: w, depth: d, height: height - h });
    }
  }
  return { cartons, unrepresented: total - shown };
}
