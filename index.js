/** @module pngEncoder */

/**
 * Blob parts must be backed by an `ArrayBuffer`.
 *
 * @private
 * @typedef {Uint8Array<ArrayBuffer>} Bytes
 */

const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const COLOR_TYPE_RGBA = 6;
const FILTER_PAETH = 4;
const SRGB_INTENT_PERCEPTUAL = 0;
// 1/2.2 × 100000: the only gAMA value PNG allows next to an sRGB chunk.
const SRGB_GAMMA = 45_455;

// PNG four-byte unsigned integers, like chunk lengths and dimensions.
const MAX_PNG_INTEGER = 2 ** 31 - 1;

// Rows are filtered and compressed by blocks of about this many bytes.
const BLOCK_SIZE = 2 ** 20;

// ITU-T H.273 code points: primaries, transfer, matrix (0: RGB), full range.
const CICP = {
  "srgb-linear": [1, 8, 0, 1],
  "display-p3": [12, 13, 0, 1],
  "display-p3-linear": [12, 8, 0, 1],
  "rec2100-pq": [9, 16, 0, 1],
  "rec2100-hlg": [9, 18, 0, 1],
};

const TEXT_ENCODER = new TextEncoder();

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

/**
 * @private
 * @param {Uint8Array[]} parts
 * @returns {number}
 */
function getCrc(parts) {
  let crc = 0xff_ff_ff_ff;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      crc = CRC_TABLE[(crc ^ part[i]) & 0xff] ^ (crc >>> 8);
    }
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

/**
 * @private
 * @param {number} value
 * @returns {Bytes}
 */
function toUint32Bytes(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

/**
 * Length and type, data, then CRC: as Blob parts, so the data isn't
 * concatenated.
 *
 * @private
 * @param {string} type
 * @param {Bytes[]} [parts=[]] Data, in parts.
 * @returns {Bytes[]}
 */
function createChunk(type, parts = []) {
  let length = 0;
  for (const part of parts) length += part.length;

  const head = new Uint8Array(8);
  new DataView(head.buffer).setUint32(0, length);
  TEXT_ENCODER.encodeInto(type, head.subarray(4));

  return [head, ...parts, toUint32Bytes(getCrc([head.subarray(4), ...parts]))];
}

/**
 * SRGB with gAMA for decoders that don't read sRGB, as PNG recommends. cICP
 * otherwise.
 *
 * @private
 * @param {import("./types.js").ImageColorSpace} colorSpace
 * @returns {Bytes[]}
 */
function createColorChunks(colorSpace) {
  if (colorSpace !== "srgb") {
    return createChunk("cICP", [new Uint8Array(CICP[colorSpace])]);
  }
  return [
    ...createChunk("sRGB", [new Uint8Array([SRGB_INTENT_PERCEPTUAL])]),
    ...createChunk("gAMA", [toUint32Bytes(SRGB_GAMMA)]),
  ];
}

/**
 * As few IDAT chunks as the chunk length limit allows.
 *
 * @private
 * @param {Bytes[]} compressed
 * @returns {Bytes[]}
 */
function createDataChunks(compressed) {
  const chunks = [];
  let parts = [];
  let length = 0;
  for (const part of compressed) {
    if (parts.length > 0 && length + part.length > MAX_PNG_INTEGER) {
      chunks.push(createChunk("IDAT", parts));
      parts = [];
      length = 0;
    }
    parts.push(part);
    length += part.length;
  }
  chunks.push(createChunk("IDAT", parts));
  return chunks.flat();
}

/**
 * Float16Array is recent: not every browser defines it.
 *
 * @private
 * @param {ArrayBufferView} data
 * @returns {boolean}
 */
function isFloat16Array(data) {
  return typeof Float16Array !== "undefined" && data instanceof Float16Array;
}

/**
 * @private
 * @param {number} value
 * @returns {boolean}
 */
function isDimension(value) {
  return Number.isInteger(value) && value > 0 && value <= MAX_PNG_INTEGER;
}

/**
 * @private
 * @param {Uint8Array | Uint8ClampedArray | Uint16Array | Float16Array} data
 * @returns {number}
 */
function getBytesPerSample(data) {
  if (data instanceof Uint16Array || isFloat16Array(data)) return 2;
  if (data instanceof Uint8Array || data instanceof Uint8ClampedArray) return 1;
  throw new TypeError(
    "png-encoder: pixel data must be a Uint8Array, Uint8ClampedArray, Uint16Array or Float16Array.",
  );
}

/**
 * @private
 * @param {number} left
 * @param {number} up
 * @param {number} upLeft
 * @returns {number}
 */
function getPaethPredictor(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

/**
 * PNG samples are big-endian bytes: 8-bit samples are returned as is, 16-bit
 * ones written to `bytes`. Float16 ones are clamped to 0–1, NaN to 0.
 *
 * @private
 * @param {Uint8Array | Uint8ClampedArray | Uint16Array | Float16Array} samples
 * @param {Uint8Array} bytes
 * @returns {Uint8Array | Uint8ClampedArray}
 */
function toBigEndianBytes(samples, bytes) {
  if (samples instanceof Uint8Array || samples instanceof Uint8ClampedArray) {
    return samples;
  }
  if (samples instanceof Uint16Array) {
    for (let i = 0; i < samples.length; i++) {
      bytes[2 * i] = samples[i] >> 8;
      bytes[2 * i + 1] = samples[i] & 0xff;
    }
    return bytes;
  }
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.round(Math.min(Math.max(samples[i], 0), 1) * 65_535);
    bytes[2 * i] = sample >> 8;
    bytes[2 * i + 1] = sample & 0xff;
  }
  return bytes;
}

/**
 * @private
 * @param {Uint8Array} filtered
 * @param {Uint8Array | Uint8ClampedArray} row
 * @param {Uint8Array | Uint8ClampedArray} previousRow
 * @param {number} bytesPerPixel
 */
function filterPaeth(filtered, row, previousRow, bytesPerPixel) {
  // No pixel on the left: Paeth predicts the byte above.
  for (let i = 0; i < bytesPerPixel; i++) {
    filtered[i] = row[i] - previousRow[i];
  }
  for (let i = bytesPerPixel; i < row.length; i++) {
    filtered[i] =
      row[i] -
      getPaethPredictor(
        row[i - bytesPerPixel],
        previousRow[i],
        previousRow[i - bytesPerPixel],
      );
  }
}

/**
 * Every row Paeth-filtered, the best single filter on smooth images, in blocks
 * of rows.
 *
 * @private
 * @param {import("./types.js").ImagePixels} pixels
 * @param {number} bytesPerSample
 * @yields {Bytes}
 */
function* getFilteredScanlines({ data, width, height }, bytesPerSample) {
  const samplesPerRow = width * 4;
  const stride = samplesPerRow * bytesPerSample;
  const scanlineLength = stride + 1;
  const bytesPerPixel = 4 * bytesPerSample;
  const rowsPerBlock = Math.max(1, Math.floor(BLOCK_SIZE / scanlineLength));
  // 16-bit rows alternate: the previous one is read while the next is written.
  const buffers = [new Uint8Array(stride), new Uint8Array(stride)];
  /** @type {Uint8Array | Uint8ClampedArray} */
  let previous = new Uint8Array(stride);

  for (let first = 0; first < height; first += rowsPerBlock) {
    const last = Math.min(first + rowsPerBlock, height);
    // A new block each time: the compressor may still hold the previous one.
    const block = new Uint8Array((last - first) * scanlineLength);

    for (let y = first; y < last; y++) {
      const offset = y * samplesPerRow;
      const row = toBigEndianBytes(
        data.subarray(offset, offset + samplesPerRow),
        buffers[y & 1],
      );

      const start = (y - first) * scanlineLength;
      block[start] = FILTER_PAETH;
      filterPaeth(
        block.subarray(start + 1, start + scanlineLength),
        row,
        previous,
        bytesPerPixel,
      );
      previous = row;
    }

    yield block;
  }
}

/**
 * @private
 * @param {ReadableStream<Bytes>} readable
 * @returns {Promise<Bytes[]>}
 */
async function readChunks(readable) {
  const reader = readable.getReader();
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return chunks;
    chunks.push(value);
  }
}

/**
 * Abort on error, so the readable side errors too instead of hanging.
 *
 * @private
 * @param {WritableStream<Bytes>} writable
 * @param {Iterable<Bytes>} blocks
 */
async function writeBlocks(writable, blocks) {
  const writer = writable.getWriter();
  try {
    for (const block of blocks) await writer.write(block);
    await writer.close();
  } catch (error) {
    await writer.abort(error);
    throw error;
  }
}

/**
 * Zlib format, as PNG requires. Blocks are compressed as they come, so the
 * whole filtered image is never held.
 *
 * @private
 * @param {Iterable<Bytes>} blocks
 * @returns {Promise<Bytes[]>}
 */
async function deflate(blocks) {
  const { readable, writable } = new CompressionStream("deflate");
  const [chunks] = await Promise.all([
    readChunks(readable),
    writeBlocks(writable, blocks),
  ]);
  return chunks;
}

/**
 * Encode pixels as an RGBA PNG, 8 or 16-bit from the `data` array type, tagged
 * with their color space in an `sRGB` or `cICP` chunk.
 *
 * `data` is read until the promise settles: don't modify it before.
 *
 * @param {import("./types.js").ImagePixels} pixels
 * @returns {Promise<Blob>}
 * @alias module:pngEncoder
 */
async function encodePng(pixels) {
  const { data, width, height, colorSpace = "srgb" } = pixels;

  if (!isDimension(width) || !isDimension(height)) {
    throw new RangeError(
      `png-encoder: width and height must be integers from 1 to ${MAX_PNG_INTEGER}, got ${width}x${height}.`,
    );
  }
  if (data.length !== width * height * 4) {
    throw new RangeError(
      `png-encoder: expected ${width * height * 4} samples for ${width}x${height} RGBA, got ${data.length}.`,
    );
  }
  if (colorSpace !== "srgb" && !Object.hasOwn(CICP, colorSpace)) {
    throw new RangeError(
      `png-encoder: unsupported color space "${colorSpace}".`,
    );
  }

  const bytesPerSample = getBytesPerSample(data);
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = bytesPerSample * 8;
  header[9] = COLOR_TYPE_RGBA;

  const compressed = await deflate(
    getFilteredScanlines(pixels, bytesPerSample),
  );

  return new Blob(
    [
      SIGNATURE,
      ...createChunk("IHDR", [header]),
      ...createColorChunks(colorSpace),
      ...createDataChunks(compressed),
      ...createChunk("IEND"),
    ],
    { type: "image/png" },
  );
}

export default encodePng;

export * from "./types.js";
