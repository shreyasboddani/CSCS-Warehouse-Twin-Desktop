import * as T from "three";

/** A camera-facing sign that remains readable from either end of an aisle. */
export function aisleNumber(number: number, x: number, y: number, z: number, worldScale = false) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 80;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#163b60";
  ctx.roundRect(2, 2, 252, 76, 12);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 36px Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`Aisle ${number}`, 128, 40);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  const material = new T.SpriteMaterial({
    map: texture,
    depthWrite: false,
    sizeAttenuation: worldScale,
  });
  const sprite = new T.Sprite(material);
  sprite.name = `Floating aisle ${number}`;
  sprite.position.set(x, y, z);
  sprite.scale.set(worldScale ? 2.65 : .09, worldScale ? .83 : .028, 1);
  sprite.userData.warehouseSign = true;
  return { sprite, texture, material };
}
