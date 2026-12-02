import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type WarehouseModels = {
  carton: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  forklift: T.Object3D;
};
type Resources = {
  geometries: Set<T.BufferGeometry>;
  materials: Set<T.Material>;
  textures: Set<T.Texture>;
};

let loaded: Promise<WarehouseModels | null> | undefined;
export function loadWarehouseModels() {
  loaded ||= import("three/addons/loaders/GLTFLoader.js")
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync("/models/warehouse-details.glb"))
    .then(({ scene }) => {
      const carton = scene.getObjectByName("StorageCarton");
      const forklift = scene.getObjectByName("ElectricForklift");
      return carton instanceof T.Mesh && carton.material instanceof T.MeshStandardMaterial && forklift
        ? { carton, forklift }
        : null;
    })
    .catch((error) => {
      console.warn("Using fallback warehouse assets", error);
      return null;
    });
  return loaded;
}

export function renderModels(assets: WarehouseModels, resources: Resources) {
  const cartonGeometry = assets.carton.geometry.clone();
  const cartonMaterial = assets.carton.material.clone();
  resources.geometries.add(cartonGeometry);
  resources.materials.add(cartonMaterial);
  if (cartonMaterial.map) {
    cartonMaterial.map = cartonMaterial.map.clone();
    resources.textures.add(cartonMaterial.map);
  }
  // The authored model has many small parts. Bake their transforms and submit one mesh per material.
  const forklift = new T.Group();
  forklift.name = assets.forklift.name;
  assets.forklift.updateWorldMatrix(true, true);
  const inverseRoot = assets.forklift.matrixWorld.clone().invert();
  const parts = new Map<T.Material, T.BufferGeometry[]>();
  assets.forklift.traverse((part) => {
    if (!(part instanceof T.Mesh) || Array.isArray(part.material)) return;
    const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    geometry.applyMatrix4(inverseRoot.clone().multiply(part.matrixWorld));
    const group = parts.get(part.material);
    if (group) group.push(geometry);
    else parts.set(part.material, [geometry]);
  });
  for (const [source, geometries] of parts) {
    const material = source.clone();
    resources.materials.add(material);
    const merged = mergeGeometries(geometries);
    if (merged) geometries.forEach((geometry) => geometry.dispose());
    for (const geometry of merged ? [merged] : geometries) {
      resources.geometries.add(geometry);
      forklift.add(new T.Mesh(geometry, material));
    }
  }
  return { cartonGeometry, cartonMaterial, forklift };
}
