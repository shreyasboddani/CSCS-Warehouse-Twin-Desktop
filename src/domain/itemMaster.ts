import { z } from "zod";
import type { OperationalRecord } from "./warehouse.js";

export const platformUrlSchema = z.url({ protocol: /^https$/ }).max(2048).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password;
}, "Use an HTTPS link without sign-in credentials.");

const dimension = z.number().positive().max(100);
export const itemMasterEntrySchema = z.object({
  sku: z.string().trim().min(1).max(64),
  unit: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(100),
  width: dimension,
  depth: dimension,
  height: dimension,
  itemMasterUrl: platformUrlSchema.optional(),
});
export type ItemMasterEntry = z.infer<typeof itemMasterEntrySchema>;

export function itemKey(sku: string, unit?: string) {
  return JSON.stringify([sku.trim(), (unit?.trim() || "units").toLowerCase()]);
}

export function indexItemMaster(items: ItemMasterEntry[] = []) {
  return new Map(items.map((item) => [itemKey(item.sku, item.unit), item]));
}

export function isPhysicalStock(record: OperationalRecord) {
  return record.kind !== "Truck" && record.quantity > 0 &&
    record.status !== "Expected" && record.status !== "Dispatched" && !record.loadedOnTruckId;
}
