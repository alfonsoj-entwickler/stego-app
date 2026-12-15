// LSB (Least Significant Bit) steganography — pure, client-side, Canvas API based.

import { generatePixelOrder } from "./prng";

export type LSBChannels = "R" | "G" | "B" | "A" | "RGB" | "RGBA";

export interface LSBConfig {
  bitDepth: number; // 1-3, least significant bits used per channel
  channels: LSBChannels; // participating channels
  seed?: number; // optional, pseudo-random pixel order
}

export interface LSBCapacity {
  maxMessageBytes: number; // available capacity for the message (length prefix already discounted)
  totalBitsAvailable: number; // width * height * channelsCount * bitDepth
}

export interface LSBEncodeResult {
  blob: Blob; // resulting PNG image
  dataUrl: string; // for immediate preview in the "Result" panel
}

const LENGTH_PREFIX_BITS = 32;

const CHANNEL_INDEX: Record<string, number> = {
  R: 0,
  G: 1,
  B: 2,
  A: 3,
};

export function getChannelIndices(channels: LSBChannels): number[] {
  return channels.split("").map((c) => CHANNEL_INDEX[c]);
}

export function calculateLSBCapacity(
  width: number,
  height: number,
  config: LSBConfig,
): LSBCapacity {
  const channelsCount = getChannelIndices(config.channels).length;
  const totalBitsAvailable = width * height * channelsCount * config.bitDepth;
  const availableBitsForMessage = Math.max(
    0,
    totalBitsAvailable - LENGTH_PREFIX_BITS,
  );
  const maxMessageBytes = Math.floor(availableBitsForMessage / 8);

  return { maxMessageBytes, totalBitsAvailable };
}

function numberToBits(value: number, bitCount: number): number[] {
  const bits: number[] = [];
  for (let i = bitCount - 1; i >= 0; i--) {
    bits.push((value >>> i) & 1);
  }
  return bits;
}

function bitsToNumber(bits: number[]): number {
  return bits.reduce((acc, bit) => (acc << 1) | bit, 0) >>> 0;
}

function bytesToBits(bytes: Uint8Array): number[] {
  const bits: number[] = [];
  for (const byte of bytes) {
    bits.push(...numberToBits(byte, 8));
  }
  return bits;
}

function bitsToBytes(bits: number[]): Uint8Array {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = bitsToNumber(bits.slice(i * 8, i * 8 + 8));
  }
  return bytes;
}

interface BitTarget {
  dataIndex: number;
  bitIndexInByte: number;
}

// Maps a sequential bit position `p` of the embedded stream to a concrete
// (pixel, channel, bit) location, given the pixel traversal order, the
// selected channels, and the bit depth. Encode and decode both go through
// this same mapping, so the 32-bit length prefix and the message bits that
// follow it stay perfectly aligned even when a pixel/channel slot is only
// partially used.
function bitPositionToTarget(
  pixelOrder: number[],
  channelIndices: number[],
  bitDepth: number,
  p: number,
): BitTarget {
  const channelsCount = channelIndices.length;
  const slot = Math.floor(p / bitDepth);
  const bitWithinSlot = p % bitDepth; // 0 = most significant bit of the slot

  const pixelSlot = Math.floor(slot / channelsCount);
  const channelSlot = slot % channelsCount;

  if (pixelSlot >= pixelOrder.length) {
    throw new Error("Message exceeds the image capacity");
  }

  const pixelIndex = pixelOrder[pixelSlot];
  const channelOffset = channelIndices[channelSlot];
  const dataIndex = pixelIndex * 4 + channelOffset;
  const bitIndexInByte = bitDepth - 1 - bitWithinSlot;

  return { dataIndex, bitIndexInByte };
}

function writeBit(
  data: Uint8ClampedArray,
  target: BitTarget,
  bitValue: number,
): void {
  const mask = 1 << target.bitIndexInByte;
  if (bitValue) {
    data[target.dataIndex] |= mask;
  } else {
    data[target.dataIndex] &= ~mask;
  }
}

function readBit(data: Uint8ClampedArray, target: BitTarget): number {
  const mask = 1 << target.bitIndexInByte;
  return (data[target.dataIndex] & mask) ? 1 : 0;
}

// Decodes a data URL (as produced by canvas.toDataURL) into a Blob,
// synchronously — avoids the async canvas.toBlob callback so encodeLSB can
// keep the synchronous signature declared in the spec's data model.
function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(",");
  const mimeMatch = header.match(/data:(.*);base64/);
  const mime = mimeMatch ? mimeMatch[1] : "image/png";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function encodeLSB(
  canvas: HTMLCanvasElement,
  message: string,
  config: LSBConfig,
): LSBEncodeResult {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not get 2D context from canvas");
  }

  const { width, height } = canvas;
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  const messageBytes = new TextEncoder().encode(message);
  const capacity = calculateLSBCapacity(width, height, config);

  if (messageBytes.length > capacity.maxMessageBytes) {
    throw new Error(
      `Message exceeds the image capacity (${messageBytes.length} > ${capacity.maxMessageBytes} bytes)`,
    );
  }

  const bits = [
    ...numberToBits(messageBytes.length, 32),
    ...bytesToBits(messageBytes),
  ];

  const channelIndices = getChannelIndices(config.channels);
  const pixelOrder = generatePixelOrder(width * height, config.seed);

  for (let p = 0; p < bits.length; p++) {
    const target = bitPositionToTarget(
      pixelOrder,
      channelIndices,
      config.bitDepth,
      p,
    );
    writeBit(data, target, bits[p]);
  }

  ctx.putImageData(imageData, 0, 0);

  const dataUrl = canvas.toDataURL("image/png");
  const blob = dataUrlToBlob(dataUrl);

  return { blob, dataUrl };
}

export function decodeLSB(canvas: HTMLCanvasElement, config: LSBConfig): string {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not get 2D context from canvas");
  }

  const { width, height } = canvas;
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  const channelIndices = getChannelIndices(config.channels);
  const pixelOrder = generatePixelOrder(width * height, config.seed);
  const capacity = calculateLSBCapacity(width, height, config);

  const readBitsRange = (start: number, count: number): number[] => {
    const bits: number[] = [];
    for (let i = 0; i < count; i++) {
      const target = bitPositionToTarget(
        pixelOrder,
        channelIndices,
        config.bitDepth,
        start + i,
      );
      bits.push(readBit(data, target));
    }
    return bits;
  };

  const lengthBits = readBitsRange(0, LENGTH_PREFIX_BITS);
  const messageLength = bitsToNumber(lengthBits);

  if (messageLength <= 0 || messageLength > capacity.maxMessageBytes) {
    throw new Error("No valid message was found with these parameters");
  }

  const messageBits = readBitsRange(LENGTH_PREFIX_BITS, messageLength * 8);
  const messageBytes = bitsToBytes(messageBits);

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(messageBytes);
  } catch {
    throw new Error("No valid message was found with these parameters");
  }
}
