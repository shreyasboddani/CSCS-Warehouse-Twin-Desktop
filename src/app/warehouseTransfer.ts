import { portableExtension, portableLimit } from "../domain/portableWarehouse";
import type { Warehouse } from "../domain/warehouse";

async function check(response: Response) {
  if (response.ok) return;
  const error = await response.json().catch(() => null);
  throw new Error(error?.error || "The warehouse file could not be transferred.");
}

export async function importWarehouse(file: File) {
  if (!file.size || file.size > portableLimit) throw new Error("Choose a warehouse file up to 32 MB.");
  const response = await fetch("/api/v1/desktop/warehouses/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: file,
    signal: AbortSignal.timeout(45000),
  });
  await check(response);
  return (await response.json() as { warehouse: Warehouse }).warehouse;
}

export async function exportWarehouse(warehouse: Warehouse) {
  const response = await fetch("/api/v1/desktop/warehouses/" + warehouse.id + "/export", {
    signal: AbortSignal.timeout(45000),
  });
  await check(response);
  const desktop = window.warehouseDesktop;
  if (!desktop) throw new Error("Open the desktop app to export this file.");
  const name = warehouse.config.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 75) || "warehouse";
  return desktop.saveWarehouse(name + portableExtension, await response.arrayBuffer());
}
