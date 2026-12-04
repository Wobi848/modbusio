// What a point's details compute from the point and its reading: the address in both conventions
// and the readings of the same registers in the other word orders. No page, no state.

const MODICON_BASE = { coil: 0, discrete_input: 10000, input_register: 30000, holding_register: 40000 };
const AREA_SHORT = { coil: "coil", discrete_input: "DI", input_register: "IR", holding_register: "HR" };
const ORDERS = ["ABCD", "CDAB", "BADC", "DCBA"];
/** The types that two registers make and that differ with the word order. */
const TWO_REGISTER_TYPES = ["u32", "s32", "f32"];
const SIGNIFICANT_DIGITS = 7;

export const areaShort = (area) => AREA_SHORT[area] ?? area;

/** Whether an area holds single bits (coils, discrete inputs) rather than registers. */
export const isBits = (area) => area === "coil" || area === "discrete_input";

/** The type a register becomes as a point, as the explorer suggests it. */
export const suggestedType = (area) => (isBits(area) ? "bool" : "u16");

/** The address as the Modicon convention numbers it: 40011 for holding register 10. Six digits
 * from address 9999 on, as the convention does. */
export function modiconAddress(area, address) {
  const number = address + 1;
  const digits = number > 9999 ? 6 : 5;
  const base = MODICON_BASE[area] * (digits === 6 ? 10 : 1);
  return String(base + number).padStart(digits, "0");
}

/** `HR 10 (40011)`, or `HR 10–11 (40011–40012)` for a point of several registers. */
export function addressText(area, address, count = 1) {
  const last = address + count - 1;
  const zeroBased = count > 1 ? `${address}–${last}` : String(address);
  const modicon = count > 1 ? `${modiconAddress(area, address)}–${modiconAddress(area, last)}` : modiconAddress(area, address);
  return `${areaShort(area)} ${zeroBased} (${modicon})`;
}

/** The registers as received (hex text as the server sends it) in the order the value is made of,
 * as the profile crate does it: ABCD high word first, CDAB low word first, BADC and DCBA with the
 * bytes of each word swapped. */
function bytesInOrder(registers, order) {
  const words = order === "CDAB" || order === "DCBA" ? [...registers].reverse() : registers;
  return words.flatMap((word) => (order === "BADC" || order === "DCBA" ? [word & 0xff, word >> 8] : [word >> 8, word & 0xff]));
}

/** The number `type` makes of two registers in `order`, scaled by factor and offset. */
export function decodeTwoRegisters(registers, type, order, factor = 1, offset = 0) {
  const view = new DataView(Uint8Array.from(bytesInOrder(registers, order)).buffer);
  const number = type === "f32" ? view.getFloat32(0) : type === "s32" ? view.getInt32(0) : view.getUint32(0);
  return number * factor + offset;
}

/** The readings of a two-register number in each word order, or an empty list for any other point.
 * A point scaled by a register is left out: its factor is not known here. */
export function readingsInOrders(point) {
  const hex = point.reading?.raw ?? [];
  if (!TWO_REGISTER_TYPES.includes(point.type) || hex.length !== 2 || point.scale_register !== undefined) return [];
  const registers = hex.map((word) => Number.parseInt(word, 16));
  if (registers.some(Number.isNaN)) return [];
  return ORDERS.map((order) => ({
    order,
    value: Number(decodeTwoRegisters(registers, point.type, order, point.factor, point.offset).toPrecision(SIGNIFICANT_DIGITS)),
    inUse: order === point.effective_order,
  }));
}

/** The registers as `0xCCCD 0x427C`. */
export const rawText = (reading) => (reading?.raw ?? []).map((word) => `0x${word}`).join(" ");
