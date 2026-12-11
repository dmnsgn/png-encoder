import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { crc32, inflateSync } from "node:zlib";

import encodePng from "../index.js";

// A PNG reader independent of the encoder: zlib's inflate and CRC, and every
// filter type undone.
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * @typedef {object} Chunk
 * @property {string} type
 * @property {Uint8Array} data
 */

/**
 * @typedef {object} DecodedPng
 * @property {Chunk[]} chunks
 * @property {number} width
 * @property {number} height
 * @property {number} depth
 * @property {number} colorType
 * @property {Uint8Array} bytes Samples as big-endian bytes, the way PNG stores
 *   them.
 */

/**
 * @param {Uint8Array} bytes
 * @returns {Chunk[]}
 */
function parseChunks(bytes) {
  assert.deepEqual([...bytes.subarray(0, 8)], SIGNATURE);
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const chunks = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = view.getUint32(offset);
    const typeAndData = bytes.subarray(offset + 4, offset + 8 + length);
    assert.equal(view.getUint32(offset + 8 + length), crc32(typeAndData));
    chunks.push({
      type: new TextDecoder().decode(typeAndData.subarray(0, 4)),
      data: typeAndData.subarray(4),
    });
    offset += 12 + length;
  }
  return chunks;
}

/**
 * @param {number} a
 * @param {number} b
 * @param {number} c
 * @returns {number}
 */
function getPaethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/**
 * @param {Blob} blob
 * @returns {Promise<DecodedPng>}
 */
async function decodePng(blob) {
  assert.equal(blob.type, "image/png");
  const chunks = parseChunks(new Uint8Array(await blob.arrayBuffer()));
  const header = new DataView(chunks[0].data.buffer, chunks[0].data.byteOffset);
  const width = header.getUint32(0);
  const height = header.getUint32(4);
  const depth = chunks[0].data[8];
  const colorType = chunks[0].data[9];

  const raw = inflateSync(
    Buffer.concat(
      chunks.filter(({ type }) => type === "IDAT").map(({ data }) => data),
    ),
  );
  const bpp = (4 * depth) / 8;
  const stride = width * bpp;
  assert.equal(raw.length, height * (stride + 1));

  const bytes = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const at = y * stride + i;
      const a = i >= bpp ? bytes[at - bpp] : 0;
      const b = y > 0 ? bytes[at - stride] : 0;
      const c = y > 0 && i >= bpp ? bytes[at - stride - bpp] : 0;
      const predictor = [0, a, b, (a + b) >> 1, getPaethPredictor(a, b, c)][
        filter
      ];
      bytes[at] = (raw[y * (stride + 1) + 1 + i] + predictor) & 0xff;
    }
  }

  return { chunks, width, height, depth, colorType, bytes };
}

/**
 * A full diff of large arrays takes minutes: the first differing index is
 * enough.
 *
 * @param {ArrayLike<number>} actual
 * @param {ArrayLike<number>} expected
 * @returns {number} -1 when equal.
 */
function getFirstDifference(actual, expected) {
  const length = Math.max(actual.length, expected.length);
  for (let i = 0; i < length; i++) {
    if (actual[i] !== expected[i]) return i;
  }
  return -1;
}

/**
 * @param {ArrayLike<number>} samples 16-bit values.
 * @returns {Uint8Array}
 */
function toBigEndian(samples) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) view.setUint16(2 * i, samples[i]);
  return bytes;
}

// Edges, smooth ramps and noise, so every Paeth branch is taken.
function getSamples(length, max) {
  return Array.from({ length }, (_, i) =>
    i % 7 === 0
      ? (i * 2_654_435_761) % (max + 1)
      : Math.floor((i / length) * max),
  );
}

describe("encodePng", () => {
  const width = 37;
  const height = 23;
  const length = width * height * 4;

  for (const ArrayType of [Uint8Array, Uint8ClampedArray]) {
    test(`writes ${ArrayType.name} as 8-bit RGBA`, async () => {
      const data = new ArrayType(getSamples(length, 255));
      const png = await decodePng(await encodePng({ data, width, height }));
      assert.equal(png.width, width);
      assert.equal(png.height, height);
      assert.equal(png.depth, 8);
      assert.equal(png.colorType, 6);
      assert.equal(getFirstDifference(png.bytes, new Uint8Array(data)), -1);
    });
  }

  test("writes Uint16Array as 16-bit RGBA", async () => {
    const data = new Uint16Array(getSamples(length, 65_535));
    const png = await decodePng(await encodePng({ data, width, height }));
    assert.equal(png.depth, 16);
    assert.equal(getFirstDifference(png.bytes, toBigEndian(data)), -1);
  });

  test("writes Float16Array as 16-bit RGBA, clamped to 0–1", async () => {
    const values = [NaN, -1, 0, 0.25, 0.5, 1, 2, Infinity];
    const data = new Float16Array(
      Array.from({ length }, (_, i) => values[i % values.length]),
    );
    const png = await decodePng(await encodePng({ data, width, height }));
    assert.equal(png.depth, 16);
    assert.equal(
      getFirstDifference(
        png.bytes,
        toBigEndian(
          Array.from(data, (value) =>
            Number.isNaN(value)
              ? 0
              : Math.round(Math.min(Math.max(value, 0), 1) * 65_535),
          ),
        ),
      ),
      -1,
    );
  });

  test("filters and compresses images larger than a block", async () => {
    // Over 1 MiB of scanlines, so they span blocks.
    const data = new Uint16Array(getSamples(400 * 400 * 4, 65_535));
    const png = await decodePng(
      await encodePng({ data, width: 400, height: 400 }),
    );
    assert.equal(getFirstDifference(png.bytes, toBigEndian(data)), -1);
  });

  test("filters rows longer than a block, one per block", async () => {
    const data = new Uint16Array(getSamples(140_000 * 2 * 4, 65_535));
    const png = await decodePng(
      await encodePng({ data, width: 140_000, height: 2 }),
    );
    assert.equal(getFirstDifference(png.bytes, toBigEndian(data)), -1);
  });

  test("writes a 1x1 image", async () => {
    const data = new Uint8Array([1, 2, 3, 4]);
    const png = await decodePng(await encodePng({ data, width: 1, height: 1 }));
    assert.equal(getFirstDifference(png.bytes, data), -1);
  });

  describe("color space", () => {
    const data = new Uint16Array(4);

    test("writes sRGB with gAMA by default", async () => {
      const { chunks } = await decodePng(
        await encodePng({ data, width: 1, height: 1 }),
      );
      assert.deepEqual(
        chunks.map(({ type }) => type),
        ["IHDR", "sRGB", "gAMA", "IDAT", "IEND"],
      );
      assert.deepEqual([...chunks[1].data], [0]);
      assert.equal(
        new DataView(
          chunks[2].data.buffer,
          chunks[2].data.byteOffset,
        ).getUint32(0),
        45_455,
      );
    });

    // PNG 3 §11.3.2.6 gives the P3, PQ and HLG ones as examples.
    for (const [colorSpace, cicp] of [
      ["srgb-linear", [1, 8, 0, 1]],
      ["display-p3", [12, 13, 0, 1]],
      ["display-p3-linear", [12, 8, 0, 1]],
      ["rec2100-pq", [9, 16, 0, 1]],
      ["rec2100-hlg", [9, 18, 0, 1]],
    ]) {
      test(`writes ${colorSpace} as cICP ${cicp}`, async () => {
        const { chunks } = await decodePng(
          await encodePng({ data, width: 1, height: 1, colorSpace }),
        );
        assert.deepEqual(
          chunks.map(({ type }) => type),
          ["IHDR", "cICP", "IDAT", "IEND"],
        );
        assert.deepEqual([...chunks[1].data], cicp);
      });
    }
  });

  describe("rejects", () => {
    const SIZE_ERROR = { name: "RangeError", message: /width and height/ };
    const LENGTH_ERROR = { name: "RangeError", message: /samples/ };
    const COLOR_SPACE_ERROR = { name: "RangeError", message: /color space/ };

    for (const [name, pixels, error] of [
      [
        "fractional sizes",
        { data: new Uint8Array(12), width: 1.5, height: 2 },
        SIZE_ERROR,
      ],
      [
        "empty images",
        { data: new Uint8Array(0), width: 0, height: 0 },
        SIZE_ERROR,
      ],
      [
        "negative sizes",
        { data: new Uint8Array(4), width: -1, height: -1 },
        SIZE_ERROR,
      ],
      [
        "sizes over 2^31 - 1",
        { data: new Uint8Array(4), width: 2 ** 31, height: 1 },
        SIZE_ERROR,
      ],
      [
        "a sample count not matching the size",
        { data: new Uint8Array(3), width: 1, height: 1 },
        LENGTH_ERROR,
      ],
      [
        "unknown color spaces",
        { data: new Uint8Array(4), width: 1, height: 1, colorSpace: "rec2020" },
        COLOR_SPACE_ERROR,
      ],
      [
        "other arrays",
        { data: new Int8Array(4), width: 1, height: 1 },
        { name: "TypeError", message: /pixel data/ },
      ],
    ]) {
      test(name, async () => {
        await assert.rejects(encodePng(pixels), error);
      });
    }

    test("data detached while encoding", async () => {
      const data = new Uint16Array(400 * 400 * 4);
      const promise = encodePng({ data, width: 400, height: 400 });
      structuredClone(data.buffer, { transfer: [data.buffer] });
      await assert.rejects(promise, TypeError);
    });
  });
});
