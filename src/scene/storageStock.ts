import * as T from "three";
import { packCartons, storageBinSize } from "../domain/cartons";
import { indexItemMaster, isPhysicalStock, itemKey } from "../domain/itemMaster";
import type { ItemMasterEntry } from "../domain/itemMaster";
import type { Location, OperationalRecord } from "../domain/warehouse";
import type { CartonStyle } from "../domain/itemMaster";

type Style = Exclude<CartonStyle, "auto">;
type MaterialResources = { materials: Set<T.Material>; textures: Set<T.Texture> };
const packageTextures = new Map<"white" | "crate", T.CanvasTexture>();

function packageTexture(style: "white" | "crate") {
  const cached = packageTextures.get(style);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const crate = style === "crate";
  ctx.fillStyle = crate ? "#a67c50" : "#edece2";
  ctx.fillRect(0, 0, 256, 256);
  if (crate) {
    for (let y = 0; y < 256; y += 43) {
      ctx.fillStyle = "#6a4835";
      ctx.fillRect(0, y, 256, 2);
      ctx.fillStyle = "#bf9f74";
      ctx.fillRect(0, y + 2, 256, 2);
    }
    for (let i = 0; i < 100; i++) {
      const y = (i * 19.37) % 256;
      ctx.strokeStyle = i % 2 ? "#61442c44" : "#f7d7a943";
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(50, y + Math.sin(i) * 9, 190, y - Math.cos(i) * 7, 256, y + 3);
      ctx.stroke();
    }
    ctx.fillStyle = "#8b653e";
    for (const x of [10, 223]) ctx.fillRect(x, 0, 23, 256);
    ctx.fillStyle = "#484742";
    for (const x of [21, 235]) for (const y of [22, 108, 190, 235]) {
      ctx.beginPath();
      ctx.arc(x, y, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.fillStyle = "#c9c5ac";
    ctx.fillRect(110, 0, 29, 256);
    ctx.fillStyle = "#c1bdb1";
    ctx.fillRect(3, 2, 3, 252);
    ctx.fillRect(251, 0, 4, 256);
  }
  ctx.fillStyle = "#f9f8f0";
  ctx.fillRect(44, 164, 93, 55);
  ctx.fillStyle = "#202736";
  for (let x = 51; x < 129; x += 4) ctx.fillRect(x, 176, x % 3 === 0 ? 2 : 1, 28);
  ctx.fillRect(51, 208, 78, 2);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  packageTextures.set(style, map);
  return map;
}

export function packageMaterials(kraft: T.Material, resources: MaterialResources) {
  const materials = new Map<Style, T.Material>([["kraft", kraft]]);
  return (style: Style) => {
    const cached = materials.get(style);
    if (cached) return cached;
    const map = packageTexture(style as "white" | "crate").clone();
    resources.textures.add(map);
    const material = new T.MeshStandardMaterial({
      map, name: style === "crate" ? "Slatted timber crate" : "White shipping carton", roughness: .77,
      bumpMap: map, bumpScale: style === "crate" ? .012 : .003,
    });
    resources.materials.add(material);
    materials.set(style, material);
    return material;
  };
}

export function packageLoads(stock: ReturnType<typeof indexSceneStock>, geometry: T.BufferGeometry,
  marker: T.Material, materialFor: (style: Style) => T.Material, shadows: boolean,
  cartonGeometry?: T.BufferGeometry) {
  return (parent: T.Object3D, id: string, x: number, y: number, z: number,
    bounds: ReturnType<typeof storageBinSize>) => {
    const rows = stock.get(id);
    if (!rows) return false;
    const load = new T.Group();
    load.name = "Dimensioned packages";
    load.userData.locationId = id;
    load.position.set(x, y, z);
    const result = packCartons(rows, bounds);
    for (const box of result.cartons) {
      const mesh = new T.Mesh(box.style === "kraft" && cartonGeometry ? cartonGeometry : geometry, materialFor(box.style));
      mesh.position.set(box.x + box.width / 2, box.y + box.height / 2, box.z + box.depth / 2);
      mesh.scale.set(box.width, box.height, box.depth);
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      load.add(mesh);
    }
    if (result.unrepresented > 0) {
      const notice = new T.Mesh(geometry, marker);
      notice.name = "Additional stock";
      notice.position.set(bounds.width / 2, .06, 0);
      notice.scale.set(.055, .105, .19);
      load.add(notice);
    }
    parent.add(load);
    return true;
  };
}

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
  root, geometry, cartonGeometry, materialFor, marker, proxy, bins, stock, pickIds, binsPerBay, angle = 0, deckOffset, compact,
}: {
  root: T.Group;
  geometry: T.BufferGeometry;
  cartonGeometry?: T.BufferGeometry;
  materialFor: (style: Style) => T.Material;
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
    const boxes = new Map<Style, Part[]>();
    const indicators: Part[] = [];
    const targets = section.map((location): Part => {
      const rows = stock.get(location.id);
      if (rows) {
        const packed = packCartons(rows, binSize);
        for (const b of packed.cartons) {
          const group = boxes.get(b.style) || [];
          group.push({ location, box: [b.x + b.width / 2, b.y + b.height / 2, b.z + b.depth / 2, b.width, b.height, b.depth] });
          boxes.set(b.style, group);
        }
        if (packed.unrepresented) indicators.push({
          location,
          box: [location.side === "L" ? 0.52 : -0.52, 0.1, 0, 0.055, 0.095, depth * 0.72],
        });
      }
      return { location, box: [0, height / 2, 0, width, height, depth] };
    });
    addMesh(targets, proxy);
    for (const [style, cartons] of boxes) addMesh(cartons, materialFor(style), true);
    addMesh(indicators, marker);
  }

  function addMesh(parts: Part[], material: T.Material, packageMesh = false) {
    if (!parts.length) return;
    const detailed = packageMesh && material === materialFor("kraft") && cartonGeometry;
    const mesh = new T.InstancedMesh(detailed || geometry, material, parts.length);
    for (let i = 0; i < parts.length; i++) {
      const { location, box: [x, y, z, w, h, d] } = parts[i];
      dummy.position.set(location.x + cos * x + sin * z, location.y + deckOffset + y, location.z - sin * x + cos * z);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    const first = parts[0].location;
    mesh.name = material === proxy ? "Selection volumes" :
      `${packageMesh ? "Packages" : "Stock markers"} · Aisle ${first.aisle} ${first.side} · Bay ${first.bay}`;
    mesh.castShadow = packageMesh && !compact;
    mesh.receiveShadow = packageMesh;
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
