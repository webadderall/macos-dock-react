const nativeHalf = (Math as Math & { f16round?: (value: number) => number }).f16round;

export function roundToHalf(value: number): number {
  if (nativeHalf) return nativeHalf(value);
  if (!Number.isFinite(value) || value === 0) return value;
  const magnitude = Math.abs(value);
  if (magnitude >= 65520) return Math.sign(value) * Infinity;
  const step = 2 ** (Math.max(-14, Math.floor(Math.log2(magnitude))) - 10);
  const units = magnitude / step;
  const floor = Math.floor(units);
  const midpoint = units - floor;
  const rounded = midpoint > 0.5 || (midpoint === 0.5 && floor % 2 === 1) ? floor + 1 : floor;
  return Math.sign(value) * rounded * step;
}

function mirror(value: number, low: number, high: number) {
  const folded = low + Math.abs(value - low);
  return Math.max(low, high - Math.abs(folded - high));
}

// The traced Core Animation pass crops the desktop with a half-rate linear
// sample and mirrors the resulting shelf input across its interior bounds.
// This profile covers the archived 31-point bottom Dock at 1× and 2×.
export function prepareDockBackdropLevelZero(
  frame: Uint8ClampedArray, frameWidth: number, frameHeight: number, shelf?: DockGlassBounds,
) {
  const scale = frameWidth / 1470;
  if ((scale !== 1 && scale !== 2) || frameHeight !== 956 * scale ||
      frame.length !== frameWidth * frameHeight * 4) {
    throw new Error("The frame does not match the traced Dock glass viewport.");
  }
  const width = 704 * scale;
  const height = 64;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const originX = scale === 1 ? 32 : 68;
  const originY = -4 * scale;
  const left = (shelf?.left ?? 38) * scale;
  const right = (shelf ? (shelf.left + shelf.width) * scale : frameWidth - left) - 2;
  const top = scale === 1 ? 42 : 88;
  const rowBytes = 4 * frameWidth;
  for (let y = 0; y < height; y++) {
    const row = (frameHeight - 1 - mirror(originY + 2 * y, 0, top)) * rowBytes;
    for (let x = 0; x < width; x++) {
      const source = row + 4 * mirror(originX + 2 * x, left, right);
      const target = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel++) {
        const index = source + channel;
        const sum = frame[index] + frame[index + 4] + frame[index - rowBytes] + frame[index - rowBytes + 4];
        pixels[target + channel] = roundToHalf(sum / 1020) * 255;
      }
    }
  }
  return { pixels, width, height, cropLeft: Math.ceil((left - originX) / 2), cropRight: Math.floor((right - originX) / 2) };
}

// The copy-and-mip kernel averages four half channels in bottom-row-first
// order, then applies three half-precision fused multiply-adds.
export function prepareDockBackdropLevelOne(levelZero: ReturnType<typeof prepareDockBackdropLevelZero>) {
  const { pixels: base, width: baseWidth, height: baseHeight, cropLeft: left, cropRight: right } = levelZero;
  const width = baseWidth / 2;
  const height = baseHeight / 2;
  const retina = baseWidth === 1408;
  const bottom = retina ? 4 : 2;
  const top = retina ? 48 : 23;
  const halo = 2;
  const averageStride = (width + halo * 2) * 4;
  const averages = new Float32Array((height + halo * 2) * averageStride);
  const normalized = Float32Array.from({ length: 256 }, (_, channel) => roundToHalf(channel / 255));
  for (let y = -halo; y < height + halo; y++) {
    const lowRow = mirror(2 * y, bottom, top) * baseWidth * 4;
    const highRow = mirror(2 * y + 1, bottom, top) * baseWidth * 4;
    for (let x = -halo; x < width + halo; x++) {
      const west = 4 * mirror(2 * x, left, right);
      const east = 4 * mirror(2 * x + 1, left, right);
      const destination = (y + halo) * averageStride + (x + halo) * 4;
      for (let channel = 0; channel < 4; channel++) {
        let sum = roundToHalf(normalized[base[highRow + west + channel]] + normalized[base[highRow + east + channel]]);
        sum = roundToHalf(sum + normalized[base[lowRow + east + channel]]);
        sum = roundToHalf(sum + normalized[base[lowRow + west + channel]]);
        averages[destination + channel] = roundToHalf(sum * 0.25);
      }
    }
  }

  function sumGroup(center: number, first: number, second: number, third: number, fourth: number) {
    let sum = roundToHalf(averages[center + first] + averages[center + second]);
    sum = roundToHalf(sum + averages[center + third]);
    return roundToHalf(sum + averages[center + fourth]);
  }

  // Binary16 coefficients 0x2ec0, 0x2cef, 0x2dc6, and 0x2b36.
  const centerWeight = 1728 / 16384;
  const diagonalWeight = 1263 / 16384;
  const nearWeight = 1478 / 16384;
  const farWeight = 1846 / 32768;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const first = (y + halo) * averageStride + (x + halo) * 4;
      const destination = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel++) {
        const center = first + channel;
        const diagonal = sumGroup(center, 4 - averageStride, -4 - averageStride, averageStride - 4, averageStride + 4);
        const near = sumGroup(center, -4, -averageStride, 4, averageStride);
        const far = sumGroup(center, -8, -2 * averageStride, 8, 2 * averageStride);
        let color = roundToHalf(averages[center] * centerWeight);
        color = roundToHalf(color + diagonal * diagonalWeight);
        color = roundToHalf(color + near * nearWeight);
        color = roundToHalf(color + far * farWeight);
        pixels[destination + channel] = color * 255;
      }
    }
  }
  return { pixels, width, height };
}
import type { DockGlassBounds } from "./dockLayout.ts";
