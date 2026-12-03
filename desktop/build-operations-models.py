"""Author the desktop yard and operations library in Blender (meters, glTF +Y up)."""
import math
import os
import random
from pathlib import Path

import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
root = Path(__file__).resolve().parents[1]
rng = random.Random(91528)


def surface(name, color, roughness=.55, metal=0, coat=0, glow=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    node = mat.node_tree.nodes.get("Principled BSDF")
    for key, value in {
        "Base Color": (*color, 1), "Roughness": roughness, "Metallic": metal,
        "Coat Weight": coat, "Emission Color": (*color, 1), "Emission Strength": glow,
    }.items():
        node.inputs[key].default_value = value
    return mat


blue = surface("Petrol blue automotive enamel", (.025, .135, .22), .29, .36, .63)
aluminum = surface("Brushed trailer aluminum", (.40, .45, .49), .42, .65)
steel = surface("Brushed worktop stainless", (.44, .49, .51), .34, .57)
trailer = surface("Cool white trailer composite", (.72, .75, .74), .51, .14)
rubber = surface("Molded black rubber", (.023, .026, .026), .87)
plastic = surface("Textured charcoal ABS", (.046, .057, .062), .51)
glass = surface("Smoked blue laminated glazing", (.062, .133, .165), .17, .5, .5)
orange = surface("Safety orange polymer", (.82, .246, .027), .52)
red = surface("Red lamp and reflective tape", (.56, .026, .012), .32, .15, .28, .13)
lamp = surface("Frosted LED lens", (.75, .89, .99), .18, .08, .3, .6)
green = surface("Terminal display glass", (.096, .27, .29), .23, .25, .3, .33)
white = surface("Reflective gray tape", (.73, .76, .69), .42, .25)
khaki = surface("Timber worktop", (.4, .235, .123), .67)
fabric = surface("Ripstop navy workwear", (.049, .079, .116), .91)
lime = surface("Fluorescent yellow safety vest", (.66, .73, .074), .82)
skin = surface("Warm skin", (.40, .22, .135), .58)
hair = surface("Dark hair and eyebrows", (.05, .031, .021), .83)
bark = surface("Furrowed gray-brown tree bark", (.21, .147, .082), .94)
leaves = [surface("Canopy " + name, color, .92) for name, color in [
    ("shaded", (.071, .135, .042)), ("middle", (.128, .225, .068)),
    ("sunlit", (.214, .32, .102)), ("new growth", (.26, .36, .128)),
]]


def mesh(name, vertices, faces, mat, smooth=False):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    for poly in data.polygons:
        poly.use_smooth = smooth
    return obj


def finish(obj, name, mat, bevel=0, smooth=False):
    obj.name = name
    obj.data.materials.append(mat)
    if bevel:
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        mod = obj.modifiers.new("Rounded manufacturing edges", "BEVEL")
        mod.width, mod.segments = bevel, 2
        mod.harden_normals = True
        obj.modifiers.new("Face-weighted normals", "WEIGHTED_NORMAL")
    if smooth:
        for face in obj.data.polygons:
            face.use_smooth = True
    return obj


def box(name, xyz, size, mat, bevel=.015):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz)
    obj = bpy.context.object
    obj.dimensions = size
    return finish(obj, name, mat, bevel)


def oval(name, xyz, radii, mat, detail=2):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=detail, radius=1, location=xyz)
    obj = bpy.context.object
    obj.scale = radii
    return finish(obj, name, mat, smooth=True)


def tube(name, a, b, r, mat, end=None, sides=12):
    vector = Vector(b) - Vector(a)
    bpy.ops.mesh.primitive_cone_add(vertices=sides, radius1=r, radius2=end if end is not None else r,
                                   depth=vector.length, location=(Vector(a) + Vector(b)) / 2)
    obj = bpy.context.object
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = vector.to_track_quat("Z", "Y")
    return finish(obj, name, mat, smooth=True)


def assembly(name, draw):
    before = set(bpy.context.scene.objects)
    draw()
    group = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(group)
    for obj in set(bpy.context.scene.objects) - before - {group}:
        obj.parent = group
    return group


def truck():
    # Trailer back is at the dock plane. The tractor faces away from the building.
    box("Insulated trailer body", (0, 4.7, 2.03), (2.5, 9.36, 2.71), trailer, .065)
    for side in (-1, 1):
        for y in [i * .46 for i in range(1, 20)]:
            box("Standing seam", (side * 1.252, y, 2.02), (.014, .026, 2.59), aluminum, .005)
        for z in (.68, 3.37):
            box("Extruded side rail", (side * 1.25, 4.68, z), (.059, 9.4, .089), aluminum)
        for i in range(12):
            box("Conspicuity tape", (side * 1.287, .45 + i * .74, .73),
                (.007, .33, .042), red if i % 2 else white, 0)
        box("Underrun side guard", (side * 1.10, 5.62, .60), (.095, 3.54, .20), aluminum)
        box("Spray suppressor", (side * 1.03, 2.75, .66), (.43, .12, 2.28), rubber)
        box("Rear door", (side * .62, -.012, 2.02), (1.19, .064, 2.60), trailer, .018)
        tube("Rear locking bar", (side * .66, -.062, .76), (side * .66, -.062, 3.29), .027, aluminum)
        for height in (.86, 1.99, 3.13):
            box("Rear hinge", (side * 1.14, -.052, height), (.18, .105, .12), aluminum)
        box("Rear combination lens", (side * .91, -.085, .57), (.29, .06, .13), red)
    box("Underride bumper", (0, .01, .38), (2.37, .25, .17), aluminum, .035)
    box("Full-length frame", (0, 5.08, .52), (1.12, 9.93, .27), plastic)
    # Swept windshield, hood and cab are separately shaped.
    box("Coachwork sleeper", (0, 9.92, 1.99), (2.26, 1.18, 2.56), blue, .19)
    box("Cab", (0, 10.67, 1.69), (2.28, 1.45, 2.02), blue, .14)
    hood = box("Rounded sloping hood", (0, 11.58, 1.04), (1.71, 1.35, .80), blue, .23)
    hood.rotation_euler.x = -.10
    seal = box("Windshield rubber seal", (0, 11.426, 2.23), (2.092, .045, .71), rubber, .044)
    seal.rotation_euler.x = .07
    windscreen = box("Laminated panoramic windshield", (0, 11.455, 2.233), (2.018, .028, .638), glass, .031)
    windscreen.rotation_euler.x = .07
    for x in (-.40, .40):
        wiper = box("Windshield wiper", (x, 11.489, 1.969), (.54, .025, .023), rubber, .004)
        wiper.rotation_euler.y = .09
    for x in (-.84, -.43, 0, .43, .84):
        box("Amber clearance lamp", (x, 11.35, 2.75), (.104, .044, .037), orange, .009)
    box("Radiator surround", (0, 12.24, 1.04), (1.18, .10, .72), aluminum, .075)
    box("Grille inset", (0, 12.301, 1.04), (1.02, .023, .58), rubber, .028)
    for i in range(9):
        box("Radiator grille slat", (0, 12.32, .79 + i * .062), (1.00, .024, .018), aluminum, .004)
    box("Front impact bumper", (0, 12.18, .55), (2.26, .25, .24), aluminum, .06)
    for side in (-1, 1):
        x = side * 1.15
        box("Side glazing", (x, 10.74, 2.28), (.047, .73, .63), glass, .065)
        box("Recessed door handle", (x, 10.34, 1.85), (.038, .16, .052), aluminum)
        tube("Fuel tank", (side * .84, 9.75, .63), (side * .84, 10.64, .63), .24, aluminum, sides=20)
        box("Perforated entry step", (side * 1.01, 10.6, .69), (.35, .71, .085), aluminum)
        tube("Mirror stalk", (x, 11.11, 2.3), (side * 1.42, 11.34, 2.35), .027, aluminum)
        box("Side mirror", (side * 1.42, 11.36, 2.35), (.15, .13, .37), plastic, .052)
        box("Shaped front mudguard", (side * .97, 11.55, .99), (.46, 1.14, .40), blue, .115)
        box("Headlamp lens", (side * .99, 12.14, 1.04), (.35, .072, .17), lamp, .039)
        for y in (2.13, 3.04, 8.49, 9.47, 11.48):
            tube("Radial tire", (side * .94, y, .47), (side * 1.23, y, .47), .47, rubber, sides=24)
            tube("Forged wheel", (side * 1.229, y, .47), (side * 1.256, y, .47), .269, aluminum, sides=20)
            tube("Wheel center", (side * 1.25, y, .47), (side * 1.291, y, .47), .127, plastic)
            for i in range(6):
                angle = i * math.tau / 6
                offset = (y + math.cos(angle) * .163, .47 + math.sin(angle) * .163)
                tube("Wheel nut", (side * 1.25, *offset), (side * 1.272, *offset), .019, aluminum, sides=6)


def worker():
    # The pose faces Blender +Y, towards the bench when placed.
    oval("Work shirt shoulders", (0, 0, 1.28), (.245, .131, .22), fabric, 3)
    vest = oval("Tapered high-visibility vest", (0, 0, 1.105), (.209, .128, .255), lime, 3)
    vest.rotation_euler.x = -.09
    oval("Work trousers", (0, -.008, .90), (.183, .121, .164), fabric, 3)
    for side in (-1, 1):
        x = side * .114
        knee = (x * 1.10, side * .05, .48)
        tube("Tapered thigh", (x * .84, -.009, .93), knee, .099, fabric, .081)
        tube("Tapered work trousers", knee, (x * 1.2, side * .02, .147), .078, fabric, .053)
        box("Safety toe work boot", (x * 1.2, .060 + side * .02, .092), (.143, .252, .135), rubber, .042)
        box("Boot outsole", (x * 1.2, .060 + side * .02, .031), (.149, .262, .037), plastic, .014)
        tube("Vest shoulder stripe", (side * .095, -.106, 1.37), (side * .11, -.115, 1.03), .018, white)
        tube("Vest shoulder stripe", (side * .095, .113, 1.37), (side * .11, .121, 1.03), .018, white)
        elbow = (side * .287, .091, 1.059 + side * .04)
        hand = (side * .177, .305, 1.046 + side * .024)
        tube("Work shirt sleeve", (side * .175, -.002, 1.35), elbow, .083, fabric, .063)
        tube("Tapered forearm", elbow, hand, .056, skin, .037)
        oval("Work glove", hand, (.053, .077, .034), plastic)
    for y in (-.118, .127):
        box("Reflective waist band", (0, y, 1.045), (.309, .010, .044), white, .006)
    tube("Collar and neck", (0, .016, 1.37), (0, .025, 1.53), .061, skin)
    oval("Head", (0, .032, 1.573), (.097, .104, .126), skin, 3)
    oval("Jaw", (0, .055, 1.519), (.078, .087, .067), skin, 3)
    oval("Nose", (0, .127, 1.552), (.023, .028, .031), skin)
    for side in (-1, 1):
        oval("Ear", (side * .094, .032, 1.55), (.018, .028, .036), skin)
        oval("Eye in shadow", (side * .035, .121, 1.577), (.017, .011, .011), hair)
    box("Handheld barcode reader", (.177, .355, 1.075), (.065, .119, .051), rubber, .022)
    oval("Hard hat crown", (0, .025, 1.686), (.127, .135, .090), orange, 3)
    oval("Hard hat brim", (0, .055, 1.65), (.132, .171, .018), orange, 3)


def bench(kind):
    # 2.10 x .95 m footprint, counter surface at 1.02 m.
    quality = kind == "quality"
    scan = kind == "scan"
    for x in (-.96, .96):
        for y in (-.379, .379):
            box("Powder-coated steel upright", (x, y, .49), (.075, .076, .93), blue)
            tube("Adjustable pad", (x, y, .007), (x, y, .058), .064, rubber)
        box("Side cross-brace", (x, 0, .20), (.062, .80, .068), blue)
    box("Lower shelf", (0, 0, .24), (1.97, .81, .068), steel)
    box("Impact-edged worktop", (0, 0, .968), (2.10, .95, .104), steel if quality else khaki, .035)
    box("Front bumper", (0, .47, .967), (2.06, .024, .072), rubber)
    for x in (-.9, .9):
        box("Equipment mounting rail", (x, -.405, 1.35), (.052, .046, .73), blue)
    box("Task light crossrail", (0, -.38, 1.72), (1.90, .12, .065), plastic)
    box("Task light diffuser", (0, -.35, 1.681), (1.77, .085, .016), lamp, .007)
    box("VESA monitor arm", (.64, -.255, 1.161), (.068, .074, .292), plastic)
    box("Terminal housing", (.63, -.245, 1.397), (.50, .065, .302), plastic, .033)
    box("Anti-glare LCD", (.63, -.209, 1.397), (.452, .008, .254), green, .013)
    for i, width in enumerate((.20, .33, .17)):
        box("Interface indicator", (.45 + width / 2, -.203, 1.45 - i * .046), (width, .004, .011), lamp, .002)
    box("Compact keyboard", (.61, .197, 1.037), (.36, .16, .027), rubber)
    for y in (.149, .187, .225):
        for i in range(10):
            box("Keycap", (.45 + i * .034, y, 1.051), (.027, .025, .009), plastic, .002)
    if quality or scan:
        box("Certified scale", (-.53, .06, 1.052), (.61, .57, .067), steel, .023)
        box("Scale readout", (-.52, .357, 1.067), (.23, .046, .077), green)
        tube("Scanner stem", (-.91, -.18, 1.02), (-.91, -.18, 1.39), .029, aluminum)
        box("Barcode scan head", (-.83, -.16, 1.40), (.20, .12, .092), plastic, .039)
    else:
        box("Thermal label printer", (-.63, -.208, 1.148), (.36, .31, .256), plastic, .043)
        box("Label exit", (-.64, -.043, 1.174), (.22, .014, .038), rubber, .006)
        box("Label leader", (-.64, .009, 1.153), (.105, .10, .006), white, 0)
        tube("Kraft tape reel", (-.25, .19, 1.10), (-.194, .19, 1.10), .076, khaki)
        box("Tape dispenser", (-.22, .20, 1.05), (.19, .26, .065), orange)


def conveyor(kind):
    # Output in local -Z glTF. One module can be scaled to an existing layout footprint.
    for side in (-1, 1):
        x = side * .373
        box("Galvanized side rail", (x, 0, .68), (.071, 1.68, .14), blue)
        for y in (-.67, .67):
            box("Conveyor leg", (x, y, .32), (.062, .062, .64), blue)
            box("Anchored conveyor foot", (x, y, .013), (.106, .11, .023), aluminum)
    if kind == "belt":
        box("Endless anti-slip rubber belt", (0, 0, .727), (.646, 1.586, .061), rubber, .022)
        for y in (-.775, .775):
            tube("Belt nose pulley", (-.335, y, .714), (.335, y, .714), .043, steel)
    else:
        for i in range(16):
            y = -.775 + i * .103
            tube("Zinc-plated conveyor roller", (-.335, y, .73), (.335, y, .73), .034, steel, sides=10)
    if kind == "sorter":
        for x in (-.16, .16):
            for y in (-.11, .11):
                wheel = box("Pop-up divert wheel", (x, y, .778), (.23, .066, .081), orange, .024)
                wheel.rotation_euler.z = .58
    box("Drive and controls", (.408, .42, .59), (.13, .26, .15), plastic)
    box("Stop switch housing", (.413, .69, .746), (.091, .089, .08), orange)


def mobile_robot(tug):
    box("Folded steel chassis", (0, 0, .13), (.94, 1.16, .22), blue, .077)
    box("Rubber bumper perimeter", (0, 0, .12), (.98, 1.20, .089), rubber, .039)
    box("Machined load deck", (0, 0, .255), (.86, 1.06, .10), aluminum, .037)
    for x in (-.26, .26):
        box("Anti-slip load strip", (x, 0, .307), (.14, .945, .012), rubber, .006)
        for y in (-.34, .33):
            tube("Industrial wheel", (x - .090, y, .11), (x + .090, y, .11), .105, rubber)
    box("Safety scanner surround", (0, -.595, .21), (.37, .059, .077), plastic)
    box("Optical lidar window", (0, -.627, .21), (.30, .017, .047), glass)
    for side in (-1, 1):
        box("Fleet status strip", (side * .487, 0, .209), (.018, .63, .032), lamp, .005)
    if tug:
        box("Coupler mount", (0, .48, .35), (.29, .26, .23), blue, .03)
        tube("Tow hitch pin", (0, .56, .34), (0, .56, .53), .047, steel)


def humanoid():
    box("Sensor head shell", (0, -.015, 1.59), (.24, .22, .21), trailer, .052)
    box("Stereo vision bar", (0, -.135, 1.60), (.183, .034, .067), plastic, .013)
    for x in (-.054, .054):
        oval("Camera lens", (x, -.154, 1.60), (.030, .012, .026), glass)
    tube("Neck gimbal", (0, 0, 1.40), (0, 0, 1.51), .067, aluminum)
    box("Composite chest", (0, 0, 1.225), (.42, .252, .36), trailer, .075)
    box("Battery backplate", (0, .145, 1.23), (.28, .079, .31), blue, .024)
    box("Control status panel", (0, -.143, 1.25), (.16, .040, .11), blue, .018)
    tube("Torso articulation", (0, 0, .88), (0, 0, 1.12), .105, plastic)
    box("Pelvic shell", (0, 0, .88), (.34, .23, .185), trailer, .041)
    for side in (-1, 1):
        shoulder, elbow, wrist = (side * .255, 0, 1.32), (side * .287, .004, 1.065), (side * .225, -.178, .927)
        hip, knee, ankle = (side * .123, .01, .86), (side * .143, -.031, .469), (side * .154, .02, .138)
        for joint, radius in [(shoulder, .077), (elbow, .052), (hip, .073), (knee, .063), (ankle, .05)]:
            oval("Capped servo joint", joint, (radius, radius, radius), aluminum)
        for first, last, radius in [(shoulder, elbow, .062), (elbow, wrist, .052), (hip, knee, .075), (knee, ankle, .061)]:
            tube("Composite actuator housing", first, last, radius, trailer, radius * .71)
        box("Low profile gripping tool", (wrist[0], wrist[1] - .029, wrist[2]), (.07, .12, .064), plastic, .012)
        box("Traction foot plate", (ankle[0], -.046, .054), (.151, .247, .106), plastic, .025)


def arm_base():
    box("Anchor plinth", (0, 0, .064), (.88, .86, .128), plastic, .045)
    tube("Pedestal", (0, 0, .124), (0, 0, .55), .29, blue, .205, 20)
    tube("Slew bearing", (0, 0, .52), (0, 0, .64), .232, steel, sides=24)
    for x in (-.31, .31):
        for y in (-.30, .30):
            tube("Anchor bolt", (x, y, .114), (x, y, .167), .036, aluminum, sides=6)


def arm_linkage():
    shoulder, elbow, wrist = (0, 0, .74), (-.20, -.19, 1.47), (.52, -.09, 1.74)
    tube("Lower servo casting", shoulder, elbow, .158, orange, .111, 18)
    tube("Upper servo casting", elbow, wrist, .112, orange, .068, 16)
    for x, y, z in (shoulder, elbow, wrist):
        tube("Bolted servo end cap", (x, y - .125, z), (x, y + .127, z), .139 if z < 1.5 else .082, steel)
    tube("Vertical wrist adapter", wrist, (.56, -.086, 1.55), .057, plastic)
    box("Parallel gripper body", (.56, -.086, 1.52), (.23, .15, .10), steel, .02)
    for x in (.47, .65):
        box("Gripper finger", (x, -.086, 1.438), (.045, .12, .12), plastic)


def returns_cage():
    box("Wheeled steel base pan", (0, 0, .16), (1.12, .83, .08), steel)
    for x in (-.53, .53):
        for y in (-.39, .39):
            tube("Roll cage upright", (x, y, .19), (x, y, 1.09), .025, aluminum)
            tube("Swivel caster", (x - .036, y, .071), (x + .037, y, .071), .064, rubber)
        for z in (.26, 1.06):
            tube("Side frame", (x, -.39, z), (x, .39, z), .023, aluminum)
        for i in range(8):
            y = -.36 + i * .10
            tube("Side cage wire", (x, y, .25), (x, y, 1.07), .008, aluminum, sides=6)
    for z in (.26, .50, .76, 1.06):
        tube("Back cage rails", (-.53, -.39, z), (.53, -.39, z), .019, aluminum, sides=7)


def tree(detailed):
    tube("Tapered tree bole", (0, 0, -.08), (.06, -.07, 4.5), .20, bark, .051, 12)
    for i in range(6):
        angle = math.tau * i / 6 + .15
        edge = (math.cos(angle) * .38, math.sin(angle) * .38, -.03)
        tube("Root flare", (0, 0, .27), edge, .12, bark, .018, 7)
    clusters = []
    for i in range(9):
        angle = i * 2.39
        length = rng.uniform(.75, 1.62)
        x, y = math.cos(angle) * length, math.sin(angle) * length
        z = rng.uniform(3.7, 5.15)
        tube("Tapered scaffold branch", (.01, -.02, 2.35 + i * .22), (x, y, z), .083, bark, .017, 7)
        clusters.append((x, y, z))
    clusters.extend([(0, 0, 5.62), (.39, -.3, 5.12), (-.5, .38, 4.61)])
    for i, center in enumerate(clusters):
        radius = rng.uniform(.80, 1.19)
        obj = oval("Irregular foliage mass", center, (radius, radius * .83, radius * .87), leaves[i % 3], 2)
        for v in obj.data.vertices:
            v.co *= rng.uniform(.80, 1.17)
        if not detailed:
            continue
        vertices, faces = [], []
        for _ in range(110):
            normal = Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized()
            location = Vector(center) + normal * radius * rng.uniform(.87, 1.13)
            a = normal.cross(Vector((.31, .81, .26))).normalized() * rng.uniform(.063, .15)
            b = a.cross(normal) * 1.85
            n = len(vertices)
            vertices.extend((location - a, location - b, location + a, location + b,
                             location + normal * .027))
            faces.extend(((n, n+1, n+4), (n+1, n+2, n+4), (n+2, n+3, n+4), (n+3, n, n+4)))
        canopy = mesh("Silhouetted deciduous foliage", vertices, faces, leaves[(i + 1) % len(leaves)])
        mod = canopy.modifiers.new("Leaf thickness", "SOLIDIFY")
        mod.thickness = .002


def operations_office():
    # Nominal 6 m x 5 m module. Positive Blender Y faces the warehouse aisle.
    panel = surface("Acoustic gray powder coat", (.30, .36, .39), .72)
    wall = surface("Warm painted office liner", (.58, .61, .62), .83)
    carpet = surface("Office graphite carpet tiles", (.09, .13, .14), .95)
    for ix in range(6):
        for iy in range(5):
            box("Low-pile carpet tile", (-2.498 + ix, -1.998 + iy, .025), (.993, .993, .048), carpet, 0)
    for x in (-2.94, 2.94):
        box("Side insulated panel", (x, 0, 1.5), (.12, 4.98, 3), panel, .015)
        for y in (-1.5, -.5, .5, 1.5):
            box("Panel joint cover", (x, y, 1.49), (.14, .036, 2.90), aluminum, .004)
    box("Back office wall", (0, -2.44, 1.5), (5.8, .12, 3), panel)
    box("Concrete skirting", (0, -2.36, .115), (5.75, .064, .13), rubber)
    # A framed viewing frontage with real mullions and an open personnel door.
    for level, height in [(.41, .82), (2.58, .84)]:
        box("Window infill", (-.62, 2.44, level), (4.58, .12, height), panel)
    for x in (-2.89, -1.39, .12, 1.66, 2.89):
        box("Aluminum glazing jamb", (x, 2.43, 1.51), (.078, .16, 2.91), aluminum, .006)
    for z in (.84, 1.54, 2.16):
        box("Glazing transom and sill", (-.62, 2.44, z), (4.54, .175, .054), aluminum, .004)
    box("Personnel doorway lintel", (2.25, 2.43, 2.57), (1.14, .15, .80), panel)
    box("Threshold strip", (2.28, 2.47, .033), (1.05, .12, .032), aluminum, .004)
    box("Open inward-swing door", (2.75, 1.89, 1.10), (.054, .91, 2.11), wall)
    tube("Push bar", (2.705, 1.48, 1.04), (2.705, 2.27, 1.04), .024, steel)
    for x in (-2.77, 2.77):
        box("Office top rail", (x, 0, 2.96), (.34, 5, .12), panel)
    box("Front canopy", (0, 2.15, 2.98), (6, .70, .12), panel)
    box("Back acoustic baffle", (0, -2.17, 2.97), (6, .66, .12), panel)
    for x in (-1.39, .55):
        box("Dispatch desk worktop", (x, -1.58, .84), (1.72, .88, .067), khaki)
        for foot in (-.72, .72):
            box("Desk leg", (x + foot, -1.58, .435), (.086, .69, .81), plastic)
        for offset in (-.36, .35):
            box("Monitor foot", (x + offset, -1.73, .89), (.245, .21, .031), plastic)
            box("Monitor mount", (x + offset, -1.78, 1.055), (.065, .074, .31), aluminum)
            box("Monitor housing", (x + offset, -1.76, 1.22), (.59, .057, .35), plastic)
            box("Operations screen", (x + offset, -1.726, 1.22), (.54, .017, .294), green)
            for row in range(3):
                box("Work queue on screen", (x + offset - .055, -1.715, 1.16 + row * .06),
                    (.32, .006, .012), lamp, 0)
        box("Keyboard", (x, -1.27, .889), (.41, .125, .025), rubber)
        tube("Chair height piston", (x, -.62, .13), (x, -.62, .48), .037, steel)
        for spoke in range(5):
            angle = math.tau * spoke / 5
            end = (x + .29 * math.cos(angle), -.62 + .29 * math.sin(angle), .075)
            tube("Chair castor arm", (x, -.62, .12), end, .027, plastic, sides=8)
            oval("Chair castor", end, (.048, .036, .045), rubber, 1)
        box("Rounded upholstered seat", (x, -.62, .52), (.52, .50, .11), fabric, .059)
        box("Mesh lumbar support", (x, -.36, .80), (.47, .075, .48), fabric, .043)
    for z in (.24, .72, 1.23, 1.67):
        box("Utility cabinet door", (-2.51, .45, z), (.66, 1.04, .40), blue, .028)
        box("Recessed cabinet pull", (-2.166, .45, z + .09), (.026, .29, .028), aluminum)
    box("Carrier counter", (.35, 1.60, 1.08), (1.68, .63, .071), khaki)
    for x in (-.39, 1.09):
        box("Counter frame", (x, 1.6, .55), (.08, .52, 1.02), plastic)
    box("Label printer housing", (.44, 1.61, 1.23), (.38, .31, .24), plastic, .037)
    box("Printed shipping label", (.44, 1.784, 1.22), (.16, .065, .026), white)


def charging_station():
    box("Sloped docking contact plinth", (0, 0, .052), (1.14, .59, .104), blue, .023)
    box("Anchored electrical cabinet", (0, .06, .41), (.78, .41, .75), aluminum, .055)
    box("Stamped front cover", (0, -.155, .41), (.70, .045, .66), blue, .028)
    box("Insulated contact carrier", (0, -.202, .22), (.54, .135, .16), plastic, .018)
    for x in (-.14, .14):
        box("Recessed charge contact", (x, -.277, .225), (.14, .038, .07), orange, .009)
    for z in (.35, .39, .43, .47, .51):
        box("Cooling louver", (.16, -.183, z), (.32, .017, .012), rubber, .003)
    box("Charge status indicator", (-.20, -.181, .60), (.17, .023, .075), green)
    tube("Status conduit", (-.28, .14, .79), (-.28, .14, .92), .027, steel)
    oval("Charging beacon", (-.28, .14, .929), (.048, .048, .059), lamp)
    for x in (-.46, .46):
        for y in (-.22, .22):
            tube("Masonry anchor", (x, y, .079), (x, y, .111), .036, steel, sides=6)


def lift_drive():
    box("C-section mounting rail", (0, 0, .043), (1.26, .50, .086), blue, .011)
    for x in (-.49, .49):
        box("Gearbox mounting bracket", (x, 0, .13), (.18, .42, .19), aluminum)
    tube("Motor body", (-.48, 0, .29), (.38, 0, .29), .186, blue, sides=24)
    for i in range(7):
        x = -.42 + i * .096
        tube("Cast motor cooling fin", (x, 0, .29), (x + .028, 0, .29), .196, aluminum, sides=24)
    tube("Machined shaft and coupling", (.37, 0, .29), (.68, 0, .29), .062, steel)
    tube("Guarded chain sprocket", (.55, 0, .29), (.64, 0, .29), .24, orange, sides=24)
    box("Junction box", (-.22, .03, .47), (.26, .25, .13), plastic, .021)
    tube("Cable entry gland", (-.22, .15, .47), (-.22, .29, .47), .043, rubber)


def industrial_column():
    for y in (-.18, .18):
        box("Rolled wide-flange face", (0, y, 1.491), (.39, .071, 2.91), blue, .011)
    box("Column web", (0, 0, 1.49), (.10, .32, 2.91), blue, .011)
    box("Plated steel base plate", (0, 0, .038), (.54, .54, .073), aluminum)
    box("Cap plate and shim", (0, 0, 2.96), (.46, .46, .078), aluminum)
    for x in (-.218, .218):
        for y in (-.218, .218):
            tube("Hex anchor and washer", (x, y, .069), (x, y, .117), .038, steel, sides=6)


def bagger_head():
    for x in (-.46, .46):
        box("Bagger tubular support", (x, 0, .81), (.09, .12, 1.6), steel, .012)
        box("Slotted foundation foot", (x, 0, .035), (.25, .28, .065), aluminum, .012)
    box("Film roll mandrel", (0, -.05, 1.51), (1.0, .16, .18), blue)
    tube("Poly film roll", (-.26, .055, 1.53), (.26, .055, 1.53), .137, white, sides=24)
    tube("Core retainer", (.263, .055, 1.53), (.32, .055, 1.53), .064, aluminum, sides=12)
    box("Feed guide", (0, .11, 1.29), (.52, .085, .32), trailer)
    for y in (-.08, .13):
        tube("Powered film feed shaft", (-.31, y, 1.14), (.31, y, 1.14), .044, steel)
    box("Heated seal jaw guard", (0, .02, 1.105), (.57, .12, .076), orange, .014)
    box("Operator interface housing", (.43, -.09, 1.30), (.19, .13, .25), plastic, .019)
    box("Bagger cycle display", (.43, -.163, 1.35), (.13, .02, .085), green, .006)
    for x, material in [(.397, red), (.462, lime)]:
        tube("Cycle or stop button", (x, -.171, 1.25), (x, -.197, 1.25), .019, material)


def tote_tray():
    box("Molded tote bottom", (0, 0, .018), (.74, .52, .036), blue, .011)
    for x in (-.362, .362):
        box("Integral sidewall", (x, 0, .09), (.026, .51, .15), blue)
        box("Rounded tote rim", (x, 0, .16), (.044, .555, .038), blue)
        for y in (-.19, -.095, 0, .095, .19):
            box("Injection-molded stiffener", (x * 1.023, y, .081), (.038, .021, .129), blue, .006)
    for y in (-.25, .25):
        box("Tote end wall", (0, y, .079), (.70, .026, .14), blue)
        box("Tote end rim", (0, y, .158), (.70, .044, .033), blue)
    box("Clip-on location label", (0, -.265, .09), (.16, .016, .051), white, .005)
    for i in range(9):
        box("Tote barcode stripe", (-.053 + .013 * i, -.275, .09), (.004 + .002 * (i % 2), .003, .029), plastic, 0)


models = [
    assembly("DockTruck", truck),
    assembly("WarehouseWorker", worker),
    assembly("PackingBench", lambda: bench("packing")),
    assembly("QualityBench", lambda: bench("quality")),
    assembly("ScanBench", lambda: bench("scan")),
    assembly("RollerConveyor", lambda: conveyor("roller")),
    assembly("ParcelBelt", lambda: conveyor("belt")),
    assembly("SortConveyor", lambda: conveyor("sorter")),
    assembly("MobileRobot", lambda: mobile_robot(False)),
    assembly("PalletTug", lambda: mobile_robot(True)),
    assembly("HumanoidHandler", humanoid),
    assembly("RobotArmBase", arm_base),
    assembly("RobotArmLinkage", arm_linkage),
    assembly("ReturnsCage", returns_cage),
    assembly("YardTree", lambda: tree(True)),
    assembly("YardTreeSimple", lambda: tree(False)),
    assembly("OperationsOffice", operations_office),
    assembly("RobotChargingStation", charging_station),
    assembly("ToteLiftDrive", lift_drive),
    assembly("WideFlangeColumn", industrial_column),
    assembly("BaggerHead", bagger_head),
    assembly("WarehouseTote", tote_tray),
]
bpy.ops.export_scene.gltf(filepath=str(root / "public/models/warehouse-operations.glb"),
                          export_format="GLB", export_apply=True, export_yup=True)
if destination := os.environ.get("WAREHOUSE_OPERATIONS_SOURCE"):
    for index, model in enumerate(models):
        model.location.x = (index % 4) * 7 - 9
        model.location.y = (index // 4) * -11
    bpy.ops.wm.save_as_mainfile(filepath=destination)
