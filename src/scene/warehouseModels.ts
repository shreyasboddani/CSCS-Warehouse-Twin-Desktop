import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const modelNames = ["ElectricForklift", "RackUpright", "RackBeam", "RackDeck", "RackGuard", "TimberPallet", "HighBayLight", "SuspensionCable"] as const;
type ModelName = typeof modelNames[number];
export type SurfaceMaps = { map: T.Texture; normalMap: T.Texture; roughnessMap: T.Texture };
export type WarehouseModels = {
  carton: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  equipment: Map<ModelName, T.Object3D>;
  concrete: SurfaceMaps | null;
  shell: { cladding: SurfaceMaps | null; concrete: SurfaceMaps | null };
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
  const reflections = import("three/addons/loaders/HDRLoader.js")
    .then(({ HDRLoader }) => new HDRLoader().loadAsync("/materials/warehouse-light.hdr"))
    .catch(() => null);
  loaded = Promise.all([
    import("three/addons/loaders/GLTFLoader.js")
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync("/models/warehouse-details.glb")),
    concrete, shell, reflections,
  ]).then(([{ scene }, concrete, shell, environment]) => {
    const carton = scene.getObjectByName("StorageCarton");
    if (!(carton instanceof T.Mesh) || !(carton.material instanceof T.MeshStandardMaterial)) return null;
    const equipment = new Map<ModelName, T.Object3D>();
    for (const name of modelNames) {
      const model = scene.getObjectByName(name);
      if (model) equipment.set(name, model);
    }
    return { carton, equipment, concrete, shell, environment };
  }).catch((error) => {
    console.warn("Using fallback warehouse assets", error);
    return null;
  });
  return loaded;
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

export function renderModels(assets: WarehouseModels, resources: Resources, finish?: string) {
  const textureClones = new Map<T.Texture, T.Texture>();
  const cloneMaterial = (source: T.Material) => {
    const material = source.clone();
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

  // Bake the authored transforms once per world, then reuse each material batch at every rack.
  const equipment = new Map<ModelName, T.Group>();
  for (const [name, source] of assets.equipment) {
    const model = new T.Group();
    model.name = name;
    source.updateWorldMatrix(true, true);
    const inverseRoot = source.matrixWorld.clone().invert();
    const parts = new Map<T.Material, T.BufferGeometry[]>();
    source.traverse((part) => {
      if (!(part instanceof T.Mesh) || Array.isArray(part.material)) return;
      const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
      geometry.applyMatrix4(inverseRoot.clone().multiply(part.matrixWorld));
      const group = parts.get(part.material);
      if (group) group.push(geometry);
      else parts.set(part.material, [geometry]);
    });
    for (const [sourceMaterial, geometries] of parts) {
      const material = cloneMaterial(sourceMaterial);
      const merged = mergeGeometries(geometries);
      if (merged) geometries.forEach((geometry) => geometry.dispose());
      for (const geometry of merged ? [merged] : geometries) {
        resources.geometries.add(geometry);
        const mesh = new T.Mesh(geometry, material);
        mesh.castShadow = mesh.receiveShadow = true;
        model.add(mesh);
      }
    }
    equipment.set(name, model);
  }
  return { cartonGeometry, cartonMaterial, equipment, forklift: equipment.get("ElectricForklift") };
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
