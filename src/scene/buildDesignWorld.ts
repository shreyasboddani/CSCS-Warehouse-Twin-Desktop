import { buildingFinishes } from "./buildingFinishes";
import { addRackModels, applyStudioConcrete, hangAisleFixtures, placeOperation, renderModels } from "./warehouseModels";
import { addYard } from "./yardEnvironment";
import { parcelLength, runsParcelFlow } from "../domain/automation";
import { parcelDeck, parcelHandoff, parcelPathLength, parcelPose, parcelTurn } from "../domain/parcelRouting";
import type { AutomationState } from "../domain/automation";
import type { WarehouseModels } from "./warehouseModels";
import { addStorageStock, indexSceneStock, packageLoads, packageMaterials } from "./storageStock";
import type { ItemMasterEntry } from "../domain/itemMaster";
import * as T from "three";
import { industrialAssets, industrialSurfaces } from "./industrialAssets";
import { aisleNumber } from "./aisleNumber";
import { instanceStatic } from "./instanceStatic";
import { wallSections, roofSpans } from "../domain/architecture";
import { generateLayout } from "../domain/warehouse";
import type {
  WarehouseConfig,
  OperationalRecord,
  Location,
} from "../domain/warehouse";
import {
  equipmentCatalog,
  floorElevation,
  localPoint,
  mobileRobots,
  pointInside,
} from "../domain/design";
import type { DesignModule, DesignPoint } from "../domain/design";

/** Render the same saved coordinates as the 2D editor. No layout calculations live here. */
export function buildDesignWorld({
  config: c,
  records,
  itemMaster,
  models,
  designPreview,
  compact,
  efficientAssets = compact,
}: {
  config: WarehouseConfig;
  records: OperationalRecord[];
  itemMaster?: ItemMasterEntry[];
  models?: WarehouseModels;
  designPreview: boolean;
  compact: boolean;
  efficientAssets?: boolean;
}) {
  const design = c.design!,
    layout = generateLayout(c),
    root = new T.Group(),
    ceiling = new T.Group(),
    interiorShell = new T.Group();
  root.name = c.name;
  root.add(ceiling, interiorShell);
  // Index once: hundreds of aisle modules must not rescan every address per module.
  const locationsByModule = new Map<string, Location[]>();
  for (const location of layout.locations) {
    if (!location.moduleId) continue;
    const list = locationsByModule.get(location.moduleId);
    if (list) list.push(location);
    else locationsByModule.set(location.moduleId, [location]);
  }
  const geometries = new Set<T.BufferGeometry>(),
    materials = new Set<T.Material>(),
    textures = new Set<T.Texture>();
  const cube = new T.BoxGeometry(1, 1, 1);
  geometries.add(cube);
  const material = (color: string, roughness = 0.7, metalness = 0) => {
    const m = new T.MeshStandardMaterial({ color, roughness, metalness });
    materials.add(m);
    return m;
  };
  const white = material("#e8edf2"),
    floorMat = new T.MeshPhysicalMaterial({ name: "Power-troweled concrete floor", color: "#bbc0c1", roughness: 0.73 }),
    steel = material("#7c92a6", 0.45, 0.35),
    blue = material(
      c.rackFinish === "teal"
        ? "#238f94"
        : c.rackFinish === "graphite"
          ? "#4c5d70"
          : "#2774d3",
      0.3,
      0.25,
    ),
    beam = material("#da9353", 0.48, 0.12),
    dark = material("#23354c"),
    cardboard = material("#c8af86"),
    pallet = material("#ab906c"),
    skin = material("#d6ae8c"),
    vest = material("#d8c65e");

  let seed = 918273;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  function texture(draw: (ctx: CanvasRenderingContext2D) => void) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d")!;
    draw(ctx);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    textures.add(map);
    return map;
  }
  materials.add(floorMat);
  const resources = { geometries, materials, textures };
  const architecture = buildingFinishes(resources, models?.shell, efficientAssets);
  const modeled = models && renderModels(models, resources, c.rackFinish, efficientAssets);
  const operations = modeled?.operations;
  const simulationSteel = material("#577388", .42, .4);
  const simulationBlue = material("#294e69", .36, .25);
  const stairTreads = material("#9daab6", .65, .26);
  const officePanels = material("#b0bdc8", .78);
  const markingPaint = {
    pedestrian: material("#0b716f", .86),
    vehicle: material("#c59434", .85),
    crossing: material("#e5dec5", .83),
  };
  const photoEye = new T.MeshStandardMaterial({ color: "#9be7ff", emissive: "#50b9ff", emissiveIntensity: 1.4 });
  const stationArms = new Map<string, { joint: T.Group; travel: number }>();
  const look = new T.Quaternion();
  materials.add(photoEye);
  const assets = industrialAssets(resources, !compact, modeled?.forklift);
  const stockMaterials = packageMaterials(modeled?.cartonMaterial || cardboard, resources);
  const finishes = industrialSurfaces(resources, [1 / 6, 1 / 6]);
  floorMat.map = finishes.concrete;
  floorMat.bumpMap = finishes.concreteDetail;
  floorMat.roughnessMap = finishes.concreteDetail;
  floorMat.bumpScale = 0.012;
  floorMat.color.set(c.floorFinish === "slate" ? "#929caa" : "#ffffff");
  if (!efficientAssets && models?.concrete) applyStudioConcrete(floorMat, models.concrete, resources, [1 / 2.1, 1 / 2.1], c.floorFinish);
  pallet.map = finishes.wood;
  pallet.color.set("#ffffff");
  steel.roughnessMap = finishes.metal;
  cardboard.color.set("#ffffff");
  cardboard.map = texture((ctx) => {
    ctx.fillStyle = "#c7a778";
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 3000; i++) {
      ctx.fillStyle = random() > 0.5 ? "#b99a7030" : "#edd9ae30";
      ctx.fillRect(random() * 512, random() * 512, 3, 1);
    }
    ctx.fillStyle = "#dfcaa4";
    ctx.fillRect(238, 0, 36, 512);
    ctx.fillStyle = "#f7f7ef";
    ctx.fillRect(42, 292, 164, 104);
    ctx.fillStyle = "#3c4955";
    for (let x = 54; x < 192; x += 4)
      ctx.fillRect(x, 325, random() > 0.5 ? 1 : 3, 42);
    ctx.font = "16px monospace";
    ctx.fillText("HANDLING UNIT", 54, 314);
  });
  const yellow = material("#e9c361", 0.57),
    glass = material("#a4cbdc", 0.2, 0.3),
    led = new T.MeshStandardMaterial({
      color: "#f1f8ff",
      emissive: "#e2efff",
      emissiveIntensity: 0.6,
    });
  materials.add(led);
  const cylinder = new T.CylinderGeometry(1, 1, 1, 8);
  geometries.add(cylinder);
  const rod = (
    parent: T.Object3D,
    a: T.Vector3,
    b: T.Vector3,
    r: number,
    mat: T.Material,
  ) => {
    const mesh = new T.Mesh(cylinder, mat);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.scale.set(r, a.distanceTo(b), r);
    mesh.quaternion.setFromUnitVectors(
      new T.Vector3(0, 1, 0),
      b.clone().sub(a).normalize(),
    );
    mesh.castShadow = !compact;
    parent.add(mesh);
    return mesh;
  };
  const box = (
    parent: T.Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: T.Material,
  ) => {
    const mesh = new T.Mesh(cube, mat);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.castShadow = !compact;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  function drawStair(parent: T.Group, stair: DesignModule) {
    const isLanding = stair.height <= 1.5;
    const flightCount = stair.height > 3.4 ? 2 : 1;
    const treadWidth = (stair.width - .13) / flightCount;
    const flightHeight = stair.height / flightCount;
    const steps = Math.ceil(flightHeight / .185);
    const edge = stair.depth / 2 - .08;
    const back = flightCount === 2 ? edge - Math.min(1.2, stair.depth * .22) : edge;
    const stepRun = (back + edge) / steps;
    for (let flight = 0; flight < flightCount; flight++) {
      const x = (flight - (flightCount - 1) / 2) * (treadWidth + .08);
      const start = flight === 0 ? -edge : back;
      const end = flight === 0 ? back : -edge;
      const base = flight * flightHeight;
      const direction = Math.sign(end - start);
      for (let i = 0; i < steps; i++) {
        const z = start + (i + .5) * stepRun * direction, y = base + (i + 1) * flightHeight / steps;
        box(parent, x, y - .036, z, treadWidth, .072, stepRun + .016, stairTreads);
        box(parent, x, y + .005, z - direction * stepRun * .42, treadWidth, .014, .046, yellow);
        for (const offset of [-.24, .24])
          box(parent, x, y + .004, z + stepRun * offset, treadWidth * .92, .01, .013, steel);
      }
      for (const railX of [x - treadWidth / 2, x + treadWidth / 2]) {
        const a = new T.Vector3(railX, base, start), b = new T.Vector3(railX, base + flightHeight, end);
        rod(parent, a, b, .064, simulationBlue);
        const railTop = isLanding ? .89 : 1.05;
        for (const rise of [.54, railTop]) {
          const offset = new T.Vector3(0, rise, 0);
          rod(parent, a.clone().add(offset), b.clone().add(offset), .034, yellow);
        }
        for (const offset of [0, .28, .56, .82, 1]) {
          const foot = a.clone().lerp(b, offset);
          rod(parent, foot, foot.clone().add(new T.Vector3(0, railTop, 0)), .029, simulationBlue);
        }
      }
    }
    if (flightCount === 2) {
      box(parent, 0, flightHeight - .077, (back + edge) / 2, stair.width, .154, edge - back, stairTreads);
      for (const x of [-stair.width / 2, stair.width / 2]) {
        box(parent, x, flightHeight / 2, edge, .10, flightHeight, .10, simulationBlue);
        rod(parent, new T.Vector3(x, flightHeight + 1.05, back),
          new T.Vector3(x, flightHeight + 1.05, edge), .033, yellow);
      }
      for (const y of [flightHeight + .54, flightHeight + 1.05])
        rod(parent, new T.Vector3(-stair.width / 2, y, edge), new T.Vector3(stair.width / 2, y, edge), .033, yellow);
    }
  }
  const floors: T.Group[] = [],
    roofs: T.Group[] = [],
    walls: T.Group[] = [],
    mobile: { object: T.Group; load: T.Group; module: DesignModule; floorIndex: number }[] =
      [];
  const binMeshes = new Map<T.InstancedMesh, Location[]>(),
    operators: { arm: T.Object3D; phase: number }[] = [];
  const stock = indexSceneStock(records, itemMaster);
  const proxy = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false, visible: false });
  const stockMarker = new T.MeshBasicMaterial({ color: "#f5af36" });
  const drawLoad = packageLoads(stock, cube, stockMarker, stockMaterials, !efficientAssets, modeled?.cartonGeometry);
  materials.add(proxy);
  materials.add(stockMarker);
  const shapeFor = (points: { x: number; z: number }[]) => {
    const shape = new T.Shape();
    shape.moveTo(points[0].x, -points[0].z);
    for (const p of points.slice(1)) shape.lineTo(p.x, -p.z);
    shape.closePath();
    return shape;
  };
  const slab = (
    parent: T.Object3D,
    fi: number,
    top: number,
    depth: number,
    mat: T.Material,
  ) => {
    const floor = design.floors[fi];
    const shape = shapeFor(floor.outline);
    if (floor.mezzanine && top === floorElevation(design, fi)) {
      for (const module of floor.modules.filter(item => item.parcelStage === "lift" || item.kind === "stairs")) {
        const hole = new T.Path();
        const opening = [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([x, z]) =>
          localPoint(module, x * (module.width / 2 - .18), z * (module.depth / 2 - .18)));
        hole.moveTo(opening[0].x, -opening[0].z);
        for (const p of opening.slice(1)) hole.lineTo(p.x, -p.z);
        hole.closePath();
        shape.holes.push(hole);
      }
    }
    const geo = new T.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: false,
    });
    geo.rotateX(-Math.PI / 2);
    geometries.add(geo);
    const mesh = new T.Mesh(geo, mat);
    mesh.userData.walkSurface = !roofs.includes(parent as T.Group);
    mesh.position.y = top - depth;
    mesh.receiveShadow = true;
    mesh.castShadow = !compact;
    parent.add(mesh);
    return mesh;
  };
  const ground = slab(root, 0, 0, 0.25, floorMat);
  ground.name = "Warehouse floor";
  const yard = addYard(root, resources, {
    width: c.width, depth: c.depth, yard: c.yardDepth ?? 12, elevation: -.50, simple: efficientAssets,
    tree: operations?.get("YardTree"), simpleTree: operations?.get("YardTreeSimple"),
    truck: operations?.get("DockTruck"), finishes: models?.yard,
  });
  instanceStatic(yard);
  const dockedTrucks = new Set(records.filter((record) =>
    record.kind === "Truck" && ["At dock", "On hold"].includes(record.status)).map((record) => record.locationId));
  const labelMaterials = new Map<string, T.MeshBasicMaterial>();
  const labelPlane = new T.PlaneGeometry(1, 1);
  geometries.add(labelPlane);
  const label = (
    parent: T.Object3D,
    text: string,
    x: number,
    y: number,
    z: number,
    w: number,
  ) => {
    let mat = labelMaterials.get(text);
    if (!mat) {
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#eef4fa";
      ctx.fillRect(0, 0, 256, 64);
      ctx.fillStyle = "#27405d";
      ctx.font = "600 21px Arial";
      ctx.textAlign = "center";
      ctx.fillText(text.slice(0, 24), 128, 39);
      const texture = new T.CanvasTexture(canvas);
      texture.colorSpace = T.SRGBColorSpace;
      textures.add(texture);
      mat = new T.MeshBasicMaterial({ map: texture, side: T.DoubleSide });
      materials.add(mat);
      labelMaterials.set(text, mat);
    }
    const mesh = new T.Mesh(labelPlane, mat);
    mesh.scale.set(w, w / 4, 1);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  design.floors.forEach((f, fi) => {
    const elevation = floorElevation(design, fi),
      group = new T.Group(),
      roof = new T.Group(),
      wallGroup = new T.Group();
    root.add(group);
    ceiling.add(roof);
    interiorShell.add(wallGroup);
    floors.push(group);
    roofs.push(roof);
    walls.push(wallGroup);
    wallGroup.userData.batchStatic = true;
    roof.userData.batchStatic = true;
    group.name = f.name;
    group.userData.floorId = f.id;
    if (fi) slab(group, fi, elevation, 0.3, floorMat);
    architecture.floorJoints(group, f.outline, elevation);
    const overhead = f.height + (design.floors[fi + 1]?.mezzanine ? design.floors[fi + 1].height : 0);
    if (!f.mezzanine) slab(roof, fi, elevation + overhead, 0.15, white);
    const facadeGroups: T.Group[] = [];
    for (let j = 0; j < f.outline.length; j++) {
      const a = f.outline[j],
        b = f.outline[(j + 1) % f.outline.length],
        length = Math.hypot(a.x - b.x, a.z - b.z),
        angle = -Math.atan2(b.z - a.z, b.x - a.x);
      if (f.mezzanine) {
        const guard = new T.Group();
        guard.position.set((a.x + b.x) / 2, elevation, (a.z + b.z) / 2);
        guard.rotation.y = angle;
        guard.name = "Mezzanine perimeter guardrail";
        group.add(guard);
        for (const y of [.52, 1.13]) box(guard, 0, y, 0, length, .056, .065, yellow);
        box(guard, 0, .10, 0, length, .19, .05, simulationBlue);
        const spacing = length / Math.ceil(length / 2);
        for (let x = -length / 2 + .08; x < length / 2; x += spacing)
          box(guard, x, .56, 0, .064, 1.18, .062, yellow);
        continue;
      }
      const glazed = overhead >= 6;
      const facadeGroup = new T.Group();
      facadeGroup.userData.cutaway = Math.abs(a.x + b.x) > Math.abs(a.z + b.z) ?
        a.x + b.x >= 0 : a.z + b.z >= 0;
      wallGroup.add(facadeGroup);
      facadeGroups.push(facadeGroup);
      const bodyTop = glazed ? overhead - 1.8 : overhead;
      const sections = wallSections(f, j, bodyTop);
      for (const section of sections) architecture.wall(facadeGroup, {
        x: section.x, z: section.z, bottom: elevation + section.bottom,
        height: section.height, span: section.width, rotation: section.rotation,
        floorElevation: elevation,
      });
      if (glazed) {
        const ribbon = box(facadeGroup, (a.x + b.x) / 2, elevation + overhead - 1.3,
          (a.z + b.z) / 2, length, 1, 0.1, glass);
        ribbon.rotation.y = angle;
        const cap = box(facadeGroup, (a.x + b.x) / 2, elevation + overhead - 0.4,
          (a.z + b.z) / 2, length, 0.8, 0.2, white);
        cap.rotation.y = angle;
      }
      for (let distance = 0.1; distance < length; distance += 1.5) {
        const t = distance / length;
        const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
        const section = sections.find((v) => Math.hypot(v.x - x, v.z - z) <= v.width / 2 + 0.001);
        if (section) {
          const rib = box(facadeGroup, x, elevation + section.bottom + section.height / 2,
            z, 0.032, section.height, 0.21, steel);
          rib.rotation.y = angle;
        }
        if (glazed) {
          const mullion = box(facadeGroup, x, elevation + overhead - 1.3, z, 0.06, 1.1, 0.15, dark);
          mullion.rotation.y = angle;
        }
      }
      const fascia = box(facadeGroup, (a.x + b.x) / 2, elevation + overhead - 0.12,
        (a.z + b.z) / 2, length, 0.25, 0.25, dark);
      fascia.rotation.y = angle;
    }
    for (let z = -c.depth / 2 + 3; !f.mezzanine && z < c.depth / 2 - 1; z += 8) {
      for (const span of roofSpans(f, z)) {
        const width = span.end - span.start - 0.3;
        if (width <= 0) continue;
        const center = (span.start + span.end) / 2;
        box(roof, center, elevation + overhead - 0.16, z, width, 0.16, 0.1, steel);
        box(roof, center, elevation + overhead - 0.95, z, width, 0.08, 0.1, steel);
        for (let x = span.start + 0.15; x + 2 < span.end - 0.15; x += 2) {
          rod(roof, new T.Vector3(x, elevation + overhead - 0.16, z),
            new T.Vector3(x + 1, elevation + overhead - 0.95, z), 0.035, steel);
          rod(roof, new T.Vector3(x + 1, elevation + overhead - 0.95, z),
            new T.Vector3(x + 2, elevation + overhead - 0.16, z), 0.035, steel);
        }
      }
    }

    for (let x = -c.width / 2 + 4; x < c.width / 2; x += 8)
      for (let z = -c.depth / 2 + 4; z < c.depth / 2; z += 8) {
        if (!pointInside({ x, z }, f.outline)) continue;
        box(roof, x, elevation + f.height - 0.75, z, 1.8, 0.1, 0.3, led);
        rod(
          roof,
          new T.Vector3(x, elevation + f.height - 0.05, z),
          new T.Vector3(x, elevation + f.height - 0.7, z),
          0.015,
          steel,
        );
      }
    if (!f.mezzanine) label(group, f.name, 0, elevation + 0.025, 0, 6);
    const fixtures = new Map(f.modules.map(module => [module.id, module]));
    const hasTransfers = f.modules.some(module => module.parcelStage === "turn" || module.parcelStage === "lift");
    function transferDeck(name: string, points: DesignPoint[], width: number, height: number, supports: boolean) {
      const line = new T.Group();
      line.name = name;
      group.add(line);
      const length = parcelPathLength(points);
      if (length < .04) return;
      const sections = Math.max(1, Math.ceil(length / .17));
      for (let i = 0; i < sections; i++) {
        const pose = parcelPose(points, (i + .5) / sections);
        const frame = new T.Group();
        frame.position.set(pose.x, elevation + height, pose.z);
        frame.rotation.y = pose.heading;
        line.add(frame);
        const span = length / sections + .023;
        box(frame, 0, -.087, 0, width, .075, span, dark);
        for (const x of [-width * .49, width * .49])
          box(frame, x, -.031, 0, .046, .118, span, simulationBlue);
        rod(frame, new T.Vector3(-width * .46, -.033, 0),
          new T.Vector3(width * .46, -.033, 0), .031, simulationSteel);
        if (supports && i % 8 === Math.min(3, sections - 1)) {
          for (const x of [-width * .40, width * .40]) {
            box(frame, x, -height / 2, 0, .067, height, .065, simulationSteel);
            box(frame, x, -height + .012, 0, .18, .023, .17, dark);
          }
        }
      }
    }
    for (const m of f.modules) {
      const g = new T.Group();
      g.position.set(m.x, elevation, m.z);
      g.rotation.y = (-m.rotation * Math.PI) / 180;
      group.add(g);
      g.name = m.label;
      g.userData.moduleId = m.id;
      const moduleLocations = locationsByModule.get(m.id) || [];
      const loc = moduleLocations[0];
      if (loc) g.userData.locationId = loc.id;
      const color = material(
        equipmentCatalog.find((e) => e.id === m.kind)?.color || "#a2b7d2",
      );
      const source = m.sourceId && fixtures.get(m.sourceId);
      if (m.parcelStage === "turn" && source)
        transferDeck(m.label, parcelTurn(m, source), .98, parcelDeck(m), true);
      if (hasTransfers && runsParcelFlow(m)) {
        for (const id of [m.targetId, m.exceptionTargetId, m.irregularTargetId]) {
          const next = id && fixtures.get(id);
          if (!next || (next.sourceId && next.sourceId !== m.id)) continue;
          transferDeck(m.label + " → " + next.label, parcelHandoff(m, next).deck,
            .88, parcelDeck(m), false);
        }
      }
      if (m.parcelStage) {
        const edges = [-m.width / 2 + .055, m.width / 2 - .055];
        if (["scan", "photo-eye"].includes(m.parcelStage)) {
          for (const x of edges) {
            box(g, x, m.height + .27, 0, .10, .61, .16, simulationBlue);
            box(g, x * .89, m.height + .19, 0, .10, .09, .12, photoEye);
          }
          if (m.parcelStage === "scan") {
            box(g, 0, m.height + .63, 0, m.width, .19, .86, simulationSteel);
            box(g, 0, m.height + .531, -.14, .45, .035, .16, photoEye);
            box(g, m.width / 2 - .08, m.height + .79, .24, .12, .20, .12, photoEye);
          }
        }
        if (["singulate", "gap", "align"].includes(m.parcelStage)) {
          for (const x of edges) {
            const guide = box(g, x * .86, m.height + .075, 0, .062, .13, m.depth * .82, simulationSteel);
            if (m.parcelStage === "singulate" || m.parcelStage === "align") guide.rotation.y = x > 0 ? -.11 : .11;
          }
          if (m.parcelStage === "gap") for (const z of [-m.depth * .23, m.depth * .23])
            box(g, edges[0], m.height + .14, z, .11, .26, .10, photoEye);
        }
        if (m.parcelStage === "divert") {
          for (const sign of [-1, 1]) {
            const side = box(g, sign * m.width * .38, m.height - .035, 0, .45, .12, 1.1, simulationSteel);
            side.rotation.z = sign * -.19;
          }
          box(g, 0, m.height + .017, 0, .40, .028, .80, yellow);
        }
        if (m.parcelStage === "bag") {
          if (!placeOperation(operations, "BaggerHead", g)) {
            for (const x of [-.49, .49]) box(g, x, .81, 0, .08, 1.59, .09, simulationSteel);
            box(g, 0, 1.51, 0, .99, .17, .40, simulationBlue);
            rod(g, new T.Vector3(-.25, 1.49, .27), new T.Vector3(.25, 1.49, .27), .113, white);
            box(g, 0, 1.06, 0, .5, .08, .2, yellow);
          }
          transferDeck(m.label, [localPoint(m, 0, -m.depth / 2), localPoint(m, 0, m.depth / 2)],
            .84, parcelDeck(m), true);
        }
        if (m.parcelStage === "carousel") {
          const sides = [-m.width * .45, m.width * .45];
          for (const x of sides) {
            for (const z of [-m.depth * .44, 0, m.depth * .44])
              box(g, x, m.height / 2, z, .098, m.height, .12, simulationSteel);
            for (const y of [.48, 1.43, 2.18, m.height - .09])
              box(g, x, y, 0, .10, .12, m.depth * .90, simulationBlue);
            for (const z of [-m.depth * .31, .03, m.depth * .31])
              for (const y of [1.5, 2.25]) {
                box(g, x * .65, y - .035, z, .59, .07, .80, simulationSteel);
                placeOperation(operations, "WarehouseTote", g, x * .60, y, z, Math.PI / 2);
              }
          }
          for (const z of [-m.depth * .43, m.depth * .43])
            box(g, 0, m.height - .095, z, m.width * .92, .14, .095, simulationSteel);
          transferDeck(m.label, [localPoint(m, 0, -m.depth / 2), localPoint(m, 0, m.depth / 2)],
            .89, parcelDeck(m), true);
        }
        label(g, m.label, 0, .025, m.depth / 2 + .15, Math.min(m.width * 1.25, 2.6));
      }
      if (m.kind === "area" && m.floorMarking) {
        const paint = markingPaint[m.floorMarking];
        if (m.floorMarking === "crossing") {
          for (let x = -m.width / 2 + .24; x < m.width / 2; x += .49)
            box(g, x, .015, 0, .22, .005, m.depth, paint).castShadow = false;
        } else {
          for (const x of [-m.width / 2, m.width / 2])
            box(g, x, .015, 0, .095, .006, m.depth, paint).castShadow = false;
          for (let z = -m.depth / 2 + .8; z < m.depth / 2 - .6; z += 2.25) {
            if (m.floorMarking === "vehicle")
              box(g, 0, .015, z, .064, .005, .72, paint).castShadow = false;
            else
              box(g, 0, .015, z, m.width * .66, .005, .13, paint).castShadow = false;
          }
        }
      } else if (m.kind === "area") {
        const tint = new T.MeshBasicMaterial({
          color: (
            {
              inbound: "#3c7be8",
              staging: "#18a399",
              storage: "#6276ba",
              packing: "#bc9453",
              outbound: "#357e83",
            } as const
          )[m.zone || "storage"],
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
        });
        materials.add(tint);
        box(g, 0, 0.006, 0, m.width, 0.008, m.depth, tint).castShadow = false;
        label(
          g,
          m.label,
          0,
          0.025,
          -m.depth / 2 + 0.7,
          Math.min(7, m.width * 0.8),
        );
      } else if (m.kind === "aisle") {
        if (modeled) {
          const lighting = new T.Group();
          lighting.position.copy(g.position);
          lighting.rotation.copy(g.rotation);
          roof.add(lighting);
          hangAisleFixtures(modeled.equipment, lighting, 0, f.height, 0, m.bays * 2.4);
        }
        for (const side of [-1, 1]) {
          const x = side * (m.aisleWidth / 2 + 0.6),
            height = m.levels * 1.25 + 0.3;
          const detailed = modeled && addRackModels(modeled.equipment, g, {
            x, z: 0, bays: m.bays, height, levels: m.levels, beamY: 0.3, deckOffset: -0.077,
          });
          if (!detailed) for (let b = 0; b <= m.bays; b++)
            for (const dx of [-0.57, 0.57]) {
              const z = (b - m.bays / 2) * 2.4;
              box(g, x + dx, height / 2, z, 0.09, height, 0.09, blue);
              box(g, x + dx, 0.15, z, 0.16, 0.3, 0.16, beam);
            }
          for (let level = 0; level < m.levels; level++) {
            const y = level * 1.25 + 0.3;
            if (!detailed) for (const dx of [-0.58, 0.58])
              box(g, x + dx, y, 0, 0.08, 0.1, m.bays * 2.4, beam);
            if (!detailed) box(g, x, y - 0.03, 0, 1.05, 0.03, m.bays * 2.4, steel);
          }
        }

        for (const side of [-1, 1]) {
          const x = side * (m.aisleWidth / 2 + 0.6),
            h = m.levels * 1.25 + 0.3;
          for (let b = 0; b <= m.bays; b++) {
            const z = (b - m.bays / 2) * 2.4;
            if (!modeled?.equipment.has("RackGuard")) for (const dx of [-0.58, 0.58]) {
              box(g, x + dx, 0.035, z, 0.22, 0.07, 0.22, dark);
              box(g, x + dx, 0.38, z, 0.12, 0.7, 0.13, yellow);
            }
            for (let y = 0.5; (!efficientAssets || b === 0 || b === m.bays || b % 4 === 0) &&
              y < h; y += efficientAssets ? 1.8 : .9) {
              rod(
                g,
                new T.Vector3(x - 0.58, y, z),
                new T.Vector3(x + 0.58, Math.min(y + 0.8, h), z),
                0.018,
                steel,
              );
              rod(
                g,
                new T.Vector3(x + 0.58, y, z),
                new T.Vector3(x - 0.58, Math.min(y + 0.8, h), z),
                0.018,
                steel,
              );
            }
          }
          for (
            let b = 1;
            b <= m.bays;
            b += Math.max(1, Math.ceil(m.bays / (efficientAssets ? 5 : 24)))
          ) {
            const z = (b - (m.bays + 1) / 2) * 2.4;
            label(g, `B${String(b).padStart(2, "0")}`, x, 0.025, z, 1);
          }
        }
        for (const x of [-m.aisleWidth / 2 + 0.15, m.aisleWidth / 2 - 0.15])
          box(g, x, 0.013, 0, 0.06, 0.012, m.bays * 2.4 + 1, yellow);
        for (let z = -m.bays * 1.2 + 1; z < m.bays * 1.2; z += 5)
          architecture.paintArrow(g, 0, z);
        addStorageStock({
          root, geometry: cube, cartonGeometry: modeled?.cartonGeometry, materialFor: stockMaterials,
          marker: stockMarker, proxy,
          bins: moduleLocations, stock, pickIds: binMeshes, binsPerBay: m.bins,
          angle: (-m.rotation * Math.PI) / 180, deckOffset: -0.065, compact,
        });
        label(g, `AISLE ${m.number}`, 0, 0.03, -m.bays * 1.2 - 0.5, 2.7);
        const sign = aisleNumber(
          m.number,
          0,
          m.levels * 1.25 + 1.5,
          -m.bays * 1.2,
          efficientAssets,
        );
        g.add(sign.sprite);
        textures.add(sign.texture);
        materials.add(sign.material);
      } else if (m.kind === "inbound" || m.kind === "outbound") {
        for (const x of [-m.width / 2 + 0.12, m.width / 2 - 0.12])
          box(g, x, 1.9, -m.depth / 2 + 0.08, 0.24, 3.8, 0.3, dark);
        box(g, 0, 3.8, -m.depth / 2 + 0.08, m.width, 0.25, 0.3, dark);
        box(g, 0, 1.9, -m.depth / 2 + 0.14, m.width - 0.35, 3.7, 0.06, steel);
        for (let y = 0.4; y < 3.7; y += 0.3)
          box(g, 0, y, -m.depth / 2 + 0.18, m.width - 0.4, 0.025, 0.015, white);
        label(
          g,
          `${m.kind === "inbound" ? "IN" : "OUT"}-${m.number}`,
          0,
          0.035,
          0.2,
          2,
        );

        for (const side of [-1, 1]) {
          box(
            g,
            side * (m.width / 2 + 0.18),
            0.55,
            -m.depth / 2 + 0.4,
            0.15,
            1.1,
            0.15,
            yellow,
          );
          box(
            g,
            side * (m.width / 2 - 0.12),
            0.025,
            0,
            0.05,
            0.015,
            m.depth,
            yellow,
          );
          box(
            g,
            side * (m.width / 2 + 0.2),
            -0.45,
            -m.depth / 2 - 6,
            0.07,
            0.015,
            12,
            white,
          );
        }
        box(
          g,
          0,
          0.12,
          -m.depth / 2,
          Math.max(1, m.width - 1),
          0.2,
          0.8,
          steel,
        );
        if ((loc && dockedTrucks.has(loc.id)) || designPreview) {
          const truckGroup = new T.Group();
          truckGroup.position.set(0, -0.5, -m.depth / 2);
          g.add(truckGroup);
          truckGroup.userData.locationId = loc?.id;
          if (!placeOperation(operations, "DockTruck", truckGroup)) assets.truck(truckGroup);
        }
      } else if (m.parcelStage === "turn" && source) {
        // The curved transfer uses the same geometry that drives parcel travel.
      } else if (m.kind === "belt" || m.kind === "roller" || m.kind === "sorter") {
        const surface = m.kind === "belt" ? "ParcelBelt" : m.kind === "sorter" ? "SortConveyor" : "RollerConveyor";
        if (placeOperation(operations, surface, g, 0, 0, 0, 0,
          [m.width / .82, m.height / .764, m.depth / 1.68])) {
          if (designPreview && !hasTransfers && m.task !== "idle")
            box(g, 0, m.height + 0.2, 0, 0.6, 0.4, 0.6, cardboard);
        } else {
          box(g, 0, m.height - 0.1, 0, m.width, 0.2, m.depth, dark);
          for (const x of [-m.width / 2, m.width / 2])
            box(g, x, m.height, 0, 0.08, 0.16, m.depth, steel);
          for (let z = -m.depth / 2 + 0.2; z < m.depth / 2; z += 0.3)
            box(
              g,
              0,
              m.height + 0.015,
              z,
              m.width - 0.15,
              0.035,
              m.kind === "roller" ? 0.08 : 0.015,
              m.kind === "roller" ? steel : color,
            );
          for (const x of [-m.width / 2 + 0.15, m.width / 2 - 0.15])
            for (const z of [-m.depth / 2 + 0.3, m.depth / 2 - 0.3])
              box(g, x, m.height / 2, z, 0.09, m.height, 0.09, steel);
          if (designPreview && !hasTransfers && m.task !== "idle")
            box(g, 0, m.height + 0.2, 0, 0.6, 0.4, 0.6, cardboard);
        }
      } else if (m.kind === "lift") {
        const inParcelLine = m.parcelStage === "lift";
        const deckHeight = inParcelLine ? parcelDeck(m) : .17;
        for (const x of [-m.width / 2 + .09, m.width / 2 - .09]) {
          for (const z of [-m.depth * .42, m.depth * .42]) {
            box(g, x, m.height / 2, z, .14, m.height, .15, simulationBlue);
            box(g, x, .035, z, .34, .07, .31, dark);
          }
          for (let y = .4; y < m.height; y += .5) {
            box(g, x, y, 0, .033, .045, m.depth * .80, simulationSteel);
          }
          for (let z = -m.depth * .37; z <= m.depth * .37; z += .24) {
            box(g, x, m.height / 2, z, .032, m.height - .15, .035, simulationSteel);
          }
        }
        for (const z of [-m.depth * .42, m.depth * .42]) {
          box(g, 0, m.height - .12, z, m.width, .16, .14, simulationBlue);
          box(g, 0, deckHeight + .96, z, m.width, .14, .13, yellow);
          box(g, -m.width * .40, deckHeight + .57, z, .16, .26, .12, dark);
          box(g, -m.width * .40, deckHeight + .62, z, .055, .059, .13, photoEye);
        }
        placeOperation(operations, "ToteLiftDrive", g, 0, m.height - .72, 0, 0, [.89, .92, .89]);
        for (const x of [-.69, .69]) {
          box(g, x, m.height / 2, 0, .033, m.height - .26, .072, steel);
          box(g, x * 1.1, deckHeight + .055, -m.depth * .43, .10, .13, .13, yellow);
        }
        if (inParcelLine)
          transferDeck(m.label, [localPoint(m, 0, -m.depth / 2), localPoint(m, 0, m.depth / 2)],
            .88, deckHeight, true);
        else {
          box(g, 0, deckHeight - .06, 0, m.width * .83, .12, m.depth * .83, stairTreads);
          for (let x = -m.width * .36; x < m.width * .4; x += .19)
            box(g, x, deckHeight, 0, .027, .018, m.depth * .79, steel);
        }
      } else if (m.kind === "office") {
        if (!placeOperation(operations, "OperationsOffice", g, 0, 0, 0, 0,
          [m.width / 6, m.height / 3, m.depth / 5])) {
          for (const x of [-m.width / 2 + .06, m.width / 2 - .06])
            box(g, x, m.height / 2, 0, .12, m.height, m.depth, officePanels);
          box(g, 0, m.height / 2, m.depth / 2 - .06, m.width, m.height, .12, officePanels);
          for (const y of [.42, m.height - .38])
            box(g, -m.width * .09, y, -m.depth / 2 + .07, m.width * .82, .74, .13, officePanels);
          for (const x of [-.46, -.22, .03, .29, .46])
            box(g, x * m.width, m.height / 2, -m.depth / 2 + .07, .065, m.height, .087, steel);
          for (const x of [-m.width * .22, m.width * .18]) {
            box(g, x, .82, m.depth * .23, 1.45, .08, .75, pallet);
            box(g, x, 1.04, m.depth * .28, .53, .32, .08, glass);
            for (const offset of [-.62, .62])
              box(g, x + offset, .40, m.depth * .23, .067, .81, .62, dark);
          }
        }
        label(g, m.label, 0, .027, -m.depth / 2 - .36, Math.min(4.6, m.width));
      } else if (m.kind === "stairs") {
        drawStair(g, m);
      } else if (m.kind === "charger") {
        if (!placeOperation(operations, "RobotChargingStation", g, 0, 0, 0, 0,
          [m.width / 1.14, m.height / .98, m.depth / .6])) {
          box(g, 0, .05, 0, m.width, .1, m.depth, simulationBlue);
          box(g, 0, m.height * .54, 0, m.width * .61, m.height * .82, m.depth * .63, steel);
          box(g, 0, .17, -m.depth * .39, m.width * .46, .13, .13, dark);
          for (const x of [-.12, .12]) box(g, x, .17, -m.depth * .48, .093, .053, .04, yellow);
          box(g, 0, m.height * .77, -m.depth * .32, .18, .071, .04, photoEye);
        }
      } else if (m.kind === "column") {
        if (!placeOperation(operations, "WideFlangeColumn", g, 0, 0, 0, 0,
          [m.width / .54, m.height / 3, m.depth / .54])) {
          box(g, 0, .055, 0, m.width, .11, m.depth, steel);
          box(g, 0, m.height / 2, 0, m.width * .23, m.height, m.depth * .81, simulationBlue);
          for (const z of [-m.depth * .35, m.depth * .35])
            box(g, 0, m.height / 2, z, m.width * .80, m.height, .058, simulationBlue);
        }
        for (const x of [-m.width / 2 - .08, m.width / 2 + .08])
          box(g, x, .43, 0, .066, .86, .064, yellow);
      } else if (m.kind === "exit") {
        for (const x of [-m.width * .47, m.width * .47])
          box(g, x, m.height / 2, 0, .09, m.height, .18, simulationSteel);
        box(g, 0, m.height - .05, 0, m.width, .10, .18, simulationSteel);
        box(g, 0, m.height / 2 - .035, 0, m.width * .85, m.height - .14, .091, simulationBlue);
        box(g, 0, m.height * .70, -.052, m.width * .51, .46, .02, glass);
        rod(g, new T.Vector3(-m.width * .34, m.height * .46, -.105),
          new T.Vector3(m.width * .34, m.height * .46, -.105), .025, steel);
        box(g, 0, m.height + .09, -.02, m.width * .52, .16, .08, photoEye);
      } else if (m.kind === "asrs" && m.parcelStage === "carousel") {
        // The visible tray-and-rail body is built in the stage detail above.
      } else if (m.kind === "asrs") {
        const bays = Math.max(1, Math.min(40, Math.round(m.depth / 1.4)));
        const decks = Math.max(1, Math.min(14, Math.round(m.height / .78)));
        const baySpan = m.depth / bays, deckRise = m.height / decks;
        for (const x of [-m.width * .43, m.width * .43]) {
          for (let bay = 0; bay <= bays; bay++)
            box(g, x, m.height * .5, (bay - bays / 2) * baySpan, .08, m.height, .085, simulationBlue);
          for (let deck = 0; deck < decks; deck++) {
            const y = (deck + .38) * deckRise;
            box(g, x * .70, y, 0, m.width * .33, .076, m.depth * .98, simulationSteel);
            for (let bay = 0; bay < bays; bay++) {
              if ((bay + deck) % 5 === 2) continue;
              const z = (bay + .5 - bays / 2) * baySpan;
              if (!placeOperation(operations, "WarehouseTote", g, x * .65, y + .05, z, 0,
                [Math.min(1, m.width * .33 / .74), 1, Math.min(1.45, baySpan * 1.24)]))
                box(g, x * .65, y + .12, z, m.width * .27, .16, Math.min(.72, baySpan * .8), simulationBlue);
            }
          }
        }
        label(g, "AS/RS", 0, m.height + 0.03, 0, 4);
      } else if (m.kind === "robot-arm") {
        const pedestal = new T.Group();
        const parcelCell = hasTransfers && (m.parcelStage === "induct" || m.parcelStage === "palletize");
        if (parcelCell) {
          pedestal.position.x = -.73;
          transferDeck(m.label, [localPoint(m, 0, -m.depth / 2), localPoint(m, 0, m.depth / 2)],
            .77, parcelDeck(m), true);
        }
        const linkage = new T.Group();
        linkage.userData.animated = true;
        linkage.position.y = .58;
        if (placeOperation(operations, "RobotArmBase", pedestal) &&
            placeOperation(operations, "RobotArmLinkage", linkage, 0, -.58)) {
          pedestal.add(linkage);
          pedestal.scale.set(parcelCell ? .70 : m.width / 1.6, m.height / 1.8, parcelCell ? .78 : m.depth / 1.6);
          g.add(pedestal);
          if (m.parcelStage === "induct" || m.parcelStage === "palletize") {
            stationArms.set(m.id, { joint: linkage, travel: 0 });
          } else operators.push({ arm: linkage, phase: m.number });
        } else {
          box(g, 0, 0.3, 0, 1, 0.6, 1, dark);
          box(g, 0, 1, 0, 0.3, 1, 0.3, color);
          const arm = box(g, 0.4, 1.65, 0, 1, 0.25, 0.25, color);
          box(g, 0.9, 1.35, 0, 0.18, 0.6, 0.18, steel);
          operators.push({ arm, phase: m.number });
        }
        for (const x of [-m.width / 2, m.width / 2])
          box(g, x, 0.5, 0, 0.04, 1, m.depth, beam);
      } else if (
        mobileRobots.includes(m.kind as (typeof mobileRobots)[number])
      ) {
        g.userData.animated = true;
        if (m.kind === "humanoid") {
          if (!placeOperation(operations, "HumanoidHandler", g)) box(g, 0, .8, 0, .42, 1.6, .28, simulationBlue);
        } else if (!placeOperation(operations, m.kind === "tugger" ? "PalletTug" : "MobileRobot", g, 0, 0, 0, 0,
          [m.width / .99, m.height / (m.kind === "tugger" ? .53 : .32), m.depth / 1.27])) {
          assets.robot(g, m.width, m.height, m.depth);
        }
        const load = new T.Group();
        load.visible = false;
        load.name = "Simulated carried load";
        g.add(load);
        if (m.kind === "humanoid") box(load, 0, 1.02, .32, .35, .26, .33, cardboard);
        else {
          const cargoY = m.kind === "tugger" ? .43 : m.height + .05;
          const cargoZ = m.kind === "tugger" ? -.63 : 0;
          box(load, 0, cargoY, cargoZ, .64, .09, .64, pallet);
          box(load, -.14, cargoY + .19, cargoZ, .29, .29, .47, cardboard);
          box(load, .16, cargoY + .15, cargoZ, .26, .21, .39, cardboard);
        }
        load.traverse(object => { object.castShadow = false; });
        mobile.push({ object: g, load, module: m, floorIndex: fi });
        if (m.route.length > 1) {
          const geo = new T.BufferGeometry().setFromPoints(
            m.route.map((p) => new T.Vector3(p.x, elevation + 0.04, p.z)),
          );
          geometries.add(geo);
          const mat = new T.LineBasicMaterial({ color: "#329db1" });
          materials.add(mat);
          group.add(new T.Line(geo, mat));
        }
      } else if (m.parcelStage === "bag") {
        placeOperation(operations, "WarehouseTote", g, m.width * .36, 0, .3);
      } else if (["packing", "quality", "machine"].includes(m.kind)) {
        const bench = m.kind === "packing" ? "PackingBench" : m.kind === "quality" ? "QualityBench" : "ScanBench";
        const packingLane = m.parcelStage === "pack";
        if (packingLane) transferDeck(m.label, [localPoint(m, 0, -m.depth / 2), localPoint(m, 0, m.depth / 2)],
          .89, parcelDeck(m), true);
        const benchOffset = packingLane ? .86 : 0;
        if (!placeOperation(operations, bench, g, benchOffset, 0, 0, Math.PI,
          [m.width * (packingLane ? .48 : 1) / 2.10, m.height / 1.02, (packingLane ? 1.12 : m.depth) / .95])) {
          if (packingLane) box(g, benchOffset, m.height - .05, 0, .72, .10, 1.3, steel);
          else {
            box(g, 0, m.height, 0, m.width, 0.15, m.depth, steel);
            for (const x of [-m.width / 2 + 0.15, m.width / 2 - 0.15])
              for (const z of [-m.depth / 2 + 0.15, m.depth / 2 - 0.15])
                box(g, x, m.height / 2, z, 0.1, m.height, 0.1, dark);
            box(g, m.width * 0.25, m.height + 0.13, -m.depth * 0.18, 0.08, 0.26, 0.08, steel);
            box(g, m.width * 0.25, m.height + 0.43, -m.depth * 0.18, 0.55, 0.34, 0.055, dark);
            box(g, m.width * 0.25, m.height + 0.43, -m.depth * 0.18 + 0.032, 0.48, 0.27, 0.012, glass);
            box(g, m.width * 0.25, m.height + 0.02, m.depth * 0.04, 0.42, 0.035, 0.15, dark);
            box(g, -m.width * 0.32, m.height + 0.14, -m.depth * 0.25, 0.35, 0.28, 0.27, white);
            box(g, -m.width * 0.32, m.height + 0.2, -m.depth * 0.25 + 0.14, 0.27, 0.035, 0.01, dark);
          }
        }
        if (!(loc && drawLoad(g, loc.id, -m.width * .17, m.height + .025, 0, {
          width: m.width * .42, depth: m.depth * .63, height: .65,
        })) && designPreview)
          box(g, -m.width * 0.25, m.height + 0.15, 0, 0.5, 0.3, 0.5, cardboard);

        if (!compact && ["packing", "quality"].includes(m.kind) &&
            !placeOperation(operations, "WarehouseWorker", g, packingLane ? 1.5 : -m.width * .19, 0,
              packingLane ? 0 : -m.depth / 2 - .37, packingLane ? Math.PI / 2 : Math.PI)) {
          const person = new T.Group();
          person.position.set(packingLane ? 1.5 : -m.width * 0.22, 0, packingLane ? 0 : m.depth * 0.42);
          g.add(person);
          for (const x of [-0.12, 0.12]) {
            box(person, x, 0.38, 0, 0.16, 0.65, 0.18, dark);
            box(person, x, 0.06, -0.03, 0.18, 0.12, 0.3, dark);
          }
          box(person, 0, 0.94, 0, 0.45, 0.58, 0.25, vest);
          box(person, 0, 1.36, 0, 0.28, 0.3, 0.27, skin);
          box(person, 0, 1.53, 0, 0.31, 0.12, 0.3, yellow);
          for (const x of [-0.28, 0.28])
            rod(
              person,
              new T.Vector3(x, 1.1, 0),
              new T.Vector3(x * 0.6, 0.94, -0.32),
              0.055,
              skin,
            );
          box(person, 0.2, 0.95, -0.33, 0.08, 0.08, 0.15, dark);
        }
      } else if (["staging", "returns", "pallet-buffer"].includes(m.kind)) {
        box(g, 0, 0.01, 0, m.width, 0.015, m.depth, color);
        if (m.kind !== "returns" || !placeOperation(operations, "ReturnsCage", g)) {
          const detailedPallet = modeled?.equipment.get("TimberPallet")?.clone();
          if (detailedPallet) g.add(detailedPallet);
          else box(g, 0, 0.12, 0, 1.1, 0.2, 1.2, pallet);
        }
        if (
          !(loc && drawLoad(g, loc.id, 0, m.kind === "returns" ? .20 : .22, 0, {
            width: Math.min(m.width, 1.05), depth: Math.min(m.depth, .93),
            height: m.kind === "returns" ? .88 : 1.25,
          })) && designPreview
        )
          for (let i = 0; i < 3; i++)
            box(
              g,
              ((i % 2) - 0.5) * 0.45,
              0.5 + Math.floor(i / 2) * 0.45,
              0,
              0.4,
              0.45,
              0.6,
              cardboard,
            );
      } else if (m.kind === "forklift") {
        const lift = assets.forklift(g);
        lift.scale.set(m.width / 1.15, m.height / 2.6, m.depth / 2.5);
      } else {
        box(g, 0, m.height / 2, 0, m.width, m.height, m.depth, color);
        label(g, m.label, 0, m.height + 0.02, 0, Math.min(3, m.width));
      }
    }
    instanceStatic(group);
    instanceStatic(wallGroup, new Set(), facadeGroups);
    instanceStatic(roof);
  });
  const highlightMat = new T.MeshBasicMaterial({
    color: "#20b9ad",
    wireframe: true,
  });
  materials.add(highlightMat);
  const highlight = new T.Mesh(cube, highlightMat);
  root.add(highlight);
  highlight.visible = false;
  const original = new Map<T.Mesh, T.Material | T.Material[]>(),
    ghosts = new Map<T.Material, T.Material>();
  interiorShell.traverse((o) => {
    if (o instanceof T.Mesh) original.set(o, o.material);
  });
  let lastShell: string | undefined;
  const setShell = (style: "solid" | "cutaway" | "hidden") => {
    if (style === lastShell) return;
    lastShell = style;
    interiorShell.visible = style !== "hidden";
    if (style === "hidden") return;
    original.forEach((mat, mesh) => {
      const ghost = (m: T.Material) => {
        let g = ghosts.get(m);
        if (!g) {
          g = m.clone();
          g.transparent = true;
          g.opacity = 0.14;
          g.depthWrite = false;
          materials.add(g);
          ghosts.set(m, g);
        }
        return g;
      };
      const keepSolid = style === "solid" || !mesh.parent?.userData.cutaway;
      mesh.material = keepSolid
        ? mat
        : Array.isArray(mat)
          ? mat.map(ghost)
          : ghost(mat);
      mesh.castShadow = keepSolid && !compact;
    });
  };
  let visibleFloor: string | undefined;
  const setActiveFloor = (id?: string) => {
    visibleFloor = id;
    const index = design.floors.findIndex((f) => f.id === id);
    floors.forEach((g, i) => (g.visible = index < 0 || i === index));
    roofs.forEach((g, i) => (g.visible = index < 0 || i === index));
    walls.forEach((g, i) => (g.visible = index < 0 || i === index));
    ground.visible = index <= 0;
    yard.visible = index <= 0;
    binMeshes.forEach(
      (_, mesh) => (mesh.visible = index < 0 || mesh.userData.floorId === id),
    );
    for (const part of parcelMeshes.values()) part.mesh.visible = !id || part.floorId === id || part.departureFloor === id;
    liftPlatform.visible = !!liftFloor && (!id || [liftFloor, liftOrigin].includes(id));
  };
  const specs = new Map(design.floors.flatMap((floor, index) => floor.modules.map((module) =>
    [module.id, { module, y: floorElevation(design, index), floorId: floor.id }] as const)));
  const simulationLayer = new T.Group();
  simulationLayer.name = "Simulation parcels";
  simulationLayer.userData.animated = true;
  root.add(simulationLayer);
  const liftPlatform = box(simulationLayer, 0, 0, 0, 1.13, .085, .98, simulationSteel);
  liftPlatform.castShadow = false;
  liftPlatform.visible = false;
  const liftTarget = new T.Vector3();
  let liftFloor: string | undefined, liftOrigin: string | undefined;
  const parcelMeshes = new Map<string, { mesh: T.Group; target: T.Vector3; heading: number; floorId: string; departureFloor?: string }>();
  const robotTargets = new Map<string, { position: T.Vector3; heading: number }>();
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const parcelPaints = [material("#b68a58"), material("#f0e8d7"), material("#c07f3e")];
  let simulated = false;
  const setAutomation = (
    state?: AutomationState,
  ) => {
    simulated = !!state;
    const carrying = new Set(state?.missions.filter(mission => mission.load?.pickedAt !== undefined &&
      mission.load.droppedAt === undefined && ["Running", "Cancelled"].includes(mission.status))
      .map(mission => mission.robotId));
    for (const { object, load, module: m, floorIndex } of mobile) {
      load.visible = carrying.has(m.id);
      const robot = state?.robots.find((r) => r.id === m.id);
      const position = new T.Vector3(robot?.x ?? m.x, floorElevation(design, floorIndex), robot?.z ?? m.z);
      const heading = robot?.heading ?? (-m.rotation * Math.PI) / 180;
      if (!robot || !robotTargets.has(m.id) || reduce) {
        object.position.copy(position);
        object.rotation.y = heading;
      }
      if (robot) robotTargets.set(m.id, { position, heading });
      else robotTargets.delete(m.id);
    }
    stationArms.forEach((arm, id) => {
      const tote = state?.totes.find((item) => item.equipmentId === id && item.status !== "Delivered");
      arm.travel = tote?.dwell ? Math.sin(Math.min(1, tote.dwell / (id === "induct" ? 1.6 : 2.4)) * Math.PI) : 0;
      if (reduce) arm.joint.rotation.set(-.27 * arm.travel, .64 * arm.travel, 0);
    });
    const active = new Set<string>();
    const wasLifting = !!liftFloor;
    liftFloor = undefined;
    liftOrigin = undefined;
    for (const tote of state?.totes ?? []) {
      const spec = specs.get(tote.equipmentId);
      if (!spec || (tote.status === "Delivered" && !tote.parcel)) continue;
      active.add(tote.id);
      const m = spec.module;
      const size = tote.parcel?.length ?? .28;
      const length = m.parcelStage === "lift" ? m.depth : parcelLength(m);
      const along = runsParcelFlow(m) ? Math.min(1, tote.progress / length) - .5 : 0;
      let p = localPoint(m, 0, along * m.depth);
      let height = parcelDeck(m), heading = -m.rotation * Math.PI / 180;
      let railFloor = spec.y;
      const from = tote.transfer && specs.get(tote.transfer.fromId);
      const source = m.sourceId && specs.get(m.sourceId)?.module;
      if (tote.transfer?.vertical && from) {
        const fraction = tote.transfer.progress / tote.transfer.length;
        p = m;
        railFloor = T.MathUtils.lerp(from.y, spec.y, fraction);
        liftOrigin = from.floorId;
        liftFloor = spec.floorId;
        liftTarget.set(p.x, railFloor + height - .043, p.z);
        if (reduce || !wasLifting) liftPlatform.position.copy(liftTarget);
      } else if (tote.transfer && from) {
        const fraction = tote.transfer.progress / tote.transfer.length;
        const pose = parcelPose(parcelHandoff(from.module, m).path, fraction);
        p = pose;
        heading = pose.heading;
        height = T.MathUtils.lerp(parcelDeck(from.module), height, Math.max(0, fraction * 3 - 2));
      } else if (m.parcelStage === "turn" && source) {
        const path = parcelTurn(m, source);
        const pose = parcelPose(path, tote.progress / parcelPathLength(path));
        p = pose;
        heading = pose.heading;
      }
      const target = new T.Vector3(p.x, railFloor + height + .105, p.z);
      let part = parcelMeshes.get(tote.id);
      if (!part) {
        const input = specs.get(tote.visited[0]);
        const isOrderTote = design.floors.some(floor => floor.id === input?.floorId && floor.mezzanine);
        const mesh = new T.Group();
        mesh.name = tote.label;
        mesh.position.copy(target);
        if (!isOrderTote || !placeOperation(operations, "WarehouseTote", mesh, 0, -.105, 0, 0,
          [.50, 1.18, size / .52])) {
          const parcel = box(mesh, 0, 0, 0, .25, .21, size,
            isOrderTote ? simulationBlue : parcelPaints[2 - (tote.parcel?.barcode.length ?? 0) % 3]);
          parcel.castShadow = false;
          box(mesh, 0, .107, 0, .054, .003, size, cardboard).castShadow = false;
          box(mesh, 0, -.010, size / 2 + .002, .105, .055, .004, white).castShadow = false;
        }
        mesh.traverse(object => { object.castShadow = false; });
        simulationLayer.add(mesh);
        mesh.rotation.y = heading;
        part = { mesh, target, heading, floorId: spec.floorId };
        parcelMeshes.set(tote.id, part);
      } else {
        part.target.copy(target);
        if (reduce) {
          part.mesh.position.copy(target);
          part.mesh.rotation.y = heading;
        }
      }
      part.heading = heading;
      part.floorId = spec.floorId;
      part.departureFloor = tote.transfer?.vertical && from ? from.floorId : undefined;
      part.mesh.visible = !visibleFloor || visibleFloor === part.floorId || visibleFloor === part.departureFloor;
    }
    for (const [id, part] of parcelMeshes) {
      if (active.has(id)) continue;
      part.mesh.removeFromParent();
      parcelMeshes.delete(id);
    }
    liftPlatform.visible = !!liftFloor && (!visibleFloor || [liftFloor, liftOrigin].includes(visibleFloor));
  };
  function animate(elapsed: number, dt = .016) {
    const blend = 1 - Math.exp(-6 * dt);
    if (liftPlatform.visible) liftPlatform.position.lerp(liftTarget, blend);
    for (const { mesh, target, heading } of parcelMeshes.values()) {
      mesh.position.lerp(target, blend);
      look.setFromAxisAngle(T.Object3D.DEFAULT_UP, heading);
      mesh.quaternion.slerp(look, blend);
    }
    stationArms.forEach(({ joint, travel }) => {
      joint.rotation.x += (-.27 * travel - joint.rotation.x) * blend;
      joint.rotation.y += (.64 * travel - joint.rotation.y) * blend;
    });
    if (simulated) for (const { object, module } of mobile) {
      const plan = robotTargets.get(module.id);
      if (!plan) continue;
      object.position.lerp(plan.position, blend);
      look.setFromAxisAngle(T.Object3D.DEFAULT_UP, plan.heading);
      object.quaternion.slerp(look, blend);
    }
    if (simulated || !designPreview) return;
    for (const { object, module: m, floorIndex } of mobile) {
      if (m.route.length < 2 || m.task === "idle") continue;
      const lengths = m.route
          .slice(1)
          .map((p, i) => Math.hypot(p.x - m.route[i].x, p.z - m.route[i].z)),
        total = lengths.reduce((a, b) => a + b, 0);
      if (total < 0.001) continue;
      let distance = m.loop
        ? (elapsed * m.speed) % total
        : Math.min(elapsed * m.speed, total);
      for (let i = 0; i < lengths.length; i++) {
        if (distance <= lengths[i]) {
          const a = m.route[i],
            b = m.route[i + 1],
            t = distance / (lengths[i] || 1);
          object.position.set(
            a.x + (b.x - a.x) * t,
            floorElevation(design, floorIndex),
            a.z + (b.z - a.z) * t,
          );
          object.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
          break;
        }
        distance -= lengths[i];
      }
    }
  }
  return {
    root,
    layout,
    ceiling,
    interiorShell,
    ground,
    highlight,
    binMeshes,
    operators,
    wallHeight: Math.max(
      ...design.floors.map((f, i) => floorElevation(design, i) + f.height),
    ),
    setShell,
    setActiveFloor,
    setAutomation,
    animate,
    dispose: () => {
      root.traverse((o) => {
        if (o instanceof T.InstancedMesh) o.dispose();
        if (o instanceof T.Mesh) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((mat) => {
            if (mat instanceof T.MeshBasicMaterial) mat.map?.dispose();
          });
        }
      });
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      root.clear();
    },
  };
}
