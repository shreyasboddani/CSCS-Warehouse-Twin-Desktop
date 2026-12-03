import * as T from "three";
import { roofSpans } from "../domain/architecture";
import type { DesignPoint } from "../domain/design";
import { applySurfaceMaps } from "./warehouseModels";
import type { WarehouseModels } from "./warehouseModels";

type Resources = {
  geometries: Set<T.BufferGeometry>;
  materials: Set<T.Material>;
  textures: Set<T.Texture>;
};

export function buildingFinishes(resources: Resources, maps?: WarehouseModels["shell"], lightweight = false) {
  const cladding = new T.MeshPhysicalMaterial({
    name: "Ribbed steel wall panels", color: "#cfd8dc", roughness: 0.72, metalness: 0.20, clearcoat: 0.08,
  });
  const base = new T.MeshStandardMaterial({
    name: "Precast concrete lower wall", color: "#b8b9b3", roughness: 0.86,
  });
  const trim = new T.MeshStandardMaterial({
    name: "Powder-coated wall flashing", color: "#525f68", roughness: 0.55, metalness: 0.35,
  });
  const joints = new T.MeshStandardMaterial({
    name: "Concrete expansion joint sealant", color: "#484c4d", roughness: 0.96,
  });
  const paint = new T.MeshStandardMaterial({
    name: "Floor marking paint", color: "#dfded1", roughness: 0.83, side: T.DoubleSide,
  });
  [cladding, base, trim, joints, paint].forEach((material) => resources.materials.add(material));
  function coat(material: T.MeshStandardMaterial, surface: NonNullable<WarehouseModels["shell"]["cladding"]>) {
    if (!lightweight) {
      applySurfaceMaps(material, surface, resources, [1, 1]);
      return;
    }
    const color = surface.map.clone();
    color.wrapS = color.wrapT = T.RepeatWrapping;
    color.anisotropy = 4;
    resources.textures.add(color);
    material.map = color;
  }
  if (maps?.cladding) {
    coat(cladding, maps.cladding);
    cladding.normalScale.setScalar(0.8);
  }
  if (maps?.concrete) {
    coat(base, maps.concrete);
    base.normalScale.setScalar(0.52);
  }

  const jointPlane = new T.PlaneGeometry(1, 1);
  const arrowShape = new T.Shape();
  arrowShape.moveTo(-0.033, -0.36);
  arrowShape.lineTo(0.033, -0.36);
  arrowShape.lineTo(0.033, 0.12);
  arrowShape.lineTo(0.18, 0.12);
  arrowShape.lineTo(0, 0.36);
  arrowShape.lineTo(-0.18, 0.12);
  arrowShape.lineTo(-0.033, 0.12);
  arrowShape.closePath();
  const arrow = new T.ShapeGeometry(arrowShape);
  resources.geometries.add(jointPlane);
  resources.geometries.add(arrow);

  function wall(parent: T.Object3D, span: {
    x: number; z: number; bottom: number; height: number; span: number; rotation?: number; floorElevation?: number;
  }) {
    if (span.height < 0.001 || span.span < 0.001) return;
    const height = span.bottom + span.height;
    const transition = (span.floorElevation || 0) + 2.55;
    const lower = Math.min(height, transition);
    if (span.bottom < lower) panel(base, span.bottom, lower - span.bottom, 0.205, 1.76);
    if (height > Math.max(span.bottom, transition))
      panel(cladding, Math.max(span.bottom, transition), height - Math.max(span.bottom, transition), 0.18, 2.3);
    if (span.bottom < transition && height > transition + 0.05) panel(trim, transition - 0.04, 0.075, 0.23, 2.3);
    function panel(material: T.Material, y: number, h: number, depth: number, tile: number) {
      const geometry = new T.BoxGeometry(span.span, h, depth);
      const uv = geometry.getAttribute("uv");
      // Each BoxGeometry face owns four vertices in +X/-X/+Y/-Y/+Z/-Z order.
      for (let i = 0; i < uv.count; i++) {
        const face = Math.floor(i / 4);
        uv.setXY(i, uv.getX(i) * (face < 2 ? depth : span.span) / tile,
          uv.getY(i) * (face === 2 || face === 3 ? depth : h) / tile);
      }
      resources.geometries.add(geometry);
      const mesh = new T.Mesh(geometry, material);
      mesh.position.set(span.x, y + h / 2, span.z);
      mesh.rotation.y = span.rotation || 0;
      mesh.receiveShadow = mesh.castShadow = true;
      parent.add(mesh);
    }
  }

  function floorJoints(parent: T.Group, outline: DesignPoint[], elevation: number) {
    // Scan both axes against the actual polygon so floor cuts never bridge a recess.
    const segments: { x: number; z: number; length: number; across: boolean }[] = [];
    for (const across of [true, false]) {
      const oriented = across ? outline : outline.map(({ x, z }) => ({ x: z, z: x }));
      const limits = oriented.map((p) => p.z);
      const min = Math.min(...limits), max = Math.max(...limits);
      for (let z = min + 3.15; z < max - 0.1; z += 6.25) {
        for (const { start, end } of roofSpans({ outline: oriented }, z)) {
          const center = (start + end) / 2;
          segments.push({ x: across ? center : z, z: across ? z : center, length: end - start, across });
        }
      }
    }
    if (!segments.length) return;
    const lines = new T.InstancedMesh(jointPlane, joints, segments.length);
    const dummy = new T.Object3D();
    segments.forEach(({ x, z, length, across }, i) => {
      dummy.position.set(x, elevation + (across ? .003 : .004), z);
      dummy.rotation.set(-Math.PI / 2, 0, across ? 0 : Math.PI / 2);
      dummy.scale.set(length, 0.014, 1);
      dummy.updateMatrix();
      lines.setMatrixAt(i, dummy.matrix);
    });
    lines.name = "Saw-cut slab joints";
    lines.receiveShadow = true;
    lines.userData.walkSurface = true;
    parent.add(lines);
  }

  function paintArrow(parent: T.Group, x: number, z: number) {
    const mesh = new T.Mesh(arrow, paint);
    mesh.position.set(x, 0.006, z);
    mesh.rotation.x = -Math.PI / 2;
    mesh.receiveShadow = true;
    mesh.userData.walkSurface = true;
    parent.add(mesh);
  }
  return { wall, floorJoints, paintArrow };
}
