// The chosen rows of each list as tab-separated lines, which a spreadsheet takes as cells (Ctrl+C,
// *Copy rows*). Pure: the rows in, the text out.

import { areaShort } from "./point-details.js";

const lines = (rows) => rows.map((cells) => cells.join("\t")).join("\n");
const reading = (point) => point.reading?.error ?? point.reading?.text ?? "";

/** A device's points: group, name, address, value, unit. */
export const pointRowsText = (points) => lines(points.map((point) => [point.group ?? "", point.name, `${areaShort(point.area)} ${point.address}`, reading(point), point.unit ?? ""]));

/** The devices of the list: name, line, unit, profile, maker. */
export const deviceRowsText = (devices) => lines(devices.map((device) => [device.name || device.product || "", device.line, device.unit, device.profile_name ?? "", [device.vendor, device.product].filter(Boolean).join(" ")]));

/** The registers of the explorer: address, then each reading it shows. */
export function registerRowsText(area, rows) {
  const bits = area === "coil" || area === "discrete_input";
  return lines(rows.map((row) => [`${areaShort(area)} ${row.address}`, ...(bits ? [row.value ? 1 : 0] : [row.value, row.signed, row.hex, row.text ?? ""])]));
}

/** The watch list: point, device, value. */
export const watchRowsText = (rows) => lines(rows.map((row) => [row.point, row.device, row.answer?.reading?.text ?? row.answer?.error ?? ""]));

/** The points of a profile's editor: name, group, address, type, factor, unit. */
export const profilePointRowsText = (points) => lines(points.map((point) => [point.name, point.group, `${areaShort(point.area)} ${point.address}`, point.type, point.factor, point.unit]));
