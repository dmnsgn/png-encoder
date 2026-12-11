/**
 * @typedef {"srgb"
 *   | "srgb-linear"
 *   | "display-p3"
 *   | "display-p3-linear"
 *   | "rec2100-pq"
 *   | "rec2100-hlg"} ImageColorSpace
 *   Color space of encoded pixels: a canvas `PredefinedColorSpace`, or a CSS
 *   Color HDR `color()` name.
 */

/**
 * @typedef {object} ImagePixels `ImageData`'s fields, plus `Uint16Array` data
 *   and the Rec. 2100 color spaces: an `ImageData` is one. RGBA, top row
 *   first.
 * @property {Uint8Array | Uint8ClampedArray | Uint16Array | Float16Array} data
 *   Straight alpha, with the color space's transfer function applied. The array
 *   type sets the bit depth. `Float16Array` values are clamped to 0–1.
 * @property {number} width
 * @property {number} height
 * @property {ImageColorSpace} [colorSpace="srgb"]
 */

export {};
