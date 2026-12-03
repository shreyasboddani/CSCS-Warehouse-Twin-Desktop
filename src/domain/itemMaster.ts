import { z } from "zod";
import type { OperationalRecord } from "./warehouse.js";

export const platformUrlSchema = z.url({ protocol: /^https$/ }).max(2048).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password;
}, "Use an HTTPS link without sign-in credentials.");

const dimension = z.number().positive().max(100);
export const cartonStyles = { auto: "Automatic", kraft: "Kraft carton", white: "White carton", crate: "Timber crate" } as const;
export const cartonProfileSchema = z.object({
  style: z.enum(["auto", "kraft", "white", "crate"]),
  unitsPerCarton: z.number().int().min(1).max(216).optional(),
});
export const unitDimensionsSchema = z.object({ width: dimension, depth: dimension, height: dimension });
export type CartonStyle = keyof typeof cartonStyles;
export const itemMasterEntrySchema = z.object({
  sku: z.string().trim().min(1).max(64),
  unit: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(100),
  ...unitDimensionsSchema.shape,
  itemMasterUrl: platformUrlSchema.optional(),
  packaging: cartonProfileSchema.optional(),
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
