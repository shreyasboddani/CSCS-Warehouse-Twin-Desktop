"""Render a Warehouse Twin GLB with Blender Cycles. Invoked locally by the desktop app."""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def aim(obj, target):
    obj.rotation_euler = (target - obj.location).to_track_quat("-Z", "Y").to_euler()


def light(collection, name, position, target, energy, color, size):
    data = bpy.data.lights.new(name, "AREA")
    data.energy, data.color, data.size = energy, color, size
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.location = position
    aim(obj, target)


def main():
    source, destination, view = sys.argv[sys.argv.index("--") + 1:]
    if Path(source).suffix.lower() != ".glb" or Path(destination).suffix.lower() != ".png":
        raise ValueError("Choose a GLB model and a PNG output path.")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=source)
    scene = bpy.context.scene
    mesh_objects = [obj for obj in scene.objects if obj.type == "MESH"]
    if not mesh_objects:
        raise ValueError("The GLB contains no warehouse meshes.")
    bounds = [obj.matrix_world @ Vector(point) for obj in mesh_objects for point in obj.bound_box]
    low = Vector([min(p[axis] for p in bounds) for axis in range(3)])
    high = Vector([max(p[axis] for p in bounds) for axis in range(3)])
    center = (low + high) / 2
    extent = max(high.x - low.x, high.y - low.y, 1)
    target = Vector((center.x, center.y, max(0, low.z + (high.z - low.z) * .21)))

    if view == "interior":
        for name in ["WarehouseRoof", "WarehouseShell"]:
            group = bpy.data.objects.get(name)
            if group:
                group.hide_render = True
                for child in group.children_recursive:
                    child.hide_render = True

    camera_data = bpy.data.cameras.new("Warehouse overview")
    camera = bpy.data.objects.new("Warehouse overview", camera_data)
    scene.collection.objects.link(camera)
    camera.location = target + Vector((extent * .78, -extent * .87, extent * (.77 if view == "interior" else .61)))
    camera_data.lens, camera_data.clip_end = 47, extent * 10
    aim(camera, target)
    scene.camera = camera

    scene.world = bpy.data.worlds.new("Studio ambient")
    scene.world.use_nodes = True
    world = scene.world.node_tree.nodes.get("Background")
    world.inputs["Color"].default_value = (.34, .46, .64, 1)
    world.inputs["Strength"].default_value = .42
    light(scene.collection, "Warm key", target + Vector((-extent * .38, -extent * .17, extent * .66)),
          target, extent * extent * 58, (1, .86, .72), extent * .46)
    light(scene.collection, "Cool fill", target + Vector((extent * .48, extent * .18, extent * .42)),
          target, extent * extent * 25, (.73, .84, 1), extent * .61)
    light(scene.collection, "Roof bounce", target + Vector((-extent * .2, extent * .56, extent * .5)),
          target, extent * extent * 21, (.95, .98, 1), extent * .40)

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.cycles.adaptive_threshold = .03
    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = destination
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.exposure = -.3
    preferences = bpy.context.preferences.addons["cycles"].preferences
    backends = ("METAL",) if sys.platform == "darwin" else ("OPTIX", "CUDA", "HIP", "ONEAPI")
    for backend in backends:
        try:
            preferences.compute_device_type = backend
            preferences.refresh_devices()
            active = [device for device in preferences.devices if device.type == backend]
            if active:
                for device in preferences.devices:
                    device.use = device.type == backend
                scene.cycles.device = "GPU"
                break
        except (TypeError, RuntimeError) as error:
            print(f"Cycles {backend} unavailable: {error}", file=sys.stderr)
    try:
        bpy.ops.render.render(write_still=True)
    except RuntimeError:
        if scene.cycles.device != "GPU":
            raise
        scene.cycles.device = "CPU"
        bpy.ops.render.render(write_still=True)


main()
