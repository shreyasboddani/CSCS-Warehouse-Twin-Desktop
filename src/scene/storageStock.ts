import * as T from "three";
import { packCartons, storageBinSize } from "../domain/cartons";
import { indexItemMaster, isPhysicalStock, itemKey } from "../domain/itemMaster";
import type { ItemMasterEntry } from "../domain/itemMaster";
import type { Location, OperationalRecord } from "../domain/warehouse";

export function indexSceneStock(records: OperationalRecord[], itemMaster?: ItemMasterEntry[]) {
  const items = indexItemMaster(itemMaster);
  const stock = new Map<string, { item?: ItemMasterEntry; quantity: number }[]>();
  for (const record of records) {
    if (!isPhysicalStock(record)) continue;
    const row = { item: items.get(itemKey(record.sku, record.unit)), quantity: record.quantity };
    const location = stock.get(record.locationId);
    if (location) location.push(row);
    else stock.set(record.locationId, [row]);
  }
  return stock;
}

export function addStorageStock({
  root, geometry, cartonGeometry, carton, marker, proxy, bins, stock, pickIds, binsPerBay, angle = 0, deckOffset, compact,
}: {
  root: T.Group;
  geometry: T.BufferGeometry;
  cartonGeometry?: T.BufferGeometry;
  carton: T.Material;
  marker: T.Material;
  proxy: T.Material;
  bins: Location[];
  stock: ReturnType<typeof indexSceneStock>;
  pickIds: Map<T.InstancedMesh, Location[]>;
  binsPerBay: number;
  angle?: number;
  deckOffset: number;
  compact: boolean;
}) {
  const binSize = storageBinSize(binsPerBay);
  const { width, depth, height } = binSize;
  const sections = new Map<string, Location[]>();
  for (const location of bins) {
    // Restrict offscreen and off-ray instance work to short stretches of one rack face.
    const key = `${location.aisle}:${location.side}:${Math.floor((location.bay! - 1) / 8)}`;
    const section = sections.get(key);
    if (section) section.push(location);
    else sections.set(key, [location]);
  }
  const dummy = new T.Object3D();
  dummy.rotation.y = angle;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  type Box = [x: number, y: number, z: number, width: number, height: number, depth: number];
  type Part = { location: Location; box: Box };
  for (const section of sections.values()) {
    const boxes: Part[] = [], indicators: Part[] = [];
    const targets = section.map((location): Part => {
      const rows = stock.get(location.id);
      if (rows) {
        const packed = packCartons(rows, binSize);
        for (const b of packed.cartons) boxes.push({
          location,
          box: [b.x + b.width / 2, b.y + b.height / 2, b.z + b.depth / 2, b.width, b.height, b.depth],
        });
        if (packed.unrepresented) indicators.push({
          location,
          box: [location.side === "L" ? 0.52 : -0.52, 0.1, 0, 0.055, 0.095, depth * 0.72],
        });
      }
      return { location, box: [0, height / 2, 0, width, height, depth] };
    });
    addMesh(targets, proxy);
    addMesh(boxes, carton);
    addMesh(indicators, marker);
  }

  function addMesh(parts: Part[], material: T.Material) {
    if (!parts.length) return;
    const mesh = new T.InstancedMesh(material === carton && cartonGeometry ? cartonGeometry : geometry, material, parts.length);
    for (let i = 0; i < parts.length; i++) {
      const { location, box: [x, y, z, w, h, d] } = parts[i];
      dummy.position.set(location.x + cos * x + sin * z, location.y + deckOffset + y, location.z - sin * x + cos * z);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    const first = parts[0].location;
    mesh.name = material === proxy ? "Selection volumes" :
      `${material === carton ? "Cartons" : "Stock markers"} · Aisle ${first.aisle} ${first.side} · Bay ${first.bay}`;
    mesh.castShadow = material === carton && !compact;
    mesh.receiveShadow = material === carton;
    mesh.computeBoundingBox();
    const inverse = new T.Matrix4(), localRay = new T.Ray();
    const raycast = mesh.raycast.bind(mesh);
    mesh.raycast = (raycaster, hits) => {
      inverse.copy(mesh.matrixWorld).invert();
      localRay.copy(raycaster.ray).applyMatrix4(inverse);
      if (localRay.intersectsBox(mesh.boundingBox!)) raycast(raycaster, hits);
    };
    mesh.userData.floorId = parts[0].location.floorId;
    root.add(mesh);
    pickIds.set(mesh, parts.map((part) => part.location));
  }
}
