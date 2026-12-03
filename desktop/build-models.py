from pathlib import Path
import os
from math import pi, sin, cos
import bpy
import numpy as np
from mathutils import Vector

root_path = Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
objects = []

def material(name, color, roughness, metal=0, coat=0, glow=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Metallic"].default_value = metal
    p.inputs["Roughness"].default_value = roughness
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Emission Color"].default_value = (*color, 1)
    p.inputs["Emission Strength"].default_value = glow
    return m

def finish(obj, name, mat, bevel, smooth=False):
    obj.name = name
    obj.data.materials.append(mat)
    if bevel:
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        edge = obj.modifiers.new("Machined edge", "BEVEL")
        edge.width, edge.segments = bevel, 3
        edge.harden_normals = True
        normal = obj.modifiers.new("Weighted normals", "WEIGHTED_NORMAL")
        normal.keep_sharp = True
    if smooth:
        for poly in obj.data.polygons:
            poly.use_smooth = True
    objects.append(obj)
    return obj

def box(name, p, d, m, bevel=.015):
    bpy.ops.mesh.primitive_cube_add(size=1, location=p)
    obj = bpy.context.object
    obj.dimensions = d
    return finish(obj, name, m, bevel)

def tube(name, a, b, radius, mat, vertices=16):
    direction = Vector(b) - Vector(a)
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=direction.length,
                                      location=(Vector(a) + Vector(b)) / 2)
    obj = bpy.context.object
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = direction.to_track_quat("Z", "Y")
    return finish(obj, name, mat, min(.014, radius / 4), True)

# Cardboard atlas. Each side has paper grain, a folded edge, and printing kept on one face.
rng = np.random.default_rng(2026)
width, height, tile = 1536, 1024, 512
noise = rng.normal(0, .023, size=(height, width, 1)).astype(np.float32)
fibers = rng.random((height, width)) > .93
texture = np.zeros((height, width, 4), dtype=np.float32)
texture[:, :, :3] = np.array([.66, .48, .29]) + noise
texture[:, :, :3][fibers] *= .91
texture[:, :, 3] = 1
for face in range(6):
    y, x = (face // 3) * tile, (face % 3) * tile
    uv = texture[y:y + tile, x:x + tile, :3]
    uv[0:7] *= .8
    uv[-7:] *= .84
    uv[:, 0:8] *= .86
    uv[:, -8:] *= .86
    u = np.arange(tile)
    uv *= (1 - .035 * np.exp(-((u - 20) / 13) ** 2)[None, :, None])
    if face == 4:
        uv[:, 225:287] = .32 * uv[:, 225:287] + np.array([.50, .40, .25])
        uv[:, 253:258] *= .74
    if face in (0, 1, 2, 3):
        uv[105:226, 96:270] = [.90, .91, .86]
        uv[109:222, 100:266] = [.98, .97, .92]
        for x0 in range(112, 254, 4):
            uv[134:180, x0:x0 + int(rng.integers(1, 4))] = [.13, .14, .14]
        for y0, span in [(116, 76), (192, 125), (202, 103), (210, 52)]:
            uv[y0:y0+3, 112:112+span] = [.23, .24, .23]
        if face in (0, 1):
            for offset in (345, 378):
                uv[78:118, offset:offset+4] = [.22, .19, .16]
                for i in range(11):
                    uv[118-i:121-i, offset-i:offset+i+4] = [.22, .19, .16]

image = bpy.data.images.new("Corrugated kraft - 6 face atlas", width, height, alpha=True)
image.pixels.foreach_set(np.clip(texture, 0, 1).reshape(-1))
image.pack()
cardboard = material("Kraft paper, seam and printed labels", (.65, .48, .29), .91)
node = cardboard.node_tree.nodes.new("ShaderNodeTexImage")
node.image = image
cardboard.node_tree.links.new(node.outputs["Color"], cardboard.node_tree.nodes.get("Principled BSDF").inputs["Base Color"])
carton = box("StorageCarton", (0, 0, 0), (1, 1, 1), cardboard, .018)
bpy.ops.object.modifier_apply(modifier="Machined edge")
uv = carton.data.uv_layers.active.data
for face in carton.data.polygons:
    axis = max(range(3), key=lambda i: abs(face.normal[i]))
    side = (axis * 2) + int(face.normal[axis] < 0)
    row, col = divmod(side, 3)
    u_axis, v_axis = [(1, 2), (0, 2), (0, 1)][axis]
    for index in face.loop_indices:
        position = carton.data.vertices[carton.data.loops[index].vertex_index].co
        uv[index].uv = ((col + .014 + (position[u_axis] + .5) * .972) / 3,
                        (row + .014 + (position[v_axis] + .5) * .972) / 2)
objects = []

# Industrial electric counterbalance forklift, facing the forks along Blender -Y / glTF +Z.
paint = material("Blue-green powder coat", (.012, .23, .27), .28, .33, .42)
graphite = material("Welded graphite steel", (.026, .037, .046), .39, .48, .16)
edge = material("Brushed steel and chrome", (.45, .5, .55), .22, .92)
rubber = material("Carbon black tread", (.010, .013, .015), .92)
vinyl = material("Seat vinyl", (.033, .039, .043), .73)
amber = material("Warning beacon", (.90, .31, .018), .25, .16, glow=1.5)
white = material("Work lamp", (.70, .83, 1), .21, glow=3.0)
red = material("Stop lens", (.64, .015, .029), .27, glow=.7)
decal = material("Cream warning label", (.89, .71, .18), .55)
forklift = bpy.data.objects.new("ElectricForklift", None)
bpy.context.collection.objects.link(forklift)
box("Lower chassis", (0, .1, .37), (1.05, 1.59, .36), graphite, .069)
box("Cast counterweight", (0, .72, .58), (1.10, .59, .72), paint, .14)
box("Battery hood", (0, .29, .66), (1.05, .70, .33), paint, .075)
box("Operator floor", (0, -.16, .62), (.91, .85, .09), rubber)
box("Vinyl seat cushion", (0, .23, .88), (.51, .52, .12), vinyl, .055)
back = box("Vinyl backrest", (0, .46, 1.13), (.47, .125, .47), vinyl, .054)
back.rotation_euler.x = -.17
box("Instrument cowl", (0, -.45, 1.21), (.37, .24, .13), graphite, .066)
tube("Steering column", (0, -.47, .66), (0, -.31, 1.19), .04, graphite)
bpy.ops.mesh.primitive_torus_add(major_radius=.136, minor_radius=.019, major_segments=24, minor_segments=8,
                                location=(0, -.29, 1.24), rotation=(.37, 0, 0))
finish(bpy.context.object, "Steering wheel", vinyl, 0, True)
for x in [-.13, 0, .13]:
    tube("Hydraulic control", (x, -.47, 1.24), (x, -.53, 1.4), .012, edge)
    box("Control handle", (x, -.53, 1.4), (.038, .044, .04), rubber)
for side in [-1, 1]:
    x = side * .48
    for y, r in [(-.46, .264), (.66, .206)]:
        inner, outer = x - side * .11, x + side * .13
        tube("Solid rubber tire", (inner, y, r), (outer, y, r), r, rubber, 40)
        tube("Machined wheel rim", (outer, y, r), (outer + side * .013, y, r), r * .59, edge, 24)
        tube("Drive hub", (outer, y, r), (outer + side * .033, y, r), r * .29, graphite)
        for i in range(6):
            theta = 2 * pi * i / 6
            yb, zb = y + r * .42 * cos(theta), r + r * .42 * sin(theta)
            tube("Lug nut", (outer, yb, zb), (outer + side * .026, yb, zb), .014, edge, 6)
        for i in range(18):
            theta = 2 * pi * i / 18
            tread = box("Tread channel", (x, y + r * sin(theta), r + r * cos(theta)),
                        (.20, .028, .009), graphite, .002)
            tread.rotation_euler.x = -theta
    tube("Front guard upright", (x, -.40, .67), (x, -.33, 2.21), .046, graphite)
    tube("Rear guard upright", (x, .55, .74), (x, .43, 2.21), .044, graphite)
    box("Guard roof side rail", (x, .03, 2.22), (.068, 1.08, .071), graphite)
    box("Operator step", (x, -.05, .43), (.19, .27, .053), edge)
    box("Recessed step tread", (x, -.05, .46), (.17, .25, .015), rubber)
    box("Headlight housing", (x * .75, -.42, 2.16), (.14, .10, .10), graphite)
    box("Headlight lens", (x * .75, -.473, 2.16), (.121, .012, .077), white, .004)
    box("Tail lamp", (x * .79, 1.018, .77), (.18, .034, .11), red)
    box("Side safety decal", (side * .534, .45, .73), (.01, .26, .08), decal, .003)
    for i in range(5):
        box("Motor cooling grille", (side * .539, .82, .43 + i * .042), (.013, .22, .016), graphite, .004)
    mast_x = side * .255
    box("Mast outer rail", (mast_x, -.628, 1.16), (.102, .14, 2.20), graphite)
    box("Mast inner rail", (mast_x * .82, -.697, 1.16), (.047, .046, 2.09), edge)
    tube("Hydraulic ram", (mast_x * .56, -.57, .34), (mast_x * .56, -.57, 1.27), .047, graphite)
    tube("Exposed chrome piston", (mast_x * .56, -.57, 1.14), (mast_x * .56, -.57, 2.08), .026, edge)
    box("Vertical fork heel", (mast_x, -.77, .34), (.098, .083, .46), edge)
    box("Tapered steel tine", (mast_x, -1.20, .135), (.098, .91, .056), edge, .014)
for i in range(5):
    box("Overhead guard cross rail", (0, -.39 + i * .208, 2.22), (.98, .064, .05), graphite, .013)
for z in (.44, .58, 1.96, 2.17):
    box("Mast cross member", (0, -.713, z), (.65, .087, .063), graphite)
for x in [-.26, -.13, 0, .13, .26]:
    box("Load backrest bars", (x, -.743, .70), (.027, .043, .41), graphite)
tube("Beacon mounting", (.32, .40, 2.22), (.32, .40, 2.27), .055, graphite)
tube("Amber rotating beacon", (.32, .40, 2.27), (.32, .40, 2.38), .048, amber)
for child in objects:
    child.parent = forklift


def apply_grain(material, label, height, strength):
    dy, dx = np.gradient(height.astype(np.float32))
    normals = np.stack((-dx * strength, -dy * strength, np.ones_like(dx)), axis=2)
    normals /= np.linalg.norm(normals, axis=2, keepdims=True)
    pixels = np.ones((*height.shape, 4), dtype=np.float32)
    pixels[..., :3] = normals * .5 + .5
    image = bpy.data.images.new(label, height.shape[1], height.shape[0], alpha=False)
    image.colorspace_settings.name = "Non-Color"
    image.pixels.foreach_set(pixels.reshape(-1))
    image.pack()
    shader = material.node_tree
    texture = shader.nodes.new("ShaderNodeTexImage")
    texture.image = image
    normal = shader.nodes.new("ShaderNodeNormalMap")
    shader.links.new(texture.outputs["Color"], normal.inputs["Color"])
    shader.links.new(normal.outputs["Normal"], shader.nodes.get("Principled BSDF").inputs["Normal"])


apply_grain(cardboard, "Visible corrugated-paper grain", noise[:, :, 0], 2.5)


def assemble(name, draw):
    start = len(objects)
    group = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(group)
    draw()
    for part in objects[start:]:
        part.parent = group
    return group


rack_paint = material("Rack finish", (.03, .144, .32), .35, .27, .27)
beam_paint = material("Beam powder coat", (.63, .23, .035), .33, .24, .29)
zinc = material("Cold rolled zinc hardware", (.49, .53, .56), .42, .83)
rack_core = material("Upright internal steel", (.019, .026, .034), .52, .56)
safety = material("Safety guard powder coat", (.92, .57, .033), .40, .20, .3)
rubber_guard = material("Guard inside liner", (.028, .031, .032), .67)

def rack_upright():
    # A 1.25 m roll-formed column section with real punched slots on both faces.
    box("Recessed channel", (0, 0, .625), (.06, .068, 1.25), rack_core, .003)
    for side in (-1, 1):
        for y in (-.041, .041):
            box("Folded flange", (side * .023, y, .625), (.044, .010, 1.25), rack_paint, .003)
        x = side * .04
        for y in (-.028, .028):
            box("Face side web", (x, y, .625), (.010, .023, 1.25), rack_paint, .003)
        for i in range(11):
            z = i * .114
            box("Punched slot bridge", (x, 0, z + .041), (.010, .036, .083), rack_paint, .002)
        box("Section end lip", (x, 0, 1.242), (.012, .068, .016), rack_paint, .002)


def rack_beam():
    # The long dimension faces the rack bay. End plates include the visible locking pins.
    box("Hollow box section", (0, 0, 0), (.075, 2.36, .107), beam_paint, .008)
    box("Rolled top lip", (0, 0, .046), (.082, 2.36, .022), beam_paint, .006)
    for y in (-1.151, 1.151):
        box("Hooked beam connector", (.043, y, -.008), (.031, .11, .162), beam_paint, .005)
        for z in (-.055, .034):
            tube("Beam safety locking pin", (.053, y, z), (.065, y, z), .010, zinc, 10)


def rack_deck():
    # Wire mesh allows a view through unloaded shelves; reinforcement sits below the wire.
    for x in np.linspace(-.50, .50, 15):
        tube("Longitudinal deck wire", (x, -1.155, .056), (x, 1.155, .056), .0042, zinc, 6)
    for y in np.linspace(-1.155, 1.155, 27):
        tube("Cross-welded deck wire", (-.503, y, .061), (.503, y, .061), .0036, zinc, 6)
    for y in (-.84, -.28, .28, .84):
        box("Deck support channel", (0, y, .021), (1.058, .067, .059), rack_core, .004)
    for x in (-.516, .516):
        box("Folded deck edge", (x, 0, .038), (.033, 2.32, .050), zinc, .003)


def rack_guard():
    box("Anchor plate", (0, 0, .012), (.28, .26, .025), rack_core, .009)
    for x in (-.105, .105):
        for y in (-.091, .091):
            tube("Concrete anchor bolt", (x, y, .020), (x, y, .041), .015, zinc, 6)
    box("Guard outer shell", (.083, 0, .28), (.070, .18, .52), safety, .032)
    for y in (-.066, .066):
        box("Folded safety flange", (.021, y, .268), (.13, .033, .49), safety, .008)
    box("Impact liner", (.042, 0, .26), (.025, .112, .49), rubber_guard, .008)
    for z in (.15, .30, .45):
        strip = box("Black impact stripe", (.119, 0, z), (.0018, .10, .042), rack_core, 0)
        strip.rotation_euler.x = -.36


wood = material("Rough sawn timber grain", (.54, .36, .17), .74)
wood_color = np.zeros((1024, 1024, 4), dtype=np.float32)
y, x = np.mgrid[0:1024, 0:1024]
grain = (.047 * np.sin(y * .20 + np.sin(x * .025) * 1.3) +
         .036 * np.sin(y * .083 + np.sin(x * .006) * 3) +
         rng.normal(0, .018, y.shape))
for kx, ky in [(280, 204), (740, 692), (365, 915)]:
    radius = np.sqrt(((x-kx)/4.8)**2 + ((y-ky)*1.7)**2)
    grain += np.where(radius < 87, np.sin(radius * .31) * .08 * (1-radius/100), 0)
wood_color[..., :3] = np.array([.66, .46, .27]) + grain[..., None]
wood_color[..., 3] = 1
wood_image = bpy.data.images.new("Sawn wood grain", 1024, 1024, alpha=True)
wood_image.pixels.foreach_set(np.clip(wood_color, 0, 1).reshape(-1))
wood_image.pack()
wood_node = wood.node_tree.nodes.new("ShaderNodeTexImage")
wood_node.image = wood_image
wood.node_tree.links.new(wood_node.outputs["Color"], wood.node_tree.nodes.get("Principled BSDF").inputs["Base Color"])

def timber_pallet():
    for x in (-.48, 0, .48):
        box("Bottom runner", (x, 0, .016), (.17, 1.0, .033), wood, .006)
        for y in (-.407, 0, .407):
            box("Fork clearance block", (x, y, .081), (.16, .146, .102), wood, .005)
    for y in (-.42, -.22, 0, .22, .42):
        box("Top deck plank", (0, y, .147), (1.2, .154, .031), wood, .006)
        for x in (-.48, 0, .48):
            for offset in (-.026, .026):
                tube("Countersunk nail", (x + offset, y, .160), (x + offset, y, .164),
                     .004, rack_core, 8)

upright = assemble("RackUpright", rack_upright)
beam = assemble("RackBeam", rack_beam)
guard = assemble("RackGuard", rack_guard)
deck = assemble("RackDeck", rack_deck)
fy, fx = np.mgrid[0:1024, 0:1024]
powdercoat = rng.normal(0, .024, fy.shape) + np.sin(fx * 2.2 + np.sin(fy * .034)) * .016
apply_grain(rack_paint, "Powder-coated rack microtexture", powdercoat, 1.5)
apply_grain(beam_paint, "Powder-coated beam microtexture", powdercoat, 1.07)
pallet = assemble("TimberPallet", timber_pallet)

diffuser = material("LED opal diffuser", (.78, .87, 1.0), .33, glow=2.3)

def high_bay():
    box("Extruded aluminum heat sink", (0, 0, .055), (.28, 1.82, .10), graphite, .027)
    for x in (-.11, -.056, 0, .056, .11):
        box("Cooling fin", (x, 0, .11), (.012, 1.67, .035), zinc, .004)
    box("Continuous LED lens", (0, 0, -.007), (.232, 1.69, .039), diffuser, .013)
    for y in (-.68, .68):
        box("Suspension eyelet mount", (0, y, .149), (.069, .067, .045), zinc, .007)

def suspension():
    tube("Steel lighting suspension cable", (0, 0, 0), (0, 0, 1), .007, graphite, 8)

luminaire = assemble("HighBayLight", high_bay)
cable = assemble("SuspensionCable", suspension)
(root_path / "public" / "models").mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(root_path / "public/models/warehouse-details.glb"),
                          export_format="GLB", export_apply=True, export_yup=True)

if output := os.environ.get("WAREHOUSE_MODEL_SOURCE"):
    carton.location = (-1.65, .3, .5)
    upright.location = (-2.15, -1.4, 0)
    beam.location = (-3.1, -1.4, .7)
    guard.location = (-2.1, -.6, 0)
    deck.location = (-4.1, -1.4, 0)
    pallet.location = (1.8, .3, 0)
    luminaire.location = (1.4, -1.4, .55)
    cable.location = (2.8, -1.4, 0)
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=output)
