import * as T from "three";

type Resources = {
  geometries: Set<T.BufferGeometry>;
  materials: Set<T.Material>;
  textures: Set<T.Texture>;
};
type SiteOptions = {
  width: number;
  depth: number;
  yard: number;
  elevation: number;
  simple: boolean;
  tree?: T.Group;
  simpleTree?: T.Group;
};

function noise(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

let surfaces: T.CanvasTexture[] | undefined;
function pavementTextures() {
  if (surfaces) return surfaces;
  const palettes = [[73, 77, 75], [162, 162, 153], [95, 110, 67]];
  surfaces = palettes.map(([r, g, b], index) => {
    const random = noise(4587 + index);
    const size = 512;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const variation = 1.1 * Math.cos((x + y) * Math.PI / 128) +
          1.4 * Math.sin((x - y * 2) * Math.PI / 256) + (random() - .5) * (index === 2 ? 43 : 26);
        image.data[i] = r + variation;
        image.data[i + 1] = g + variation;
        image.data[i + 2] = b + variation;
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    for (let i = 0; i < 2500; i++) {
      ctx.fillStyle = i % 4 === 0 ? "#24281965" : index === 2 ? "#b1a36650" : "#e5e4ca50";
      ctx.fillRect(random() * size, random() * size, index === 2 ? 1 : 2, index === 2 ? 3 : 1);
    }
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    return texture;
  });
  return surfaces;
}

export function addYard(parent: T.Group, resources: Resources, site: SiteOptions) {
  const root = new T.Group();
  root.name = "Warehouse grounds";
  root.userData.decoration = true;
  parent.add(root);
  const { width, depth, elevation, simple } = site;
  // Give trucks a 14 m paved apron even when the storage design's yard setting is shorter.
  const apron = Math.max(14, site.yard);
  const halfX = width / 2 + apron, halfZ = depth / 2 + apron;
  const road = 6.8;
  const edgeX = halfX + road / 2, edgeZ = halfZ + road / 2;
  const entryX = -Math.min(width * .19, 9);
  const [asphalt, concrete, grass] = pavementTextures();
  const make = (name: string, color: string, roughness = .89) => {
    const mat = new T.MeshStandardMaterial({ name, color, roughness });
    resources.materials.add(mat);
    return mat;
  };
  const pale = make("Weathered white road paint", "#d9d8c4");
  const yellow = make("Traffic yellow", "#d5ae45");
  const tire = make("Rubber wear on loading apron", "#454648");
  const curb = make("Precast curb concrete", "#acaea2");
  const iron = make("Cast iron drains", "#3d464b");
  const pole = make("Galvanized lamp posts", "#718087", .49);
  const lens = make("Exterior luminaire", "#dce8f0");
  lens.emissive.set("#c5d9e4");
  lens.emissiveIntensity = .25;
  const box = new T.BoxGeometry(1, 1, 1);
  resources.geometries.add(box);
  const part = (name: string, x: number, y: number, z: number, w: number, h: number, d: number,
    material: T.MeshStandardMaterial) => {
    const mesh = new T.Mesh(box, material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };
  function paving(name: string, x: number, z: number, w: number, d: number, y: number,
    tiles: T.CanvasTexture, repeat: number, grain: number, terrain = false) {
    const map = tiles.clone();
    map.repeat.set(w / repeat, d / repeat);
    map.anisotropy = simple ? 2 : 8;
    resources.textures.add(map);
    const material = make(name, "#ffffff");
    material.map = map;
    if (!simple) {
      material.bumpMap = map;
      material.bumpScale = grain;
    }
    const segments = terrain ? (simple ? 20 : 48) : 1;
    const geo = new T.PlaneGeometry(w, d, segments, segments);
    if (terrain) {
      material.vertexColors = true;
      const positions = geo.attributes.position;
      const colors = new Float32Array(positions.count * 3);
      for (let i = 0; i < positions.count; i++) {
        const u = positions.getX(i), v = positions.getY(i);
        const shoulder = Math.max(Math.abs(u) - halfX - road, Math.abs(v) - halfZ - road);
        const access = v > halfZ ? T.MathUtils.smoothstep(Math.abs(u - entryX), road / 2 + 2, road / 2 + 8) : 1;
        const factor = access * T.MathUtils.smoothstep(shoulder, 2, 35);
        const height = Math.sin(u * .054 + v * .049) * .77 + Math.cos(u * .088 - v * .031) * .45;
        positions.setZ(i, factor * (height - .55));
        const tint = .87 + .19 * Math.sin(u * .32 + v * .21) * Math.cos(v * .18 - u * .08);
        colors.set([tint, tint, tint * .91], i * 3);
      }
      geo.setAttribute("color", new T.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
    }
    resources.geometries.add(geo);
    const mesh = new T.Mesh(geo, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.name = name;
    mesh.receiveShadow = true;
    root.add(mesh);
  }

  paving("Mown grass and rolling meadow", 0, 0, 2 * (halfX + road + 53), 2 * (halfZ + road + 53),
    elevation - .145, grass, 4.6, .035, true);
  const entryLength = 49;
  paving("Campus access road", entryX, -halfZ - road - entryLength / 2, road, entryLength,
    elevation - .046, asphalt, 5.8, .035);
  for (const side of [-1, 1]) {
    const z = side * (depth / 2 + apron / 2);
    const x = side * (width / 2 + apron / 2);
    paving("Dock apron, broom-finished concrete", 0, z, 2 * halfX, apron, elevation, concrete, 3.2, .028);
    paving("Side yard, broom-finished concrete", x, 0, apron, depth, elevation, concrete, 3.2, .028);
    paving("Perimeter road, mineral aggregate asphalt", 0, side * edgeZ, 2 * (halfX + road), road,
      elevation - .045, asphalt, 5.8, .035);
    paving("Perimeter road, mineral aggregate asphalt", side * edgeX, 0, road, 2 * halfZ,
      elevation - .045, asphalt, 5.8, .035);
    const y = elevation - .036;
    const edgeSpan = halfX + road - .28, curbSpan = halfX + road;
    if (side > 0) {
      part("Road outside edge", 0, y, halfZ + road - .28, edgeSpan * 2, .008, .095, pale);
      part("Verge curb", 0, elevation - .027, halfZ + road + .15, curbSpan * 2, .13, .21, curb);
    } else {
      for (const [left, right] of [[-curbSpan, entryX - road / 2], [entryX + road / 2, curbSpan]]) {
        part("Road outside edge", (left + right) / 2, y, -halfZ - road + .28, right - left, .008, .095, pale);
        part("Verge curb", (left + right) / 2, elevation - .027, -halfZ - road - .15, right - left, .13, .21, curb);
      }
    }
    part("Road outside edge", side * (halfX + road - .28), y, 0, .095, .008, 2 * (halfZ + road - .28), pale);
    for (let along = -halfX + 3; along < halfX - 2; along += Math.max(5.6, halfX / 42))
      part("Dashed lane divider", along, y, side * edgeZ, 2.65, .009, .111, yellow);
    for (let along = -halfZ + 3; along < halfZ - 2; along += Math.max(5.6, halfZ / 42))
      part("Dashed lane divider", side * edgeX, y, along, .111, .009, 2.65, yellow);
    part("Verge curb", side * (halfX + road + .15), elevation - .027, 0, .21, .13, 2 * (halfZ + road), curb);
    for (let x = -halfX + 5; x < halfX - 1; x += Math.max(6, halfX / 32))
      part("Saw-cut expansion seam", x, elevation + .002, z, .024, .006, apron - .13, tire);
    for (let z = -depth / 2 + 5; z < depth / 2 - 1; z += Math.max(6, depth / 64))
      part("Saw-cut expansion seam", x, elevation + .002, z, apron - .13, .006, .026, tire);
    for (const offset of [-.71, .71]) {
      const lampX = side * (halfX + road + 1.2);
      const lampZ = offset * halfZ;
      part("Steel light column", lampX, elevation + 2.66, lampZ, .13, 5.48, .13, pole);
      part("Lamp outreach arm", lampX - side * .58, elevation + 5.31, lampZ, 1.29, .09, .10, pole);
      part("Pole-mounted luminaire", lampX - side * 1.14, elevation + 5.24, lampZ, .43, .11, .27, iron);
      part("Roadway light optic", lampX - side * 1.14, elevation + 5.178, lampZ, .36, .024, .21, lens);
      part("Stormwater inlet", side * (halfX + .14), elevation - .035, lampZ, .28, .018, .57, iron);
      if (!simple)
        for (let slot = -2; slot <= 2; slot++)
          part("Storm grate slot", side * (halfX + .14), elevation - .023, lampZ + slot * .09, .22, .006, .027, tire);
    }
  }

  // Staff parking hugs the side without the template's outbound dock doors.
  const parkingX = -halfX + 3;
  const rowStart = -Math.min(halfZ * .46, 15);
  const spaces = Math.min(10, Math.max(3, Math.floor(depth / 6)));
  for (let i = 0; i <= spaces; i++)
    part("Parking bay line", parkingX, elevation + .011, rowStart + i * 2.58, 5.1, .009, .092, pale);
  part("Parking back stripe", parkingX - 2.55, elevation + .011, rowStart + spaces * 1.29, .091, .009, spaces * 2.58, pale);
  for (let i = 0; i < spaces; i++)
    part("Parking wheel stop", parkingX - 2.1, elevation + .043, rowStart + (i + .5) * 2.58, .16, .086, 1.08, curb);
  for (let i = -3; i <= 3; i++) {
    part("Crossing stripe at site entrance", entryX + i * .78, elevation - .036, -halfZ - road - 1.45,
      .38, .008, 1.55, pale);
  }
  for (let z = -halfZ - road - 6; z > -halfZ - road - entryLength + 3; z -= 5.5)
    part("Access road centerline", entryX, elevation - .036, z, .10, .008, 2.4, yellow);

  const random = noise(3745);
  for (const side of [-1, 1]) {
    for (const axis of ["x", "z"] as const) {
      const span = axis === "x" ? halfX : halfZ;
      const count = Math.min(simple ? 7 : 14, Math.max(3, Math.floor(span / 4)));
      for (let i = 0; i < count; i++) {
        const detailed = !simple && !!site.tree;
        const tree = (detailed ? site.tree : site.simpleTree || site.tree)?.clone();
        if (!tree) continue;
        const along = (i / (count - 1) * 2 - 1) * span * .94 + (random() - .5) * 4.7;
        const cross = (axis === "x" ? halfZ : halfX) + road + 3.2 + random() * 8;
        if (side < 0 && axis === "x" && Math.abs(along - entryX) < road * .94) continue;
        tree.position.set(axis === "x" ? along : side * cross, elevation - .145, axis === "x" ? side * cross : along);
        tree.rotation.y = random() * 2 * Math.PI;
        const scale = .61 + random() * .59;
        tree.scale.set(scale * (.86 + random() * .25), scale, scale);
        tree.traverse((mesh) => {
          if (mesh instanceof T.Mesh) mesh.castShadow = detailed;
        });
        root.add(tree);
      }
    }
  }
  return root;
}
