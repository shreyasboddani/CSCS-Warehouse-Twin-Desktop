import { z } from "zod";
import { itemMasterEntrySchema } from "./itemMaster.js";
import { imageUploadSchema } from "./media.js";
import { configSchema, recordSchema } from "./warehouse.js";

export const portableLimit = 32 * 1024 * 1024;
export const portableFormat = "cscs.warehouse";
export const portableExtension = ".cscswarehouse";
export const localPhotoPath = /^\/api\/v1\/warehouses\/([a-f0-9-]{36})\/images\/([a-f0-9-]{36})$/;
export const portableSchema = z.object({
  format: z.literal(portableFormat),
  version: z.literal(1),
  warehouse: z.object({
    id: z.uuid(),
    config: configSchema,
    records: z.array(recordSchema).max(10000),
    itemMaster: z.array(itemMasterEntrySchema).max(10000).optional(),
    events: z.array(z.object({
      id: z.string().max(80), at: z.string().max(32), action: z.string().max(160),
      entityId: z.string().max(80), message: z.string().max(2500), actor: z.string().max(80),
    })).max(2000),
  }),
  photos: z.array(imageUploadSchema.extend({ id: z.uuid() })).max(10000),
});
