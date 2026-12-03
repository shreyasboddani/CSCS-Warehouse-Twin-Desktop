import { z } from "zod";
import { designWalkable, floorElevation, isParcelLiftPair, mobileRobots, robotClearance } from "./design.js";
import type { DesignModule, DesignPoint } from "./design.js";
import { parcelHandoff, parcelPathLength, parcelTurn } from "./parcelRouting.js";
import type { WarehouseConfig } from "./warehouse.js";

export type RobotState = {
  id: string;
  floorId: string;
  x: number;
  z: number;
  heading: number;
  battery: number;
  enabled: boolean;
  charging: boolean;
  status:
    | "Idle"
    | "Running"
    | "Paused"
    | "Traffic hold"
    | "Low battery"
    | "Charging"
    | "Blocked";
  reason: string;
};
export type RouteMission = {
  id: string;
  robotId: string;
  priority: number;
  status: "Queued" | "Running" | "Completed" | "Cancelled";
  path: DesignPoint[];
  segment: number;
  progress: number;
  createdAt: number;
  completedAt?: number;
  load?: {
    sourceId: string;
    targetId: string;
    pickupWaypoint: number;
    dropWaypoint: number;
    pickedAt?: number;
    droppedAt?: number;
  };
};
export type AutomationState = {
  mode: "simulation";
  designKey: string;
  elapsed: number;
  paused: boolean;
  robots: RobotState[];
  missions: RouteMission[];
  equipment: { id: string; enabled: boolean; capacity: number }[];
  totes: {
    id: string;
    label: string;
    equipmentId: string;
    progress: number;
    status: "Moving" | "Waiting" | "Delivered";
    reason: string;
    visited: string[];
    parcel?: { barcode: string; length: number; read: "Pending" | "Read" | "No read"; aligned?: boolean;
      capturedAt?: number; route?: "Standard" | "Exception" | "Irregular"; relabeled?: boolean };
    dwell?: number;
    transfer?: { fromId: string; progress: number; length: number; terminal: boolean; vertical?: boolean };
  }[];
};
export const conveyorKinds = ["belt", "roller", "sorter"];
export function runsParcelFlow(module: DesignModule) {
  return conveyorKinds.includes(module.kind) || !!module.parcelStage &&
    ["induct", "bag", "carousel", "pack", "palletize", "lift"].includes(module.parcelStage);
}
export function parcelLength(module: DesignModule) {
  return conveyorKinds.includes(module.kind) ? module.depth : 1;
}
export const automationCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reset") }),
  z.object({ type: z.literal("demo-run") }),
  z.object({ type: z.literal("relabel"), toteId: z.string().max(64), barcode: z.string().trim().min(1).max(60) }),
  z.object({
    type: z.literal("step"),
    seconds: z.number().int().min(1).max(30),
  }),
  z.object({ type: z.literal("pause"), paused: z.boolean() }),
  z.object({
    type: z.literal("enqueue"),
    robotId: z.string().max(64),
    priority: z.number().int().min(1).max(5),
  }),
  z.object({
    type: z.literal("enable"),
    robotId: z.string().max(64),
    enabled: z.boolean(),
  }),
  z.object({ type: z.literal("charge"), robotId: z.string().max(64) }),
  z.object({ type: z.literal("cancel"), missionId: z.string().max(64) }),
  z.object({
    type: z.literal("equipment"),
    equipmentId: z.string().max(64),
    enabled: z.boolean(),
  }),
  z.object({
    type: z.literal("tote"),
    equipmentId: z.string().max(64),
    label: z.string().trim().min(1).max(80),
    barcode: z.string().trim().min(1).max(60).optional(),
    length: z.number().min(.05).max(2).optional(),
  }),
]);
export type AutomationCommand = z.infer<typeof automationCommandSchema>;
export function automationDesignKey(config: WarehouseConfig) {
  // Layout revisions invalidate simulation positions and missions rather than teleporting them.
  return JSON.stringify(config.design || null);
}
function robotModules(config: WarehouseConfig) {
  return (
    config.design?.floors.flatMap((f) =>
      f.modules
        .filter((m) =>
          mobileRobots.includes(m.kind as (typeof mobileRobots)[number]),
        )
        .map((m) => ({ module: m, floor: f })),
    ) || []
  );
}
export function createAutomation(config: WarehouseConfig): AutomationState {
  const modules = robotModules(config);
  const equipment =
    config.design?.floors.flatMap((f) =>
      f.modules
        .filter(runsParcelFlow)
        .map((m) => ({ id: m.id, enabled: true, capacity: 4 })),
    ) || [];
  if (!config.design || (!modules.length && !equipment.length))
    throw new Error("Add mobile robots or conveyors in the 2D studio first.");
  if (modules.length > 50)
    throw new Error("Route simulation supports at most 50 mobile robots.");
  return {
    mode: "simulation",
    designKey: automationDesignKey(config),
    elapsed: 0,
    paused: true,
    missions: [],
    equipment,
    totes: [],
    robots: modules.map(({ module: m, floor }) => ({
      id: m.id,
      floorId: floor.id,
      x: m.x,
      z: m.z,
      heading: (-m.rotation * Math.PI) / 180,
      battery: 100,
      enabled: true,
      charging: false,
      status: "Idle",
      reason: "",
    })),
  };
}
function pathFor(m: DesignModule) {
  if (m.route.length < 2)
    throw new Error(
      "Draw at least two route waypoints before queueing a mission.",
    );
  const path = m.route.map((p) => ({ ...p }));
  if (!path.some((p) => Math.hypot(p.x - path[0].x, p.z - path[0].z) > 0.01)) throw new Error("The route must include a destination away from its start.");
  // Every queued job is one circuit; open routes return along the same path.
  if (Math.hypot(path[0].x - path.at(-1)!.x, path[0].z - path.at(-1)!.z) > 0.01)
    path.push(
      ...m.route
        .slice(0, -1)
        .reverse()
        .map((p) => ({ ...p })),
    );
  return path;
}
const distance = (a: DesignPoint, b: DesignPoint) =>
  Math.hypot(a.x - b.x, a.z - b.z);
export function applyAutomation(
  config: WarehouseConfig,
  previous: AutomationState | undefined,
  input: AutomationCommand,
  newId: () => string,
): AutomationState {
  const command = automationCommandSchema.parse(input);
  if (command.type === "reset") return createAutomation(config);
  if (command.type === "demo-run") return createParcelDemoRun(config, newId);
  const state = previous ? structuredClone(previous) : createAutomation(config);
  if (state.designKey !== automationDesignKey(config))
    throw new Error(
      "The design changed. Reset the simulation before continuing.",
    );
  const modules = robotModules(config),
    byId = new Map(modules.map((m) => [m.module.id, m]));
  const design = config.design!;
  const allModules = new Map(
    design.floors.flatMap((f, index) =>
      f.modules.map((m) => [m.id, { module: m, floor: f, index, elevation: floorElevation(design, index) }] as const),
    ),
  );
  if (command.type === "pause") {
    state.paused = command.paused;
    return state;
  }
  if (command.type === "relabel") {
    const tote = state.totes.find((item) => item.id === command.toteId);
    const at = tote && allModules.get(tote.equipmentId);
    if (!tote?.parcel || tote.status !== "Delivered" || at?.module.parcelStage !== "exception")
      throw new Error("Select a parcel held at an exception station.");
    const inlet = at.floor.modules.find((item) => item.parcelStage === "induct" && !item.sourceId);
    const receiving = state.equipment.find((item) => item.id === inlet?.id);
    if (!inlet || !receiving?.enabled) throw new Error("The induction station must be available.");
    if (state.totes.filter((item) => item.equipmentId === inlet.id && item.status !== "Delivered").length >= receiving.capacity)
      throw new Error("Induction buffer full. Advance the simulation and try again.");
    tote.parcel = { barcode: command.barcode, length: tote.parcel.length, read: "Pending", relabeled: true };
    tote.status = "Moving";
    tote.equipmentId = inlet.id;
    tote.progress = 0;
    tote.dwell = undefined;
    tote.visited = [inlet.id];
    tote.reason = "Label replaced. Returned to induction.";
    return state;
  }
  if (command.type === "equipment" || command.type === "tote") {
    const equipment = state.equipment.find((e) => e.id === command.equipmentId);
    if (!equipment) throw new Error("Choose a conveyor in this design.");
    if (command.type === "equipment") equipment.enabled = command.enabled;
    else {
      if (state.totes.filter((t) => t.status !== "Delivered").length >= 100)
        throw new Error("The simulation is limited to 100 active totes.");
      if (
        state.totes.filter(
          (t) => t.equipmentId === equipment.id && t.status !== "Delivered",
        ).length >= equipment.capacity
      )
        throw new Error("The conveyor buffer is full.");
      state.totes = state.totes
        .filter((t) => t.status !== "Delivered")
        .concat(
          state.totes.filter((t) => t.status === "Delivered").slice(-100),
        );
      state.totes.push({
        id: newId(),
        label: command.label,
        equipmentId: equipment.id,
        progress: 0,
        status: "Moving",
        reason: "",
        visited: [equipment.id],
        ...(command.barcode !== undefined || command.length !== undefined ? {
          parcel: { barcode: command.barcode || "", length: command.length ?? .28, read: "Pending" as const },
        } : {}),
      });
    }
    return state;
  }
  if (command.type === "cancel") {
    const mission = state.missions.find((m) => m.id === command.missionId);
    if (!mission || ["Completed", "Cancelled"].includes(mission.status))
      throw new Error("Choose an active mission.");
    mission.status = "Cancelled";
    const robot = state.robots.find((r) => r.id === mission.robotId)!;
    robot.status = "Idle";
    robot.reason =
      "Cancelled at current position. Reset before starting another circuit if away from the route start.";
    return state;
  }
  if (command.type !== "step") {
    const robot = state.robots.find((r) => r.id === command.robotId),
      spec = byId.get(command.robotId);
    if (!robot || !spec) throw new Error("Robot not found in this design.");
    if (command.type === "enable") {
      robot.enabled = command.enabled;
      robot.status = command.enabled ? "Idle" : "Paused";
      robot.reason = "";
    } else if (command.type === "charge") {
      if (
        state.missions.some(
          (m) => m.robotId === robot.id && m.status === "Running",
        )
      )
        throw new Error(
          "Cancel or finish the current circuit before charging.",
        );
      const charger = spec.floor.modules.find(
        (m) =>
          m.kind === "charger" &&
          distance(m, robot) <=
            robotClearance(spec.module) +
              Math.hypot(m.width, m.depth) / 2 +
              0.75,
      );
      if (!charger)
        throw new Error(
          "Charging requires the robot to be beside a charger on the same floor. Position its route start beside a charger in the editor.",
        );
      if (
        state.robots.some(
          (r) =>
            r.id !== robot.id &&
            r.charging &&
            r.floorId === robot.floorId &&
            distance(r, charger) <=
              robotClearance(byId.get(r.id)!.module) +
                Math.hypot(charger.width, charger.depth) / 2 +
                0.75,
        )
      )
        throw new Error("This charging area is already occupied.");
      robot.charging = true;
      robot.status = "Charging";
      robot.reason =
        "Simulation charge rate: 0.5 percentage points/second, stop at 95%.";
    } else {
      if (
        state.missions.filter(
          (m) => m.status === "Queued" || m.status === "Running",
        ).length >= 100
      )
        throw new Error("The active queue is limited to 100 missions.");
      // Another circuit may queue while the current one returns to its start.
      if (
        !state.missions.some(
          (m) => m.robotId === robot.id && m.status === "Running",
        ) &&
        distance(robot, spec.module) > 0.05
      )
        throw new Error(
          "Robot is away from its route start. Reset the simulation before queueing a new circuit.",
        );
      const path = pathFor(spec.module),
        radius = robotClearance(spec.module);
      const pickup = spec.floor.modules.find(m => m.id === spec.module.sourceId);
      const drop = spec.floor.modules.find(m => m.id === spec.module.targetId);
      const pickupWaypoint = pickup && nearestHandoff(pickup, spec.module.route, radius);
      const dropWaypoint = drop && nearestHandoff(drop, spec.module.route, radius);
      for (let i = 1; i < path.length; i++) {
        const count = Math.max(
          1,
          Math.ceil(distance(path[i - 1], path[i]) / 0.1),
        );
        for (let j = 0; j <= count; j++)
          if (
            !designWalkable(
              {
                x: path[i - 1].x + ((path[i].x - path[i - 1].x) * j) / count,
                z: path[i - 1].z + ((path[i].z - path[i - 1].z) * j) / count,
              },
              spec.floor,
              robot.id,
              radius,
            )
          )
            throw new Error(
              "This route does not have clearance for the robot's full footprint.",
            );
      }
      state.missions = state.missions
        .filter((m) => !["Completed", "Cancelled"].includes(m.status))
        .concat(
          state.missions
            .filter((m) => ["Completed", "Cancelled"].includes(m.status))
            .slice(-100),
        );
      state.missions.push({
        id: newId(),
        robotId: robot.id,
        priority: command.priority,
        status: "Queued",
        path,
        segment: 0,
        progress: 0,
        createdAt: state.elapsed,
        ...(pickup && drop && pickupWaypoint !== undefined && dropWaypoint !== undefined && pickupWaypoint < dropWaypoint
          ? { load: { sourceId: pickup.id, targetId: drop.id, pickupWaypoint, dropWaypoint } } : {}),
      });
    }
    return state;
  }
  if (state.paused)
    throw new Error("Resume the simulation before advancing time.");
  const connectedFloors = new Set(design.floors.filter(f => f.modules.some(module =>
    module.parcelStage === "turn" || module.parcelStage === "lift")));
  const turnLengths = new Map<string, number>();
  for (const { module } of allModules.values()) {
    const source = module.sourceId && allModules.get(module.sourceId);
    if (module.parcelStage === "turn" && source)
      turnLengths.set(module.id, parcelPathLength(parcelTurn(module, source.module)));
  }
  const equipmentById = new Map(state.equipment.map((equipment) => [equipment.id, equipment]));
  // Fixed 100 ms steps give deterministic, bounded movement and conservative traffic arbitration.
  for (let tick = 0; tick < command.seconds * 10; tick++) {
    state.elapsed = Math.round((state.elapsed + 0.1) * 10) / 10;
    const ordered = [...state.robots].sort((a, b) => {
      const priority = (id: string) =>
        Math.max(
          0,
          ...state.missions
            .filter(
              (m) =>
                m.robotId === id &&
                (m.status === "Queued" || m.status === "Running"),
            )
            .map((m) => m.priority),
        );
      return priority(b.id) - priority(a.id) || a.id.localeCompare(b.id);
    });
    for (const robot of ordered) {
      const spec = byId.get(robot.id)!;
      robot.reason = "";
      if (!robot.enabled) {
        robot.status = "Paused";
        continue;
      }
      if (robot.charging) {
        robot.battery = Math.min(100, robot.battery + 0.05);
        if (robot.battery >= 95) robot.charging = false;
        robot.status = robot.charging ? "Charging" : "Idle";
        continue;
      }
      let mission = state.missions.find(
        (m) => m.robotId === robot.id && m.status === "Running",
      );
      if (!mission) {
        mission = state.missions
          .filter((m) => m.robotId === robot.id && m.status === "Queued")
          .sort(
            (a, b) => b.priority - a.priority || a.createdAt - b.createdAt,
          )[0];
        if (!mission) {
          robot.status = "Idle";
          continue;
        }
        if (distance(robot, mission.path[0]) > 0.05) {
          robot.status = "Blocked";
          robot.reason =
            "Circuit start differs from current position. Reset required; no teleportation.";
          continue;
        }
      }
      if (robot.battery <= 15) {
        robot.status = "Low battery";
        robot.reason =
          "15% reserve reached. Cancel and recharge beside a charger, or reset this simulation.";
        continue;
      }
      mission.status = "Running";
      if (mission.load && mission.segment === mission.load.pickupWaypoint)
        mission.load.pickedAt ??= state.elapsed;
      const a = mission.path[mission.segment],
        b = mission.path[mission.segment + 1],
        length = distance(a, b);
      if (length < 0.0001) {
        mission.segment++;
        mission.progress = 0;
      } else {
        const travel = Math.min(
            spec.module.speed * 0.1,
            length - mission.progress,
          ),
          t = (mission.progress + travel) / length;
        const candidate = {
            x: a.x + (b.x - a.x) * t,
            z: a.z + (b.z - a.z) * t,
          },
          radius = robotClearance(spec.module);
        if (!designWalkable(candidate, spec.floor, robot.id, radius)) {
          robot.status = "Blocked";
          robot.reason = "Route clearance failed.";
          continue;
        }
        const conflict = state.robots.find(
          (r) =>
            r.id !== robot.id &&
            r.floorId === robot.floorId &&
            distance(candidate, r) <
              radius + robotClearance(byId.get(r.id)!.module),
        );
        if (conflict) {
          robot.status = "Traffic hold";
          robot.reason = `Waiting for ${byId.get(conflict.id)!.module.label}. Deadlocks require route edits or reset.`;
          continue;
        }
        robot.x = candidate.x;
        robot.z = candidate.z;
        robot.heading = Math.atan2(b.x - a.x, b.z - a.z);
        robot.battery = Math.max(0, robot.battery - travel * 0.02);
        mission.progress += travel;
        robot.status = "Running";
        if (mission.progress >= length - 0.000001) {
          mission.segment++;
          mission.progress = 0;
        }
      }
      if (mission.load && mission.load.pickedAt !== undefined && mission.segment === mission.load.dropWaypoint)
        mission.load.droppedAt ??= state.elapsed;
      if (mission.segment >= mission.path.length - 1) {
        mission.status = "Completed";
        mission.completedAt = state.elapsed;
        robot.status = "Idle";
      }
    }
    const activeTotes = state.totes.filter((tote) => tote.status !== "Delivered");
    const byEquipment = new Map<string, typeof activeTotes>();
    for (const tote of activeTotes) {
      const line = byEquipment.get(tote.equipmentId) ?? [];
      line.push(tote);
      byEquipment.set(tote.equipmentId, line);
    }
    for (const tote of activeTotes) {
      const current = allModules.get(tote.equipmentId)!,
        equipment = equipmentById.get(tote.equipmentId)!;
      tote.reason = "";
      if (tote.transfer) {
        const transfer = tote.transfer;
        if (equipment && !equipment.enabled) {
          tote.status = "Waiting";
          tote.reason = "Downstream conveyor paused.";
          continue;
        }
        const speed = allModules.get(transfer.fromId)?.module.speed ?? 1;
        transfer.progress = Math.min(transfer.length, transfer.progress + speed * .1);
        tote.status = "Moving";
        if (transfer.progress >= transfer.length) {
          delete tote.transfer;
          if (transfer.terminal) {
            tote.status = "Delivered";
            tote.reason = deliveryMessage(tote);
          }
        }
        continue;
      }
      if (!equipment.enabled) {
        tote.status = "Waiting";
        tote.reason = "Conveyor paused.";
        continue;
      }
      const station = current.module.parcelStage;
      const isRoutedParcel = connectedFloors.has(current.floor);
      const route = station === "divert" && tote.parcel
        ? tote.parcel.length > .72 ? "Irregular" : tote.parcel.read === "No read" ? "Exception" : "Standard"
        : undefined;
      const nextLift = current.module.targetId && allModules.get(current.module.targetId);
      const sendingLift = nextLift && nextLift.floor !== current.floor && isParcelLiftPair(current.module, nextLift.module);
      const length = sendingLift ? current.module.depth / 2 : current.module.parcelStage === "lift" ? current.module.depth :
        turnLengths.get(current.module.id) ?? (isRoutedParcel &&
        (route === "Exception" && current.module.exceptionTargetId || route === "Irregular" && current.module.irregularTargetId)
          ? parcelLength(current.module) / 2 : parcelLength(current.module));
      const advanced = tote.progress + current.module.speed * 0.1;
      const line = byEquipment.get(tote.equipmentId)!;
      const lead = tote.parcel && line.find((other) => other !== tote && other.equipmentId === tote.equipmentId &&
        (other.progress > tote.progress || (other.progress === tote.progress && line.indexOf(other) < line.indexOf(tote))));
      const spacing = station === "gap" || station === "singulate" ? .23 : .12;
      const limit = lead ? Math.max(tote.progress, lead.progress -
        ((lead.parcel?.length ?? .28) + (tote.parcel?.length ?? .28)) / 2 - spacing) : length;
      tote.progress = Math.min(
        length,
        advanced,
        limit,
      );
      tote.status = tote.progress + 1e-7 < Math.min(length, advanced) ? "Waiting" : "Moving";
      if (tote.status === "Waiting") tote.reason = "Waiting for clear photo eye.";
      if (station === "photo-eye" && tote.parcel && tote.progress >= length / 2)
        tote.parcel.capturedAt ??= state.elapsed;
      if (station === "scan" && tote.parcel && tote.progress >= length / 2 && tote.parcel.read === "Pending") {
        tote.parcel.read = tote.parcel.barcode ? "Read" : "No read";
        tote.parcel.capturedAt = state.elapsed;
      }
      if (tote.progress < length) continue;
      if (station === "align" && tote.parcel) tote.parcel.aligned = true;
      const cycle = station === "palletize" ? 2.4 : station === "pack" ? 2 :
        station === "induct" || station === "carousel" ? 1.6 : station === "bag" ? 1.2 : 0;
      if (cycle && (tote.dwell ?? 0) < cycle) {
        tote.dwell = (tote.dwell ?? 0) + .1;
        tote.status = "Waiting";
        tote.reason = station === "palletize" ? "Gripping and placing on pallet." :
          station === "induct" ? "Capturing and placing parcel." : station === "carousel" ? "Indexing a tray." :
            station === "pack" ? "Verifying order and sealing carton." : "Grouping parcel into bag.";
        continue;
      }
      let nextId = current.module.targetId;
      if (route && tote.parcel) {
        if (route === "Irregular") nextId = current.module.irregularTargetId || nextId;
        if (route === "Exception") nextId = current.module.exceptionTargetId || nextId;
        tote.parcel.route = route;
      }
      const destination = allModules.get(nextId || "");
      const vertical = !!destination && Math.abs(destination.index - current.index) === 1 &&
        isParcelLiftPair(current.module, destination.module) && destination.module.sourceId === current.module.id;
      if (
        !destination ||
        (destination.floor.id !== current.floor.id && !vertical) ||
        destination.module.kind === "area" ||
        mobileRobots.includes(
          destination.module.kind as (typeof mobileRobots)[number],
        )
      ) {
        tote.status = "Waiting";
        tote.reason =
          "Configure a destination fixture on this floor in the editor.";
        continue;
      }
      if (
        destination.module.sourceId &&
        destination.module.sourceId !== current.module.id
      ) {
        tote.status = "Waiting";
        tote.reason =
          "Destination source handshake does not match this conveyor.";
        continue;
      }
      const next = equipmentById.get(destination.module.id);
      const handoffLength = vertical ? Math.abs(current.elevation - destination.elevation) :
        isRoutedParcel ? parcelPathLength(parcelHandoff(current.module, destination.module).path) : 0;
      const transfer = handoffLength > .04
        ? { fromId: current.module.id, progress: 0, length: handoffLength, terminal: !next, ...(vertical ? { vertical } : {}) } : undefined;
      if (next) {
        const capacity = destination.module.parcelStage === "lift" ? 1 : next.capacity;
        if (
          !next.enabled ||
          (byEquipment.get(next.id) || []).filter((t) => t.equipmentId === next.id && t.status !== "Delivered").length >= capacity
        ) {
          tote.status = "Waiting";
          tote.reason = next.enabled
            ? "Downstream buffer full."
            : "Downstream conveyor paused.";
          continue;
        }
        if (tote.visited.includes(next.id)) {
          tote.status = "Waiting";
          tote.reason =
            "Workflow cycle detected. Edit links or reset the simulation.";
          continue;
        }
        tote.equipmentId = next.id;
        tote.progress = vertical ? destination.module.depth / 2 : 0;
        tote.dwell = undefined;
        tote.transfer = transfer;
        tote.visited.push(next.id);
        const receiving = byEquipment.get(next.id) ?? [];
        receiving.push(tote);
        byEquipment.set(next.id, receiving);
      } else {
        tote.equipmentId = destination.module.id;
        tote.transfer = transfer;
        if (!transfer) {
          tote.status = "Delivered";
          tote.reason = deliveryMessage(tote);
        }
      }
    }
  }
  return state;
}

function deliveryMessage(tote: AutomationState["totes"][number]) {
  return tote.parcel?.route === "Exception" ? "Held at exception station for label review."
    : tote.parcel?.route === "Irregular" ? "Delivered to oversized-parcel handling."
    : "Virtual tote delivered.";
}

function nearestHandoff(fixture: DesignModule, route: DesignPoint[], radius: number) {
  if (!["staging", "pallet-buffer", "packing"].includes(fixture.kind)) return undefined;
  let nearest: number | undefined;
  let range = Math.hypot(fixture.width, fixture.depth) / 2 + radius + 1.75;
  route.forEach((point, index) => {
    const gap = distance(fixture, point);
    if (gap < range) {
      nearest = index;
      range = gap;
    }
  });
  return nearest;
}

export function hasParcelDemo(config: WarehouseConfig) {
  return !!config.design?.floors.some((floor) => floor.modules.some((m) => m.parcelStage === "induct" && !m.sourceId) &&
    floor.modules.some((m) => m.parcelStage === "divert" && m.irregularTargetId && m.exceptionTargetId));
}

export function createParcelDemoRun(config: WarehouseConfig, newId: () => string, start = true) {
  if (!hasParcelDemo(config)) throw new Error("Add a robotic induct and a sorter with both exception routes.");
  const floor = config.design!.floors.find((floor) => floor.modules.some((m) =>
    m.parcelStage === "divert" && m.exceptionTargetId && m.irregularTargetId) &&
    floor.modules.some((m) => m.parcelStage === "induct" && !m.sourceId))!;
  const source = floor.modules.find((m) => m.parcelStage === "induct" && !m.sourceId)!;
  let state = createAutomation(config);
  for (const [label, barcode, length] of [
    ["Parcel ATL-1046", "ATL-1046", .31], ["Parcel with label damage", undefined, .33], ["Long idler carton", "ATL-1057", .83],
  ] as const) state = applyAutomation(config, state, { type: "tote", equipmentId: source.id, label, barcode, length }, newId);
  for (const other of config.design!.floors.filter(level => level.id !== floor.id)) {
    const inlet = other.modules.find(module => module.parcelStage === "induct" && !module.sourceId);
    if (inlet && other.modules.some(module => module.parcelStage === "lift"))
      state = applyAutomation(config, state, { type: "tote", equipmentId: inlet.id, label: "Mezzanine order tote",
        barcode: "MEZZ-7102", length: .44 }, newId);
  }
  for (const { module } of robotModules(config)) {
    if (module.route.length >= 2)
      state = applyAutomation(config, state, { type: "enqueue", robotId: module.id, priority: 3 }, newId);
  }
  return { ...state, paused: !start };
}
