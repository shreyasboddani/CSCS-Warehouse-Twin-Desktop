import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const modelNames = ["ElectricForklift", "RackUpright", "RackBeam", "RackDeck", "RackGuard", "TimberPallet", "HighBayLight", "SuspensionCable"] as const;
type ModelName = typeof modelNames[number];
const operationsNames = ["DockTruck", "WarehouseWorker", "PackingBench", "QualityBench", "ScanBench",
  "RollerConveyor", "ParcelBelt", "SortConveyor", "MobileRobot", "PalletTug", "HumanoidHandler",
  "RobotArmBase", "RobotArmLinkage", "ReturnsCage", "YardTree", "YardTreeSimple",
  "OperationsOffice", "RobotChargingStation", "ToteLiftDrive", "WideFlangeColumn", "BaggerHead", "WarehouseTote"] as const;
type OperationsName = typeof operationsNames[number];
export type SurfaceMaps = { map: T.Texture; normalMap: T.Texture; roughnessMap: T.Texture };
export type YardFinishes = { asphalt: SurfaceMaps | null; concrete: SurfaceMaps | null; grass: SurfaceMaps | null };
export type WarehouseModels = {
  carton: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  equipment: Map<ModelName, T.Object3D>;
  operations: Map<OperationsName, T.Object3D>;
  concrete: SurfaceMaps | null;
  shell: { cladding: SurfaceMaps | null; concrete: SurfaceMaps | null };
  yard: YardFinishes;
  environment: T.Texture | null;
};
type Resources = {
  geometries: Set<T.BufferGeometry>;
  materials: Set<T.Material>;
  textures: Set<T.Texture>;
};
let loaded: Promise<WarehouseModels | null> | undefined;

export function loadWarehouseModels() {
  if (loaded) return loaded;
  const loader = new T.TextureLoader();
  const surface = (name: string) => Promise.all(
    ["color", "normal", "roughness"].map((channel) => loader.loadAsync(`/materials/${name}-${channel}.webp`)),
  ).then(([map, normalMap, roughnessMap]) => {
    map.colorSpace = T.SRGBColorSpace;
    return { map, normalMap, roughnessMap };
  }).catch(() => null);
  const concrete = surface("concrete");
  const shell = Promise.all([surface("cladding"), surface("wall-concrete")])
    .then(([cladding, concrete]) => ({ cladding, concrete }));
  const yard = Promise.all([surface("yard-asphalt"), surface("yard-concrete"), surface("yard-grass")])
    .then(([asphalt, concrete, grass]) => ({ asphalt, concrete, grass }));
  const reflections = import("three/addons/loaders/HDRLoader.js")
    .then(({ HDRLoader }) => new HDRLoader().loadAsync("/materials/warehouse-light.hdr"))
    .catch(() => null);
  const operations = import("three/addons/loaders/GLTFLoader.js")
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync("/models/warehouse-operations.glb"))
    .then(({ scene }) => {
      const models = new Map<OperationsName, T.Object3D>();
      for (const name of operationsNames) {
        const model = scene.getObjectByName(name);
        if (model) models.set(name, model);
      }
      return models;
    }).catch((error) => {
      console.warn("Using fallback operations assets", error);
      return new Map<OperationsName, T.Object3D>();
    });
  loaded = Promise.all([
    import("three/addons/loaders/GLTFLoader.js")
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync("/models/warehouse-details.glb")),
    concrete, shell, reflections, operations, yard,
  ]).then(([{ scene }, concrete, shell, environment, operations, yard]) => {
    const carton = scene.getObjectByName("StorageCarton");
    if (!(carton instanceof T.Mesh) || !(carton.material instanceof T.MeshStandardMaterial)) return null;
    const equipment = new Map<ModelName, T.Object3D>();
    for (const name of modelNames) {
      const model = scene.getObjectByName(name);
      if (model) equipment.set(name, model);
    }
    return { carton, equipment, operations, concrete, shell, environment, yard };
  }).catch((error) => {
    console.warn("Using fallback warehouse assets", error);
    return null;
  });
  return loaded;
}

let daylight: Promise<T.Texture | null> | undefined;
export function loadDaylight() {
  return daylight ??= import("three/addons/loaders/HDRLoader.js")
    .then(({ HDRLoader }) => new HDRLoader().loadAsync("/materials/daylight-sky.hdr"))
    .then((texture) => {
      texture.mapping = T.EquirectangularReflectionMapping;
      return texture;
    })
    .catch(() => null);
}

export function applySurfaceMaps(material: T.MeshStandardMaterial, texture: SurfaceMaps,
  resources: Resources, repeat: [number, number]) {
  for (const key of ["map", "normalMap", "roughnessMap"] as const) {
    const map = texture[key].clone();
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.anisotropy = 12;
    map.repeat.set(...repeat);
    resources.textures.add(map);
    material[key] = map;
  }
}

export function applyStudioConcrete(material: T.MeshPhysicalMaterial, texture: SurfaceMaps,
  resources: Resources, repeat: [number, number], finish?: string) {
  applySurfaceMaps(material, texture, resources, repeat);
  material.bumpMap = null;
  material.roughness = finish === "polished" ? 0.36 : 0.65;
  material.clearcoat = finish === "polished" ? 0.42 : 0.19;
  material.clearcoatRoughness = finish === "polished" ? 0.25 : 0.42;
  material.normalScale.setScalar(finish === "polished" ? 0.24 : 0.35);
  material.color.set(finish === "slate" ? "#8f9aa3" : "#e1e1db");
}

const bakedModels = new WeakMap<T.Object3D, Map<T.Material, T.BufferGeometry[]>>();

function bakeModel(source: T.Object3D) {
  const cached = bakedModels.get(source);
  if (cached) return cached;
  source.updateWorldMatrix(true, true);
  const inverseRoot = source.matrixWorld.clone().invert();
  const matrix = new T.Matrix4();
  const parts = new Map<T.Material, T.BufferGeometry[]>();
  source.traverse((part) => {
    if (!(part instanceof T.Mesh) || Array.isArray(part.material)) return;
    const geometry = part.geometry.clone();
    if (!geometry.index) geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, i) => i));
    geometry.applyMatrix4(matrix.multiplyMatrices(inverseRoot, part.matrixWorld));
    const group = parts.get(part.material);
    if (group) group.push(geometry);
    else parts.set(part.material, [geometry]);
  });
  for (const [material, geometries] of parts) {
    const merged = mergeGeometries(geometries);
    if (!merged) continue;
    geometries.forEach((geometry) => geometry.dispose());
    parts.set(material, [merged]);
  }
  bakedModels.set(source, parts);
  return parts;
}

export function renderModels(assets: WarehouseModels, resources: Resources, finish?: string, efficient = false) {
  const textureClones = new Map<T.Texture, T.Texture>();
  const materials = new Map<T.Material, T.Material>();
  const cloneMaterial = (source: T.Material) => {
    const cached = materials.get(source);
    if (cached) return cached;
    const material = source.clone();
    materials.set(source, material);
    resources.materials.add(material);
    if (material instanceof T.MeshStandardMaterial) {
      for (const key of ["map", "normalMap", "roughnessMap"] as const) {
        const map = material[key];
        if (!map) continue;
        let clone = textureClones.get(map);
        if (!clone) {
          clone = map.clone();
          clone.anisotropy = 10;
          textureClones.set(map, clone);
          resources.textures.add(clone);
        }
        material[key] = clone;
      }
      if (source.name === "Rack finish") {
        material.color.set(finish === "graphite" ? "#4b555e" : finish === "teal" ? "#288684" : "#305c88");
      }
    }
    return material;
  };
  const cartonGeometry = assets.carton.geometry.clone();
  const cartonMaterial = cloneMaterial(assets.carton.material);
  resources.geometries.add(cartonGeometry);

  function buildModel(name: string, source: T.Object3D) {
    const model = new T.Group();
    model.name = name;
    for (const [sourceMaterial, geometries] of bakeModel(source)) {
      const material = cloneMaterial(sourceMaterial);
      for (const geometry of geometries) {
        const mesh = new T.Mesh(geometry, material);
        mesh.name = name + " · " + material.name;
        mesh.castShadow = !efficient;
        mesh.receiveShadow = true;
        model.add(mesh);
      }
    }
    return model;
  }
  const equipment = new Map<ModelName, T.Group>();
  for (const [name, source] of assets.equipment) {
    if (!efficient || name === "ElectricForklift" || name === "TimberPallet") equipment.set(name, buildModel(name, source));
  }
  const operations = new Map<OperationsName, T.Group>();
  for (const [name, source] of assets.operations) {
    if (!efficient || name !== "YardTree") operations.set(name, buildModel(name, source));
  }
  return { cartonGeometry, cartonMaterial, equipment, operations, forklift: equipment.get("ElectricForklift") };
}

export function placeOperation(models: Map<OperationsName, T.Group> | undefined, name: OperationsName,
  parent: T.Object3D, x = 0, y = 0, z = 0, rotation = 0, size?: [number, number, number]) {
  const object = models?.get(name)?.clone();
  if (!object) return false;
  object.position.set(x, y, z);
  object.rotation.y = rotation;
  if (size) object.scale.set(...size);
  parent.add(object);
  return true;
}

export function addRackModels(equipment: Map<ModelName, T.Group>, parent: T.Group, rack: {
  x: number; z: number; bays: number; height: number; levels: number; beamY: number; deckOffset?: number;
}) {
  const upright = equipment.get("RackUpright");
  const beam = equipment.get("RackBeam");
  const deck = equipment.get("RackDeck");
  const guard = equipment.get("RackGuard");
  if (!upright || !beam || !guard || !deck) return false;
  for (const side of [-1, 1]) {
    const x = rack.x + side * 0.58;
    for (let b = 0; b <= rack.bays; b++) {
      const z = rack.z + (b - rack.bays / 2) * 2.4;
      const protection = guard.clone();
      protection.position.set(x, 0, z);
      protection.rotation.y = side === 1 ? 0 : Math.PI;
      parent.add(protection);
      for (let y = 0; y < rack.height - 0.001; y += 1.25) {
        const part = upright.clone();
        part.position.set(x, y, z);
        part.scale.y = Math.min(1, (rack.height - y) / 1.25);
        parent.add(part);
      }
    }
    for (let level = 0; level < rack.levels; level++) {
      for (let b = 0; b < rack.bays; b++) {
        const part = beam.clone();
        part.position.set(x, rack.beamY + level * 1.25, rack.z + (b + 0.5 - rack.bays / 2) * 2.4);
        part.rotation.y = side === 1 ? 0 : Math.PI;
        parent.add(part);
      }
    }
  }
  for (let level = 0; level < rack.levels; level++) {
    for (let b = 0; b < rack.bays; b++) {
      const shelf = deck.clone();
      shelf.position.set(rack.x, rack.beamY + (rack.deckOffset || 0) + level * 1.25,
        rack.z + (b + 0.5 - rack.bays / 2) * 2.4);
      parent.add(shelf);
    }
  }
  return true;
}

export function hangAisleFixtures(equipment: Map<ModelName, T.Group>, parent: T.Group,
  x: number, roofHeight: number, z: number, length: number) {
  const luminaire = equipment.get("HighBayLight");
  const cable = equipment.get("SuspensionCable");
  if (!luminaire || !cable) return;
  const height = Math.min(5.25, roofHeight - 0.52);
  const count = Math.max(1, Math.ceil(length / 5.4));
  for (let i = 0; i < count; i++) {
    const fixtureZ = z + ((i + 0.5) / count - 0.5) * length;
    const fixture = luminaire.clone();
    fixture.position.set(x, height, fixtureZ);
    parent.add(fixture);
    for (const offset of [-0.68, 0.68]) {
      const hanger = cable.clone();
      hanger.position.set(x, height + 0.13, fixtureZ + offset);
      hanger.scale.y = roofHeight - hanger.position.y;
      parent.add(hanger);
    }
  }
}
