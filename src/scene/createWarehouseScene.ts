import type { WarehouseModels } from "./warehouseModels";
import { loadDaylight } from "./warehouseModels";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { SSAOPass } from "three/addons/postprocessing/SSAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { buildWarehouseWorld } from "./buildWarehouseWorld";
import {
  findWalkPath,
  isWalkable,
  nearestWalkable,
} from "../domain/navigation";
import { layoutCapacity, zones } from "../domain/warehouse";
import { floorElevation } from "../domain/design";
import { dockPose } from "../domain/facility";
import { facilityBounds, frameFacility } from "./cameraFraming";
import { clampWalkPitch, createWalkMotion, walkEyeHeight, walkKey } from "./walkMovement";
import type { ItemMasterEntry } from "../domain/itemMaster";
import type { WarehouseConfig, OperationalRecord } from "../domain/warehouse";
import type { Point2 } from "../domain/navigation";
import type { AutomationState } from "../domain/automation";
export type ViewMode = "orbit" | "plan" | "side" | "walk";
export type ShellView = "cutaway" | "building" | "roofless" | "open" | "yard";
type Options = {
  config: WarehouseConfig;
  records: OperationalRecord[];
  itemMaster?: ItemMasterEntry[];
  models?: WarehouseModels;
  compact: boolean;
  quality?: "auto" | "studio" | "efficient";
  designPreview: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string) => void;
  onError: () => void;
  onExitWalk: () => void;
};
export function createWarehouseScene(host: HTMLElement, options: Options) {
  const { config: c, compact, quality = "auto" } = options;
  let needsDraw = true, activeUntil = 0, frame = 0, last = 0, visible = true;
  function schedule() {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(animate);
  }
  function wake() {
    needsDraw = true;
    if (!compact) activeUntil = performance.now() + 1800;
    schedule();
  }
  const largeLayout = Math.max(c.width, c.depth) >= 300 || layoutCapacity(c) >= 16000 ||
    (c.design ? c.design.floors.reduce((sum, floor) => sum + floor.modules.length, 0) >= 160 : c.aisles >= 75);
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const limitedMemory = deviceMemory !== undefined && deviceMemory <= 4;
  const efficientAssets = compact || quality === "efficient" || largeLayout || (quality === "auto" && limitedMemory);
  const world = buildWarehouseWorld({
    ...options, models: compact ? undefined : options.models, efficientAssets,
  }),
    scene = new T.Scene();
  scene.add(world.root);
  world.ceiling.name = "WarehouseRoof";
  world.interiorShell.name = "WarehouseShell";
  const interiorBackground = new T.Color("#e9eff5");
  const outdoorBackground = new T.Color("#c0d5e6");
  scene.background = interiorBackground;
  scene.fog = new T.Fog(
    "#e9eff5",
    Math.max(c.width, c.depth) * 2,
    Math.max(c.width, c.depth) * 5,
  );
  let renderer: T.WebGLRenderer;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", { antialias: true, powerPreference: "high-performance" });
  try {
    if (!context) throw new Error("WebGL 2 is unavailable.");
    const reversed = largeLayout && !!context.getExtension("EXT_clip_control");
    renderer = new T.WebGLRenderer({
      canvas, context, reversedDepthBuffer: reversed, logarithmicDepthBuffer: largeLayout && !reversed,
    });
  } catch (error) {
    world.dispose();
    throw error;
  }
  const efficient = efficientAssets;
  const maximumDetail = quality === "studio" && !efficient;
  const studio = maximumDetail || (!efficient && !!options.models && !!window.warehouseDesktop);
  renderer.setPixelRatio(Math.min(devicePixelRatio, compact || efficient ? 1 : maximumDetail ? 2 : 1.4));
  renderer.shadowMap.enabled = !compact && !efficient;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  host.appendChild(renderer.domElement);
  renderer.domElement.tabIndex = 0;
  const pmrem = new T.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const hdr = !efficient && !compact ? options.models?.environment : undefined;
  const environment = hdr ? pmrem.fromEquirectangular(hdr) : pmrem.fromScene(room, 0.035);
  scene.environment = environment.texture;
  scene.environmentIntensity = hdr ? 0.53 : 0.45;
  scene.environmentRotation.y = -Math.PI / 3;
  room.dispose();
  pmrem.dispose();
  const bounce = new T.HemisphereLight("#dce6f2", "#8f8172", 0.47);
  scene.add(bounce);
  const sun = new T.DirectionalLight("#fff1d9", 2.35);
  sun.position.set(
    -c.width * 0.45,
    Math.max(50, world.wallHeight + Math.max(c.width, c.depth)),
    c.depth * 0.45,
  );
  sun.castShadow = !compact;
  sun.shadow.mapSize.setScalar(maximumDetail ? 4096 : 2048);
  const extent = Math.max(c.width, c.depth) * 0.7;
  Object.assign(sun.shadow.camera, {
    left: -extent,
    right: extent,
    top: extent,
    bottom: -extent,
    near: 1,
    far: Math.max(160, Math.max(c.width, c.depth) * 5 + world.wallHeight * 2),
  });
  sun.shadow.normalBias = 0.035;
  sun.shadow.bias = -0.0002;
  scene.add(sun);
  const fill = new T.DirectionalLight("#b4cce4", 0.32);
  fill.position.set(25, 18, -25);
  scene.add(fill);
  const zoneLights = (["staging", "storage", "packing"] as const).map((area) => {
    const [x, z] = world.layout.centers[area];
    const light = new T.PointLight("#edf3fd", 92, 24, 2);
    light.position.set(x, Math.min(world.wallHeight - 0.8, 6.2), z);
    scene.add(light);
    return light;
  });
  const aisleLights = Array.from({ length: efficient ? 0 : 3 }, (_, i) => {
    const light = new T.PointLight(i === 0 ? "#ffe8c9" : "#d8e8ff", i === 0 ? 69 : 97, 17, 2);
    light.visible = false;
    scene.add(light);
    return light;
  });
  const highBay = studio && !compact
    ? new T.SpotLight("#f3f4ff", 270, 21, Math.PI * .35, .58, 2)
    : null;
  if (highBay) {
    highBay.visible = false;
    highBay.castShadow = true;
    highBay.shadow.mapSize.setScalar(maximumDetail ? 2048 : 1024);
    highBay.shadow.radius = 3.2;
    highBay.shadow.normalBias = .018;
    highBay.shadow.bias = -.00032;
    highBay.shadow.intensity = .82;
    scene.add(highBay, highBay.target);
  }
  const fixturePositions = highBay
    ? world.root.getObjectsByProperty("name", "HighBayLight").map((fixture) => {
        const position = fixture.getWorldPosition(new T.Vector3());
        position.y -= .09;
        return position;
      })
    : [];
  const aisleSigns = world.root.getObjectsByProperty("type", "Sprite").filter((sign) => sign.userData.warehouseSign);
  const signPosition = new T.Vector3();
  const size = Math.max(c.width, c.depth, world.wallHeight);
  const yardPadding = Math.max(c.yardDepth ?? 12, 14) + 10;
  const siteSize = size + 2 * yardPadding;
  const farClip = Math.max(480, siteSize * 4.1);
  const perspective = new T.PerspectiveCamera(42, Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight), .075, farClip);
  const planCamera = new T.OrthographicCamera(-1, 1, 1, -1, .3, farClip);
  let camera: T.PerspectiveCamera | T.OrthographicCamera = perspective;
  let aspect = perspective.aspect, framedHeight = 12;
  let framedAspect = aspect;
  camera.position.set(size * 0.77, size * 0.68, size * 0.78);
  const controls = new OrbitControls<T.PerspectiveCamera | T.OrthographicCamera>(camera, renderer.domElement);
  controls.target.set(0, 1, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.minDistance = 2;
  controls.maxDistance = siteSize * 3.65;
  controls.minZoom = .25;
  controls.maxZoom = Math.max(24, siteSize / 2);
  controls.enabled = !compact;
  controls.addEventListener("change", wake);
  const composer = compact || efficient ? null : new EffectComposer(renderer);
  let ao: SSAOPass | null = null;
  let output: OutputPass | null = null;
  const renderPass = new RenderPass(scene, perspective);
  if (composer) {
    composer.addPass(renderPass);
    ao = new SSAOPass(scene, perspective, 1, 1);
    ao.kernelRadius = studio ? 1.8 : 1.2;
    ao.minDistance = 0.002;
    ao.maxDistance = 0.08;
    composer.addPass(ao);
    output = new OutputPass();
    composer.addPass(output);
  }
  const locations = new Map(world.layout.locations.map((l) => [l.id, l]));
  const modules = new Map(c.design?.floors.flatMap((f) => f.modules.map((m) => [m.id, m] as const)));
  const yardDock = options.records
    .filter((record) => record.kind === "Truck" && ["At dock", "On hold"].includes(record.status))
    .map((record) => locations.get(record.locationId))
    .find((location) => location?.zone === "inbound" || location?.zone === "outbound") ??
    world.layout.locations.find((location) => location.zone === "inbound" || location.zone === "outbound");
  const racks = new Map(world.layout.racks.map((r) => [`${r.floorId || ""}:${r.aisle}:${r.side}`, r]));
  const yard = world.root.getObjectByName("Warehouse grounds");
  const scenery = new Set<T.Object3D>();
  yard?.traverse((object) => { scenery.add(object); });
  const pickMeshes: T.Mesh[] = [];
  world.root.traverse((object) => {
    if (object instanceof T.Mesh && object !== world.highlight && !scenery.has(object)) pickMeshes.push(object);
  });
  const pickMatrix = new T.Matrix4(), localPickRay = new T.Ray();
  const hits: T.Intersection[] = [];
  const ray = new T.Raycaster(),
    pointer = new T.Vector2(),
    keys = new Set<string>();
  let hasDrawn = false, insideAisle = false, exporting = false;
  let outdoorSky: T.Texture | null | undefined;
  let outdoorEnvironment: T.WebGLRenderTarget | undefined;
  let requestedSky = false, disposed = false;
  let mode: ViewMode = "orbit",
    focusId: string | undefined,
    walkElevation = 0,
    navigationConfig = c,
    shellView: ShellView = "cutaway",
    activeFloorId: string | undefined,
    yaw = 0,
    pitch = 0,
    walkPath: Point2[] = [],
    arrivalLook: Point2 | null = null,
    lastHover = "";
  const walkMotion = createWalkMotion();
  const canWalk = (point: Point2) => isWalkable(point, navigationConfig, world.layout);
  let flight: {
    from: T.Vector3;
    to: T.Vector3;
    lookFrom: T.Vector3;
    lookTo: T.Vector3;
    elapsed: number;
    duration: number;
  } | null = null;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const routeMat = new T.LineBasicMaterial({
    color: "#2f99db",
    transparent: true,
    opacity: 0.7,
  });
  let routeGeo = new T.BufferGeometry(),
    routeLine = new T.Line(routeGeo, routeMat);
  routeLine.position.y = 0.05;
  scene.add(routeLine);
  routeLine.visible = false;
  function routeTo(point: Point2, look?: Point2) {
    wake();
    walkMotion.stop();
    walkPath = findWalkPath(
      camera.position,
      point,
      navigationConfig,
      world.layout,
    );
    arrivalLook = look || null;
    routeGeo.dispose();
    routeGeo = new T.BufferGeometry().setFromPoints([
      camera.position,
      ...walkPath.map((p) => new T.Vector3(p.x, walkElevation + 0.05, p.z)),
    ]);
    routeLine.geometry = routeGeo;
    routeLine.visible = walkPath.length > 0;
  }
  function setKey(key: string, pressed: boolean) {
    if (mode !== "walk") return;
    wake();
    if (pressed) {
      if (key === "Space" && !keys.has(key)) walkMotion.jump();
      keys.add(key);
      if (key !== "Shift") {
        walkPath = [];
        arrivalLook = null;
        routeLine.visible = false;
      }
    } else keys.delete(key);
  }
  function updateShell() {
    const inside = mode === "walk" || insideAisle;
    const outdoors = !inside && (shellView === "building" || shellView === "yard");
    if (outdoors && !requestedSky && !compact) {
      requestedSky = true;
      void loadDaylight().then((sky) => {
        if (disposed || !sky) return;
        outdoorSky = sky;
        if (!efficient) {
          const generator = new T.PMREMGenerator(renderer);
          outdoorEnvironment = generator.fromEquirectangular(sky);
          generator.dispose();
        }
        updateShell();
        wake();
      });
    }
    world.ceiling.visible = shellView !== "open" && shellView !== "roofless" && (inside || outdoors);
    world.setShell(shellView === "open" ? "hidden" : inside || shellView !== "cutaway" ? "solid" : "cutaway");
    if (yard) yard.visible = mode !== "plan" && mode !== "side" && (!activeFloorId || !c.design ||
      c.design.floors[0]?.id === activeFloorId);
    const studioInterior = studio && inside;
    sun.visible = !studioInterior;
    bounce.intensity = studioInterior ? (mode === "walk" ? .36 : .31) : .47;
    fill.intensity = studioInterior ? .13 : .32;
    zoneLights.forEach((light) => { light.intensity = studioInterior ? 43 : 92; });
    scene.background = outdoors ? outdoorSky || outdoorBackground : interiorBackground;
    scene.backgroundIntensity = outdoors && outdoorSky ? .67 : 1;
    scene.backgroundRotation.y = Math.PI * .31;
    scene.environment = outdoors && outdoorEnvironment ? outdoorEnvironment.texture : environment.texture;
    scene.environmentRotation.y = outdoors ? Math.PI * .31 : -Math.PI / 3;
    scene.environmentIntensity = outdoors && outdoorEnvironment ? .19 :
      studioInterior ? .26 : inside ? (hdr ? .42 : .37) : (hdr ? .53 : .45);
    if (scene.fog instanceof T.Fog) {
      scene.fog.color.copy(outdoors ? outdoorBackground : interiorBackground);
      scene.fog.near = outdoors ? siteSize * 1.25 : size * 2;
      scene.fog.far = outdoors ? siteSize * 4 : size * 5;
    }
    renderer.toneMappingExposure = inside ? .88 : .98;
    renderer.shadowMap.needsUpdate = true;
  }

  function focus(id?: string, nextMode: ViewMode = "orbit", floorId?: string) {
    wake();
    const previous = mode;
    mode = nextMode;
    const ortho = mode === "plan" || mode === "side";
    camera = ortho ? planCamera : perspective;
    controls.object = camera;
    controls.enableRotate = !ortho;
    controls.maxPolarAngle = ortho ? Math.PI / 2 : Math.PI * .485;
    controls.touches.ONE = ortho ? T.TOUCH.PAN : T.TOUCH.ROTATE;
    controls.touches.TWO = ortho ? T.TOUCH.DOLLY_PAN : T.TOUCH.DOLLY_ROTATE;
    controls.mouseButtons.LEFT = ortho ? T.MOUSE.PAN : T.MOUSE.ROTATE;
    renderPass.camera = camera;
    if (ao) ao.enabled = !ortho;
    const openSite = mode === "orbit" && !id && (shellView === "building" || shellView === "yard");
    if (openSite) id = shellView === "yard" ? "yard-view" : "site-view";
    focusId = id;
    if (highBay) highBay.visible = false;
    aisleLights.forEach((light) => { light.visible = false; });
    controls.enabled = mode !== "walk" && !compact;
    if (previous !== mode) {
      keys.clear();
      walkMotion.reset();
    }
    insideAisle = !!id?.startsWith("aisle-view") && mode === "orbit";
    routeLine.visible = false;
    const location = id ? locations.get(id) : undefined;
    const zone = zones.find((z) => z.id === id);
    const module = location?.moduleId ? modules.get(location.moduleId) : undefined;
    const floorIndex = c.design
      ? Math.max(
          0,
          c.design.floors.findIndex(
            (f) => f.id === (location?.floorId || floorId),
          ),
        )
      : 0;
    const activeFloor = c.design?.floors[floorIndex];
    const previousElevation = walkElevation;
    walkElevation = c.design ? floorElevation(c.design, floorIndex) : 0;
    const floorBounds = activeFloor?.mezzanine && floorId ? new T.Box3().setFromPoints(activeFloor.outline.flatMap(p => [
      new T.Vector3(p.x, walkElevation, p.z),
      new T.Vector3(p.x, walkElevation + Math.min(3, activeFloor.height), p.z),
    ])) : undefined;
    navigationConfig =
      c.design && activeFloor
        ? { ...c, design: { ...c.design, floors: [activeFloor] } }
        : c;
    activeFloorId = location?.floorId || floorId || (mode === "walk" ? activeFloor?.id : undefined);
    world.setActiveFloor(activeFloorId);
    updateShell();
    const center = zone ? world.layout.centers[zone.id] : [0, 0];
    const point = new T.Vector3(
      location?.x ?? center[0],
      location?.y ??
        (floorId
          ? walkElevation
          : (c.design?.floors.length || 0) > 1
            ? world.wallHeight / 2
            : 0),
      location?.z ?? center[1],
    );
    world.highlight.visible = !!location;
    if (location) {
      world.highlight.rotation.y = (-(module?.rotation || 0) * Math.PI) / 180;
      world.highlight.position.set(location.x, location.y + 0.28, location.z);
      world.highlight.scale.set(
        location.zone === "storage" ? 1.03 : 2,
        location.zone === "storage" ? 0.85 : 1.8,
        location.zone === "storage" ? (2 / (module?.bins || c.bins)) * 0.9 : 2,
      );
    }
    if (mode === "walk") {
      flight = null;
      if (previous !== "walk" || previousElevation !== walkElevation) {
        const entry = nearestWalkable(
          floorBounds ? { x: (floorBounds.min.x + floorBounds.max.x) / 2, z: floorBounds.min.z + 2.5 }
            : { x: world.layout.centers.inbound[0], z: -c.depth / 2 + 3.3 },
          navigationConfig,
          world.layout,
        );
        keys.clear();
        walkMotion.reset();
        camera.position.set(entry.x, walkElevation + walkEyeHeight, entry.z);
        yaw = Math.PI;
        pitch = 0;
        camera.rotation.order = "YXZ";
        if (previous !== "walk") renderer.domElement.focus({ preventScroll: true });
      }
      let destination = { x: point.x, z: point.z };
      if (c.design && location) {
        if (module?.kind === "aisle") {
          const angle = (-module.rotation * Math.PI) / 180;
          const offset = (location.side === "L" ? 1 : -1) * (module.aisleWidth / 2 + 0.6);
          destination = { x: location.x + Math.cos(angle) * offset, z: location.z - Math.sin(angle) * offset };
        } else destination = { x: location.x + 2, z: location.z };
      } else if (location?.zone === "storage") {
        const left = racks.get(`:${location.aisle}:L`);
        if (left) destination = { x: left.x + c.aisleWidth / 2 + 0.6, z: location.z };
      } else if (!c.design && zone?.id === "storage" && world.layout.racks.length) {
        const left = world.layout.racks[0];
        destination = {
          x: left.x + c.aisleWidth / 2 + 0.6,
          z: left.z - left.length / 2 - 1.2,
        };
      } else if (location?.zone === "packing" || zone?.id === "packing") {
        if (c.template === "l-flow") destination.x -= 2.4;
        else destination.z -= 2.4;
      } else if (location?.zone === "inbound" || location?.zone === "outbound")
        destination.z +=
          c.template === "through" && location.zone === "outbound" ? -2.5 : 2.5;
      if (id)
        routeTo(nearestWalkable(destination, navigationConfig, world.layout), {
          x: point.x,
          z: point.z,
        });
      else {
        walkPath = [];
        routeLine.visible = false;
      }
      return;
    }
    walkPath = [];
    pitch = 0;
    let distance = id ? Math.min(20, size * 0.4) : size * 0.85;
    let to =
      mode === "plan"
        ? new T.Vector3(point.x + 0.01, point.y + distance * 1.65, point.z + 0.01)
        : new T.Vector3(
            point.x + distance * 0.75,
            point.y + distance * 0.7,
            point.z + distance * 0.8,
          );
    const requiredAisle = insideAisle ? Number(id?.split(":")[1]) || 0 : 0;
    const floorRacks = insideAisle ? world.layout.racks.filter((rack) =>
      rack.side === "L" && (!floorId || rack.floorId === floorId)) : [];
    const entryRack = floorRacks.find((rack) => rack.aisle === requiredAisle) || floorRacks[0];
    if (ortho || !id || id === "site-view") {
      const fit = !location && !zone;
      const bounds = fit ? floorBounds ?? facilityBounds(c.width, c.depth, world.wallHeight, id === "site-view" ? yardPadding : 0)
        : new T.Box3(point.clone().add(new T.Vector3(-4, -1.5, -4)), point.clone().add(new T.Vector3(4, 2, 4)));
      const framed = frameFacility(bounds, aspect, ortho ? mode : "orbit", perspective.fov);
      point.copy(framed.target);
      to = framed.position;
      if (ortho) {
        framedHeight = framed.height;
        framedAspect = aspect;
        planCamera.zoom = 1;
        fitProjection();
      }
    } else if (id === "automation-line" && modules.size) {
      const fixtures = c.design?.floors.flatMap((floor, index) => (!floorId || floorId === floor.id)
        ? floor.modules.filter(item => item.parcelStage).map(item => ({ item, y: floorElevation(c.design!, index) }))
        : []) ?? [];
      if (fixtures.length) {
        const bounds = new T.Box3();
        for (const { item, y } of fixtures) bounds.expandByPoint(new T.Vector3(item.x, y + 1, item.z));
        bounds.expandByScalar(3.0);
        const framed = frameFacility(bounds, aspect, ortho ? mode : "orbit", perspective.fov);
        point.copy(framed.target);
        to = framed.position;
        if (ortho) {
          framedHeight = framed.height;
          framedAspect = aspect;
          planCamera.zoom = 1;
          fitProjection();
        }
      }
    } else if (id === "yard-view" && yardDock) {
      const dock = yardDock.moduleId ? modules.get(yardDock.moduleId) : undefined;
      const pose = dock ? { x: dock.x, z: dock.z, rotation: -T.MathUtils.degToRad(dock.rotation) }
        : dockPose(yardDock, c);
      const outward = new T.Vector3(-Math.sin(pose.rotation), 0, -Math.cos(pose.rotation));
      const sideways = new T.Vector3(Math.cos(pose.rotation), 0, -Math.sin(pose.rotation));
      const portal = new T.Vector3(pose.x, yardDock.y, pose.z).addScaledVector(outward, dock ? dock.depth / 2 : 0);
      to = portal.clone().addScaledVector(outward, 22.2).addScaledVector(sideways, 13.8);
      to.y += 2.75;
      point.copy(portal).addScaledVector(outward, 7.6).addScaledVector(sideways, 1.0);
      point.y += 2.35;
    } else if (entryRack) {
      const angle = (-(entryRack.rotation || 0) * Math.PI) / 180;
      const aisle = entryRack.moduleId ? modules.get(entryRack.moduleId) : undefined;
      const across = (aisle?.aisleWidth ?? c.aisleWidth) / 2 + 0.6;
      const base = new T.Vector3(entryRack.x + Math.cos(angle) * across,
        entryRack.y || 0, entryRack.z - Math.sin(angle) * across);
      const forward = new T.Vector3(Math.sin(angle), 0, Math.cos(angle));
      const right = new T.Vector3(Math.cos(angle), 0, -Math.sin(angle));
      to = base.clone().addScaledVector(forward, -entryRack.length / 2 - 0.1)
        .addScaledVector(right, 0.55).add(new T.Vector3(0, 1.62, 0));
      point.copy(base).addScaledVector(forward, entryRack.length * 0.38)
        .add(new T.Vector3(0, 1.15, 0));
      const height = Math.min(5.25, (activeFloor?.height ?? world.wallHeight) - .52) - .09;
      const fixtures = Math.max(1, Math.ceil(entryRack.length / 5.4));
      const spacing = entryRack.length / fixtures;
      aisleLights.forEach((light, index) => {
        light.visible = !highBay || (index > 0 && index < fixtures);
        const distance = highBay ? (index + .5) * spacing - entryRack.length / 2
          : (index - 1) * entryRack.length / 3;
        light.position.copy(base).addScaledVector(forward, distance);
        light.position.y += height;
      });
      if (highBay) {
        highBay.visible = true;
        highBay.position.copy(aisleLights[0].position);
        highBay.target.position.set(highBay.position.x, base.y, highBay.position.z);
      }
    } else if (location?.zone === "storage" && mode === "orbit") {
      const angle = (-(module?.rotation || 0) * Math.PI) / 180;
      const across = (location.side === "L" ? 1 : -1) * ((module?.aisleWidth ?? c.aisleWidth) / 2 + 0.6);
      const along = 1.9;
      to = new T.Vector3(
        location.x + Math.cos(angle) * across + Math.sin(angle) * along,
        location.y + 0.95,
        location.z - Math.sin(angle) * across + Math.cos(angle) * along,
      );
    } else if (
      (zone?.id === "inbound" || location?.zone === "inbound") &&
      mode === "orbit"
    )
      to = new T.Vector3(point.x + 10, 12, point.z - 13);
    if (!ortho && id && id !== "site-view") point.y += location?.zone === "storage" ? 0.25 : 0.4;
    if (ortho || previous === "plan" || previous === "side" || reduced || !hasDrawn) {
      camera.position.copy(to);
      controls.target.copy(point);
      controls.update();
      flight = null;
    } else
      flight = {
        from: camera.position.clone(),
        to,
        lookFrom: controls.target.clone(),
        lookTo: point,
        elapsed: 0,
        duration: location?.zone === "storage" ? 1.4 : 1.1,
      };
  }
  function hitAt(e: PointerEvent) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      (-(e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    ray.setFromCamera(pointer, camera);
    hits.length = 0;
    for (const mesh of pickMeshes) {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (materials.every((material) => material.transparent && material.opacity < 0.3)) continue;
      let object: T.Object3D | null = mesh;
      while (object?.visible) object = object.parent;
      if (object) continue;
      if (mesh instanceof T.InstancedMesh && mesh.boundingBox) {
        localPickRay.copy(ray.ray).applyMatrix4(pickMatrix.copy(mesh.matrixWorld).invert());
        if (!localPickRay.intersectsBox(mesh.boundingBox)) continue;
      }
      mesh.raycast(ray, hits);
    }
    const hit = hits.reduce<T.Intersection | undefined>(
      (nearest, current) => !nearest || current.distance < nearest.distance ? current : nearest, undefined,
    );
    if (!hit) return null;
    const locs = world.binMeshes.get(hit.object as T.InstancedMesh);
    let id =
      locs && hit.instanceId !== undefined
        ? locs[hit.instanceId].id
        : hit.instanceId !== undefined
          ? hit.object.userData.instanceIds?.[hit.instanceId]
          : hit.object.userData.locationId;
    let ancestor: T.Object3D | null = hit.object;
    while (!id && ancestor) {
      id =
        ancestor.userData.locationId ||
        (ancestor.userData.moduleId
          ? "module:" + ancestor.userData.moduleId
          : undefined);
      ancestor = ancestor.parent;
    }
    return {
      id: id as string | undefined,
      point: hit.point,
      ground:
        hit.object === world.ground || hit.object.userData.walkSurface === true,
    };
  }
  let lastHoverTime = 0;
  let down: { x: number; y: number; lastX: number; lastY: number } | null =
      null,
    moved = false;
  function pointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    wake();
    renderer.domElement.focus({ preventScroll: true });
    if (mode === "walk") renderer.domElement.setPointerCapture(e.pointerId);
    down = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY };
    moved = false;
  }
  function pointerMove(e: PointerEvent) {
    if (down) {
      wake();
      const dx = e.clientX - down.lastX,
        dy = e.clientY - down.lastY;
      down.lastX = e.clientX;
      down.lastY = e.clientY;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) moved = true;
      if (mode === "walk" && moved) {
        walkPath = [];
        arrivalLook = null;
        routeLine.visible = false;
        yaw -= dx * 0.0035;
        pitch = clampWalkPitch(pitch - dy * 0.0035);
      }
      if (mode !== "walk" && moved) flight = null;
    } else if (!compact) {
      const now = performance.now();
      if (now - lastHoverTime < 70) return;
      lastHoverTime = now;
      const hit = hitAt(e),
        id = hit?.id || "";
      if (id !== lastHover) {
        lastHover = id;
        options.onHover(id);
      }
      renderer.domElement.style.cursor = id
        ? "pointer"
        : mode === "walk"
          ? "crosshair"
          : "grab";
    }
  }
  function pointerUp(e: PointerEvent) {
    if (!down) return;
    down = null;
    if (moved) return;
    const hit = hitAt(e);
    if (hit?.id) options.onSelect(hit.id);
    else if (mode === "walk" && hit?.ground)
      routeTo({ x: hit.point.x, z: hit.point.z });
  }
  function keydown(e: KeyboardEvent) {
    if (mode !== "walk" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey ||
      (e.target instanceof Element && e.target.closest('input,select,textarea,button,a,[contenteditable],[role="dialog"]'))) return;
    const key = walkKey(e);
    if (key) {
      e.preventDefault();
      if (!e.repeat) setKey(key, true);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      options.onExitWalk();
    }
  }
  const keyup = (e: KeyboardEvent) => {
      const key = walkKey(e);
      if (key && keys.has(key)) setKey(key, false);
    },
    blur = () => {
      keys.clear();
      walkMotion.stop();
      down = null;
    };
  renderer.domElement.addEventListener("pointerdown", pointerDown);
  renderer.domElement.addEventListener("pointermove", pointerMove);
  renderer.domElement.addEventListener("pointerup", pointerUp);
  renderer.domElement.addEventListener("lostpointercapture", () => { down = null; });
  renderer.domElement.addEventListener("pointercancel", () => { down = null; });
  renderer.domElement.addEventListener("pointerleave", () => {
    down = null;
    lastHover = "";
    options.onHover("");
  });
  window.addEventListener("keydown", keydown);
  window.addEventListener("keyup", keyup);
  window.addEventListener("blur", blur);
  const lost = (e: Event) => {
    e.preventDefault();
    options.onError();
  };
  renderer.domElement.addEventListener("webglcontextlost", lost);
  function draw() {
    if (camera === perspective && largeLayout) {
      const distance = mode === "walk" ? 0 : camera.position.distanceTo(controls.target);
      const near = Math.max(.075, distance / 220);
      if (Math.abs(near - perspective.near) > .04) {
        perspective.near = near;
        perspective.updateProjectionMatrix();
      }
    }
    if (mode === "walk" && highBay) {
      let closest: T.Vector3 | undefined;
      let distance = 64;
      for (const fixture of fixturePositions) {
        if (fixture.y <= camera.position.y || fixture.y >= camera.position.y + 5) continue;
        const candidate = fixture.distanceToSquared(camera.position);
        if (candidate >= distance) continue;
        closest = fixture;
        distance = candidate;
      }
      if (closest && (!highBay.visible || !highBay.position.equals(closest))) {
        highBay.position.copy(closest);
        highBay.target.position.set(closest.x, walkElevation, closest.z);
        renderer.shadowMap.needsUpdate = true;
      }
      highBay.visible = !!closest;
    }
    if (largeLayout) {
      for (const sign of aisleSigns) {
        sign.visible = camera === perspective &&
          sign.getWorldPosition(signPosition).distanceToSquared(camera.position) < 42 * 42;
      }
    }
    if (composer) composer.render();
    else renderer.render(scene, camera);
    hasDrawn = true;
  }
  function fitProjection() {
    perspective.aspect = aspect;
    perspective.updateProjectionMatrix();
    planCamera.top = framedHeight / 2 * Math.max(1, framedAspect / aspect);
    planCamera.bottom = -planCamera.top;
    planCamera.right = planCamera.top * aspect;
    planCamera.left = -planCamera.right;
    planCamera.updateProjectionMatrix();
  }
  function resize() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    composer?.setSize(w, h);
    ao?.setSize(maximumDetail ? w : Math.ceil(w * 0.5), maximumDetail ? h : Math.ceil(h * 0.5));
    aspect = w / h;
    fitProjection();
    needsDraw = true;
    schedule();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (!visible) blur();
    else schedule();
  });
  visibilityObserver.observe(host);
  const onVisibility = () => {
    if (document.hidden) blur();
    else schedule();
  };
  document.addEventListener("visibilitychange", onVisibility);
  resize();
  const drawnPosition = new T.Vector3(Infinity, Infinity, Infinity), drawnRotation = new T.Quaternion();
  let hasSimulation = false, simulationSettlesAt = 0;
  const animated = world.operators.length > 0 ||
    (options.designPreview && c.design?.floors.some((floor) =>
      floor.modules.some((module) => module.route.length > 1 && module.task !== "idle")));
  let elapsed = 0, lastDraw = 0;
  function animate(now: number) {
    frame = 0;
    if (!visible || document.hidden) {
      last = 0;
      return;
    }
    const dt = last ? Math.min((now - last) / 1000, 0.04) : 1 / 60;
    last = now;
    if (now < activeUntil) elapsed += dt;
    if (mode === "walk") {
      if (walkPath.length) {
        const goal = walkPath[0],
          dx = goal.x - camera.position.x,
          dz = goal.z - camera.position.z,
          distance = Math.hypot(dx, dz),
          amount = Math.min(distance, dt * 3.2);
        const next = {
          x: camera.position.x + (dx / (distance || 1)) * amount,
          z: camera.position.z + (dz / (distance || 1)) * amount,
        };
        if (isWalkable(next, navigationConfig, world.layout)) {
          camera.position.x = next.x;
          camera.position.z = next.z;
        } else {
          walkPath = [];
          routeLine.visible = false;
        }
        const desired = Math.atan2(-dx, -dz),
          delta = Math.atan2(Math.sin(desired - yaw), Math.cos(desired - yaw));
        yaw += delta * (1 - Math.exp(-dt * 5));
        if (distance < 0.08) walkPath.shift();
        if (!walkPath.length) {
          routeLine.visible = false;
          if (arrivalLook) {
            const lookYaw = Math.atan2(
              camera.position.x - arrivalLook.x,
              camera.position.z - arrivalLook.z,
            );
            yaw = lookYaw;
            arrivalLook = null;
          }
        }
      }
      const next = walkMotion.step(camera.position, yaw, pitch, keys, dt, canWalk);
      camera.position.set(next.x, walkElevation + walkEyeHeight + next.height, next.z);
      yaw = next.yaw;
      pitch = next.pitch;
      camera.rotation.order = "YXZ";
      camera.rotation.set(pitch, yaw, 0);
    } else {
        if (flight) {
        flight.elapsed += dt;
        const t = Math.min(1, flight.elapsed / flight.duration),
          smooth = t * t * (3 - 2 * t);
        camera.position.lerpVectors(flight.from, flight.to, smooth);
        camera.position.y +=
          Math.sin(t * Math.PI) *
          Math.min(6, flight.from.distanceTo(flight.to) * 0.12);
        controls.target.lerpVectors(flight.lookFrom, flight.lookTo, smooth);
        if (t === 1) flight = null;
      }
      controls.update();
    }
    const playing = !reduced && ((animated || hasSimulation) && now < activeUntil || now < simulationSettlesAt);
    if (playing) world.animate(elapsed, dt);
    if (playing)
      world.operators.forEach(({ arm, phase }) => {
        arm.rotation.x = Math.sin(elapsed * 1.3 + phase) * 0.04;
      });
    const changed = !camera.position.equals(drawnPosition) || !camera.quaternion.equals(drawnRotation);
    const moving = changed || playing || !!flight || !!walkPath.length;
    if (ao) {
      const enabled = mode !== "plan" && mode !== "side" && (maximumDetail || !moving);
      if (ao.enabled !== enabled) {
        ao.enabled = enabled;
        needsDraw = true;
      }
    }
    if (needsDraw || changed || playing || walkPath.length || flight) {
      if ((efficient || hasSimulation && !maximumDetail) && now - lastDraw < 30) schedule();
      else {
        draw(); needsDraw = false;
        lastDraw = now;
        drawnPosition.copy(camera.position); drawnRotation.copy(camera.quaternion);
      }
    }
    if (playing || walkPath.length || flight || (mode === "walk" && (keys.size || walkMotion.active))) schedule();
    if (!frame) last = 0;
  }
  focus(undefined, "orbit");
  return {
    focus,
    fitView: () => focus(focusId, mode, activeFloorId),
    setAutomation: (state?: AutomationState) => {
      hasSimulation = !!state && !state.paused && (state.totes.some(tote => tote.status !== "Delivered") ||
        state.missions.some(mission => mission.status === "Queued" || mission.status === "Running"));
      simulationSettlesAt = state ? performance.now() + 750 : 0;
      wake();
      world.setAutomation(state);
    },
    setKey,
    setExterior: (value: ShellView) => {
      if (shellView === value) return;
      wake();
      shellView = value;
      if (value === "yard") {
        focus("yard-view", "orbit", activeFloorId);
      } else if (!focusId || focusId === "site-view" || focusId === "yard-view") {
        focus(undefined, mode, activeFloorId);
      } else updateShell();
    },
    exportModel: async (view?: "viewport") => {
      const shot = view === "viewport" ? camera.clone() : null;
      if (shot) {
        shot.name = "Warehouse viewport camera";
        shot.userData = {
          aspect,
          interior: insideAisle || mode === "walk",
          exterior: (shellView === "building" || shellView === "yard") && !insideAisle && mode !== "walk",
          orthoHeight: camera === planCamera ? planCamera.top * 2 / planCamera.zoom : undefined,
        };
      }
      const { GLTFExporter } =
        await import("three/addons/exporters/GLTFExporter.js");
      if (exporting) throw new Error("A warehouse model is already being prepared.");
      exporting = true;
      const proxies: T.Object3D[] = [];
      world.root.traverse((o) => {
        if (o instanceof T.Mesh && !Array.isArray(o.material) && !o.material.colorWrite) {
          if (o.visible) proxies.push(o);
          o.visible = false;
        }
      });
      const previous = world.highlight.visible;
      world.highlight.visible = false;
      const roof = world.ceiling.visible,
        shell = world.interiorShell.visible;
      if (!shot) {
        world.setActiveFloor();
        if (yard) yard.visible = true;
        world.ceiling.visible = true;
        world.setShell("solid");
      }
      try {
        const result = await new GLTFExporter().parseAsync(shot ? [world.root, shot] : world.root, {
          binary: true,
          onlyVisible: true,
        });
        return new Blob([result as ArrayBuffer], { type: "model/gltf-binary" });
      } finally {
        exporting = false;
        proxies.forEach((o) => { o.visible = true; });
        world.highlight.visible = previous;
        if (!shot) {
          world.setActiveFloor(activeFloorId);
          world.ceiling.visible = roof;
          world.interiorShell.visible = shell;
          updateShell();
        }
        wake();
      }
    },
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      visibilityObserver.disconnect();
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      window.removeEventListener("blur", blur);
      controls.dispose();
      ao?.dispose();
      output?.dispose();
      sun.shadow.dispose();
      highBay?.shadow.dispose();
      composer?.dispose();
      routeGeo.dispose();
      routeMat.dispose();
      environment.dispose();
      outdoorEnvironment?.dispose();
      world.dispose();
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
