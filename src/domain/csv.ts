import { indexItemMaster, itemKey, itemMasterEntrySchema } from "./itemMaster.js";
import type { ItemMasterEntry } from "./itemMaster.js";
import {
  recordSchema,
  validateRecord,
  generateLayout,
  validateRecordSet,
} from "./warehouse.js";
import type { OperationalRecord, WarehouseConfig } from "./warehouse.js";
export const csvColumns = [
  "id",
  "kind",
  "label",
  "status",
  "locationId",
  "sku",
  "quantity",
  "unit",
  "batch",
  "reference",
  "destination",
  "scheduledAt",
  "notes",
  "cargo",
  "heldFrom",
  "loadedOnTruckId",
  "imageUrl",
  "inventoryUrl",
];
export function parseCsv(text: string): string[][] {
  if (text.length > 1000000) throw new Error("CSV files must be under 1 MB.");
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    closedQuote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (closedQuote && ch !== "," && ch !== "\n" && ch !== "\r")
      throw new Error("Unexpected characters after a quoted CSV field.");
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (quoted) {
        quoted = false;
        closedQuote = true;
      } else if (field === "" && !closedQuote) quoted = true;
      else throw new Error("Unexpected quote in CSV.");
    } else if (ch === "," && !quoted) {
      row.push(field);
      field = "";
      closedQuote = false;
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      field = "";
      closedQuote = false;
    } else field += ch;
  }
  if (quoted) throw new Error("A quoted CSV field was not closed.");
  row.push(field);
  if (row.some((v) => v.trim())) rows.push(row);
  if (rows.length > 10001)
    throw new Error("CSV imports are limited to 10,000 records.");
  return rows;
}
const dimensionScales = new Map([
  ["mm", 0.001], ["cm", 0.01], ["m", 1], ["in", 0.0254], ["ft", 0.3048],
]);
const itemColumns = ["sku", "unit", "name", "width", "depth", "height", "dimensionUnit"];
export const itemMasterSample = [...itemColumns, "itemMasterUrl"].join(",") +
  "\nSKU-001,cases,Example product,12,16,9,in,";
export const inventorySample = "id,locationId,sku,quantity,unit,label,batch,inventoryUrl" +
  "\nINV-001,A01-L-B01-L01-01,SKU-001,12,cases,,LOT-01,";

function csvTable(text: string, required: string[]) {
  const rows = parseCsv(text);
  const headers = rows.shift()?.map((h) => h.replace(/^\uFEFF/, "").trim()) || [];
  for (const key of required)
    if (!headers.includes(key)) throw new Error("CSV is missing the " + key + " column.");
  if (new Set(headers).size !== headers.length)
    throw new Error("CSV headers must be unique.");
  if (!rows.length) throw new Error("CSV has no data rows.");
  return { rows, headers };
}

export function importItemMaster(text: string, existing: ItemMasterEntry[] = []) {
  const { rows, headers } = csvTable(text, itemColumns);
  const items = indexItemMaster(existing);
  const seen = new Set<string>();
  const errors: string[] = [];
  let added = 0;
  let updated = 0;
  rows.forEach((cells, index) => {
    const raw = Object.fromEntries(headers.map((key, i) => [key, cells[i]?.trim()]));
    const scale = dimensionScales.get(raw.dimensionUnit?.toLowerCase());
    const dimensions = Object.fromEntries(["width", "depth", "height"].map((key) => [
      key, /^\d*\.?\d+$/.test(raw[key]) && scale ? Number(raw[key]) * scale : NaN,
    ]));
    const result = itemMasterEntrySchema.safeParse({
      ...raw, ...dimensions, itemMasterUrl: raw.itemMasterUrl || undefined,
    });
    const row = "Row " + (index + 2) + ": ";
    if (cells.length !== headers.length) errors.push(row + "column count does not match the header.");
    else if (!scale) errors.push(row + "dimensionUnit must be mm, cm, m, in or ft.");
    else if (!result.success) {
      errors.push(row + result.error.issues[0].path.join(".") + " " + result.error.issues[0].message);
    } else {
      const key = itemKey(result.data.sku, result.data.unit);
      if (seen.has(key)) {
        errors.push(row + "duplicate SKU and inventory unit.");
        return;
      }
      seen.add(key);
      if (items.has(key)) updated++;
      else added++;
      items.set(key, { ...result.data, packaging: items.get(key)?.packaging });
    }
  });
  if (items.size > 10000) errors.push("The Item Master is limited to 10,000 SKU and unit combinations.");
  return { items: [...items.values()], added, updated, errors };
}

export function importCsv(
  text: string,
  config: WarehouseConfig,
  itemMaster: ItemMasterEntry[] = [],
): { records: OperationalRecord[]; errors: string[] } {
  const { rows, headers } = csvTable(text, ["id", "locationId", "quantity"]);
  const inventoryOnly = !headers.includes("kind") && !headers.includes("status");
  const required = inventoryOnly ? ["sku", "unit"] : ["kind", "label", "status"];
  for (const key of required)
    if (!headers.includes(key)) throw new Error("CSV is missing the " + key + " column.");
  const items = indexItemMaster(itemMaster);
  const records: OperationalRecord[] = [],
    errors: string[] = [],
    seen = new Set<string>();
  const locations = new Map(
      generateLayout(config).locations.map((l) => [l.id, l]),
    ),
    aliases = new Map(
      config.locationMappings?.map((m) => [m.externalId, m.locationId]),
    );
  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i];
    if (cells.length !== headers.length) {
      errors.push(
        "Row " + (i + 2) + ": column count does not match the header.",
      );
      continue;
    }
    const raw = Object.fromEntries(
      headers.map((key, index) => [key, cells[index].trim()]),
    );
    const alias = aliases.get(raw.locationId);
    if (inventoryOnly && (!raw.sku || !raw.unit)) {
      errors.push("Row " + (i + 2) + ": inventory exports require a SKU and unit.");
      continue;
    }
    const item = items.get(itemKey(raw.sku || "", raw.unit));
    let cargo;
    try {
      cargo = raw.cargo ? JSON.parse(raw.cargo) : undefined;
    } catch {
      errors.push("Row " + (i + 2) + ": cargo must be a JSON array.");
      continue;
    }
    const result = recordSchema.safeParse({
      ...raw,
      kind: inventoryOnly ? "Inventory" : raw.kind,
      status: inventoryOnly ? "In storage" : raw.status,
      label: inventoryOnly ? raw.label || item?.name || raw.sku : raw.label,
      inventoryUrl: raw.inventoryUrl || undefined,
      cargo,
      heldFrom: raw.heldFrom || undefined,
      loadedOnTruckId: raw.loadedOnTruckId || undefined,
      locationId: alias || raw.locationId,
      sku: raw.sku || "",
      reference: raw.reference || "",
      destination: raw.destination || "",
      scheduledAt: raw.scheduledAt || "",
      notes: raw.notes || "",
      quantity: /^\d+$/.test(raw.quantity) ? Number(raw.quantity) : NaN,
      source: "Imported",
    });
    if (!result.success) {
      errors.push(
        "Row " +
          (i + 2) +
          ": " +
          result.error.issues[0].path.join(".") +
          " " +
          result.error.issues[0].message,
      );
      continue;
    }
    const record = result.data,
      issue = validateRecord(record, config, locations);
    if (issue) errors.push("Row " + (i + 2) + ": " + issue);
    else if (seen.has(record.id))
      errors.push("Row " + (i + 2) + ": duplicate ID " + record.id);
    else {
      records.push(record);
      seen.add(record.id);
    }
  }
  const setIssue = validateRecordSet(records, config);
  if (setIssue) errors.push(setIssue);
  return { records, errors };
}
export function exportCsv(records: OperationalRecord[]) {
  const quote = (value: unknown) => {
    const text = String(value ?? "");
    return (
      '"' +
      (/^\s*[=+@-]/.test(text) ? "'" + text : text).replaceAll('"', '""') +
      '"'
    );
  };
  return [
    csvColumns.join(","),
    ...records.map((r) =>
      csvColumns
        .map((key) =>
          quote(
            key === "cargo"
              ? r.cargo?.length
                ? JSON.stringify(r.cargo)
                : ""
              : r[key as keyof OperationalRecord],
          ),
        )
        .join(","),
    ),
  ].join("\r\n");
}
export const sampleCsv =
  csvColumns.join(",") +
  "\nINV-001,Inventory,Example product,In storage,A01-L-B01-L01-01,SKU-001,12,units,BATCH-001,,,,Example row - replace with your own data,,,,,";
