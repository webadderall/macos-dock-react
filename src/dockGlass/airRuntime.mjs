// Runtime for the lowered QuartzCore AIR. Texture sampling and quad
// derivatives are bindings supplied by the compositor.
import { roundToHalf } from "../dockGlassBackdrop.ts";

export function fromHalf(bits) {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 31;
  const fraction = bits & 1023;
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

function convert(type, value) {
  if (type === "half") return roundToHalf(value);
  if (type === "float") return Math.fround(value);
  if (type === "i32") return value | 0;
  throw new Error(`Unsupported AIR conversion to ${type}`);
}

function unary(type, fn, value) {
  const vector = /^<\d+ x (\w+)>$/.exec(type);
  return vector ? value.map((element) => convert(vector[1], fn(element))) : convert(type, fn(value));
}

function lanes(fn, ...values) {
  const vector = values.find(Array.isArray);
  return vector ? vector.map((_, i) => fn(...values.map((value) => Array.isArray(value) ? value[i] : value)))
    : fn(...values);
}

const arithmetic = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
  "|": (a, b) => a | b,
};

function binary(type, op, a, b) {
  const vector = /^<\d+ x (\w+)>$/.exec(type);
  return lanes((x, y) => convert(vector?.[1] ?? type, arithmetic[op](x, y)), a, b);
}

const predicates = {
  oeq: (a, b) => a === b,
  oge: (a, b) => a >= b,
  ogt: (a, b) => a > b,
  olt: (a, b) => a < b,
  uge: (a, b) => !(a < b),
  ule: (a, b) => !(a > b),
  eq: (a, b) => a === b,
  sgt: (a, b) => a > b,
  slt: (a, b) => a < b,
};

const zero = (width) => width ? Array(width).fill(0) : 0;
const compare = (predicate, a, b) => lanes(predicates[predicate], a, b);
const select = (condition, yes, no) => lanes((c, a, b) => c ? a : b, condition, yes, no);
const shuffle = (a, b, indices) => indices.map((index) => index < a.length ? a[index] : b[index - a.length]);
const insert = (value, lane, index) => {
  const vector = [...value];
  vector[index] = lane;
  return vector;
};

export const constantBuffer = (view) => ({ view, byteOffset: 0 });
const offset = (pointer, bytes) => ({ view: pointer.view, byteOffset: pointer.byteOffset + bytes });

function load(type, { view, byteOffset }) {
  const vector = /^<(\d+) x (\w+)>$/.exec(type);
  if (vector) {
    const stride = vector[2] === "half" ? 2 : 4;
    return Array.from({ length: Number(vector[1]) }, (_, i) =>
      load(vector[2], { view, byteOffset: byteOffset + i * stride }),
    );
  }
  if (type === "float") return view.getFloat32(byteOffset, true);
  if (type === "half") return fromHalf(view.getUint16(byteOffset, true));
  if (type === "i8") return view.getUint8(byteOffset);
  throw new Error(`Unsupported AIR load of ${type}`);
}

const min = (a, b) => Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b);
const max = (a, b) => Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.max(a, b);
const saturate = (value) => min(max(value, 0), 1);
const simple = {
  fmax: max,
  fmin: min,
  fabs: Math.abs,
  saturate,
  sqrt: Math.sqrt,
  rsqrt: (value) => 1 / Math.sqrt(value),
  log2: Math.log2,
  clamp: (value, low, high) => min(max(value, low), high),
  mix: (a, b, weight) => a + (b - a) * weight,
  fma: (a, b, c) => a * b + c,
};

export const discarded = Symbol("AIR fragment discarded");

export function createAirRuntime({ sample, derivative }) {
  function air(symbol, ...args) {
    const [opcode, precision] = symbol.split(".");
    if (opcode === "any") return args[0].some(Boolean);
    if (opcode === "sample_texture_2d") return sample(...args);
    if (opcode === "fwidth") return (precision === "f16" ? roundToHalf : Math.fround)(derivative(args[0]));
    if (opcode === "get_width_texture_2d") return args[0].width;
    if (opcode === "get_height_texture_2d") return args[0].height;
    if (opcode === "discard_fragment") throw discarded;
    if (opcode === "abs") return Math.abs(args[0]) | 0;
    if (opcode === "convert") {
      const destination = symbol.split(".")[2];
      if (destination === "i1") return args[0] !== 0;
      const type = destination.endsWith("f16") ? "half" : destination.endsWith("f32") ? "float" : "i32";
      return lanes((value) => convert(type, value), args[0]);
    }
    const type = precision?.endsWith("f16") ? "half" : "float";
    if (opcode === "dot") {
      const [a, b] = args;
      // The native half dot starts with a rounded product and contracts each
      // remaining lane into a half-precision multiply-add in channel order.
      if (type === "half") return a.reduce((sum, value, index) => roundToHalf(sum + value * b[index]), 0);
      return convert(type, a.reduce((sum, value, index) => sum + value * b[index], 0));
    }
    if (opcode === "mix" && type === "half") {
      return lanes((a, b, weight) => roundToHalf(roundToHalf(a * (1 - weight)) + b * weight), ...args);
    }
    const op = simple[opcode.replace(/^fast_/, "")];
    if (op) return lanes((...values) => convert(type, op(...values)), ...args);
    throw new Error(`Unsupported AIR intrinsic ${symbol}`);
  }

  return { air, binary, compare, convert, fromHalf, insert, load, offset, select, shuffle, unary, zero };
}
