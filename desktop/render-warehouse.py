"""Render a Warehouse Twin GLB with Blender Cycles. Invoked locally by the desktop app."""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def aim(obj, target):
    obj.rotation_euler = (target - obj.location).to_track_quat("-Z", "Y").to_euler()


def light(collection, name, position, target, energy, color, size, length=None):
    data = bpy.data.lights.new(name, "AREA")
    data.energy, data.color, data.size = energy, color, size
    if length:
        data.shape, data.size_y = "RECTANGLE", length
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.location = position
    aim(obj, target)
    return obj


def light_aisle(scene, camera):
    collection = scene.collection
    view_origin = camera.matrix_world.translation
    forward = camera.matrix_world.to_quaternion() @ Vector((0, 0, -1))
    forward.z = 0
    forward.normalize()
    if not forward.length:
        forward.y = 1
    side = Vector((forward.y, -forward.x, 0))

    fixtures = [obj for obj in scene.objects if obj.name.startswith("HighBayLight")]
    fixtures.sort(key=lambda fixture: (fixture.matrix_world.translation - view_origin).length_squared)
    last_fixture = 0
    for fixture in fixtures[:64]:
        location = fixture.matrix_world.translation - Vector((0, 0, .095))
        emitter = light(collection, "Suspended LED high bay", location, location - Vector((0, 0, 1)),
                        410, (.83, .91, 1), .23, 1.69)
        emitter.rotation_euler.z = fixture.matrix_world.to_euler().z
        relative = location - view_origin
        if abs(relative.dot(side)) < 2.0 and 0 < relative.z < 5:
            last_fixture = max(last_fixture, relative.dot(forward))

    light(collection, "Warm dock spill", view_origin - forward * 2 + side * .5 + Vector((0, 0, 2.2)),
          view_origin + forward * 6, 520, (1, .82, .64), 3.2, 2.2)
    far_bay = view_origin + forward * max(3, last_fixture)
    light(collection, "Cool cross aisle light", far_bay + Vector((0, 0, 2.3)),
          far_bay + forward * 4, 470, (.79, .89, 1), 2.1, 3.1)


def main():
    source, destination, view, *resources = sys.argv[sys.argv.index("--") + 1:]
    if Path(source).suffix.lower() != ".glb" or Path(destination).suffix.lower() != ".png":
        raise ValueError("Choose a GLB model and a PNG output path.")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=source)
    scene = bpy.context.scene
    mesh_objects = [obj for obj in scene.objects if obj.type == "MESH"]
    if not mesh_objects:
        raise ValueError("The GLB contains no warehouse meshes.")
    grounds = bpy.data.objects.get("Warehouse grounds")
    outside = set(grounds.children_recursive) if grounds else set()
    facility = [obj for obj in mesh_objects if obj not in outside]
    bounds = [obj.matrix_world @ Vector(point) for obj in facility or mesh_objects for point in obj.bound_box]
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

    if view == "viewport":
        camera = bpy.data.objects.get("Warehouse viewport camera")
        if not camera or camera.type != "CAMERA":
            raise ValueError("The model does not contain a warehouse viewport camera.")
        aspect = max(.5, min(3.5, float(camera.get("aspect", 16 / 9))))
        if camera.data.type == "ORTHO" and camera.get("orthoHeight"):
            camera.data.ortho_scale = float(camera["orthoHeight"]) * max(1, aspect)
        aisle = bool(camera.get("interior", False))
    else:
        camera_data = bpy.data.cameras.new("Warehouse overview")
        camera = bpy.data.objects.new("Warehouse overview", camera_data)
        scene.collection.objects.link(camera)
        camera.location = target + Vector((extent * .78, -extent * .87, extent * (.77 if view == "interior" else .61)))
        camera_data.lens, camera_data.clip_end = 47, extent * 10
        aim(camera, target)
        aspect, aisle = 16 / 9, False
    exterior = view == "exterior" or bool(camera.get("exterior", False))
    scene.camera = camera

    scene.world = bpy.data.worlds.new("Studio ambient")
    scene.world.use_nodes = True
    world = scene.world.node_tree.nodes.get("Background")
    world.inputs["Color"].default_value = (.34, .46, .64, 1)
    world.inputs["Strength"].default_value = .21 if aisle else .42
    if aisle:
        light_aisle(scene, camera)
    elif exterior:
        nodes, links = scene.world.node_tree.nodes, scene.world.node_tree.links
        if resources and Path(resources[0]).is_file():
            sky = nodes.new("ShaderNodeTexEnvironment")
            sky.image = bpy.data.images.load(resources[0])
            coords = nodes.new("ShaderNodeTexCoord")
            mapping = nodes.new("ShaderNodeMapping")
            mapping.vector_type = "VECTOR"
            mapping.inputs["Rotation"].default_value.z = math.pi * .31
            links.new(coords.outputs["Generated"], mapping.inputs["Vector"])
            links.new(mapping.outputs["Vector"], sky.inputs["Vector"])
        else:
            sky = nodes.new("ShaderNodeTexSky")
            sky.sky_type = "NISHITA"
            sky.sun_elevation, sky.sun_rotation = math.radians(35), math.radians(126)
            sky.sun_size = math.radians(1.15)
            sky.air_density, sky.dust_density = 1.05, .63
        links.new(sky.outputs["Color"], world.inputs["Color"])
        world.inputs["Strength"].default_value = .50
        if resources and Path(resources[0]).is_file():
            path = nodes.new("ShaderNodeLightPath")
            strength = nodes.new("ShaderNodeMath")
            strength.operation = "MULTIPLY_ADD"
            strength.inputs[1].default_value = .34
            strength.inputs[2].default_value = .50
            links.new(path.outputs["Is Camera Ray"], strength.inputs[0])
            links.new(strength.outputs[0], world.inputs["Strength"])
            direction = camera.matrix_world.translation - target
            direction.z = 0
            direction.normalize()
            offset = direction * 14 + Vector((-3, -1.5, 18))
            sun_data = bpy.data.lights.new("Diffuse afternoon sun", "SUN")
            sun_data.energy, sun_data.angle = 2.0, math.radians(3.2)
            sun_data.color = (1, .93, .82)
            sun_obj = bpy.data.objects.new("Diffuse afternoon sun", sun_data)
            scene.collection.objects.link(sun_obj)
            sun_obj.location = target + offset
            aim(sun_obj, target)
    else:
        light(scene.collection, "Warm key", target + Vector((-extent * .38, -extent * .17, extent * .66)),
              target, extent * extent * 58, (1, .86, .72), extent * .46)
        light(scene.collection, "Cool fill", target + Vector((extent * .48, extent * .18, extent * .42)),
              target, extent * extent * 25, (.73, .84, 1), extent * .61)
        light(scene.collection, "Roof bounce", target + Vector((-extent * .2, extent * .56, extent * .5)),
              target, extent * extent * 21, (.95, .98, 1), extent * .40)

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 96 if view == "viewport" else 64
    scene.cycles.max_bounces = 8
    scene.cycles.use_denoising = True
    scene.cycles.adaptive_threshold = .03
    scene.render.resolution_x = 2560 if view == "viewport" else 1920
    scene.render.resolution_y = round(scene.render.resolution_x / aspect)
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = destination
    scene.view_settings.view_transform = "AgX"
    if aisle or exterior:
        scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -.14 if exterior else -.3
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
