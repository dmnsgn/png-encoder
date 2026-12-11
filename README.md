# png-encoder

[![npm version](https://img.shields.io/npm/v/png-encoder)](https://www.npmjs.com/package/png-encoder)
[![stability-stable](https://img.shields.io/badge/stability-stable-green.svg)](https://www.npmjs.com/package/png-encoder)
[![npm minzipped size](https://img.shields.io/bundlephobia/minzip/png-encoder)](https://bundlephobia.com/package/png-encoder)
[![dependencies](https://img.shields.io/librariesio/release/npm/png-encoder)](https://github.com/dmnsgn/png-encoder/blob/main/package.json)
[![types](https://img.shields.io/npm/types/png-encoder)](https://github.com/microsoft/TypeScript)
[![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-fa6673.svg)](https://conventionalcommits.org)
[![styled with prettier](https://img.shields.io/badge/styled_with-Prettier-f8bc45.svg?logo=prettier)](https://github.com/prettier/prettier)
[![linted with eslint](https://img.shields.io/badge/linted_with-ES_Lint-4B32C3.svg?logo=eslint)](https://github.com/eslint/eslint)
[![license](https://img.shields.io/github/license/dmnsgn/png-encoder)](https://github.com/dmnsgn/png-encoder/blob/main/LICENSE.md)

Encode pixels to PNG with their color space: 8 or 16-bit, SDR or HDR, streamed through the native `CompressionStream`.

[![paypal](https://img.shields.io/badge/donate-paypal-informational?logo=paypal)](https://paypal.me/dmnsgn)
[![coinbase](https://img.shields.io/badge/donate-coinbase-informational?logo=coinbase)](https://commerce.coinbase.com/checkout/56cbdf28-e323-48d8-9c98-7019e72c97f3)
[![twitter](https://img.shields.io/twitter/follow/dmnsgn?style=social)](https://twitter.com/dmnsgn)
[![bluesky](https://img.shields.io/badge/-blue?logo=bluesky&label=Follow%20%40dmnsgn.me&style=social)](https://bsky.app/profile/dmnsgn.me)

[![png-encoder screenshot](https://raw.githubusercontent.com/dmnsgn/png-encoder/main/screenshot.png)](https://dmnsgn.github.io/png-encoder/)

## Installation

```bash
npm install png-encoder
```

## Features

- **Color spaces, SDR and HDR**: sRGB, Display P3, their linear variants, and Rec. 2100 PQ and HLG, tagged with an `sRGB` or `cICP` chunk.
- **8 and 16-bit RGBA**, straight alpha: from `Uint8Array`, `Uint8ClampedArray`, `Uint16Array` or `Float16Array`. An `ImageData` works as is.
- **No bundled deflate**: the platform compresses, through `CompressionStream`.
- **Low memory**: rows are filtered and compressed block by block, never held whole.
- **Zero dependencies**: browsers, workers and Node.

## Usage

```js
import encodePng from "png-encoder";

// 8-bit sRGB from a canvas
const blob = await encodePng(context.getImageData(0, 0, width, height));

// 16-bit HDR from WebGPU: a compute shader writes PQ-encoded RGBA to a storage
// buffer, two samples per u32, then copied to readBuffer:
// output[i] = vec2u(pack2x16unorm(color.rg), pack2x16unorm(color.ba));
await readBuffer.mapAsync(GPUMapMode.READ);
const hdrBlob = await encodePng({
  data: new Uint16Array(readBuffer.getMappedRange()),
  width,
  height,
  colorSpace: "rec2100-pq",
});
// Only once encoded: data is read until the promise settles.
readBuffer.unmap();
```

## API

<!-- api-start -->

<a name="module_pngEncoder"></a>

## pngEncoder

- [pngEncoder](#module_pngEncoder)
  - [encodePng(pixels)](#exp_module_pngEncoder--encodePng) ⇒ <code>Promise.&lt;Blob&gt;</code> ⏏
    - [~ImageColorSpace](#module_pngEncoder--encodePng..ImageColorSpace) : <code>&quot;srgb&quot;</code> \| <code>&quot;srgb-linear&quot;</code> \| <code>&quot;display-p3&quot;</code> \| <code>&quot;display-p3-linear&quot;</code> \| <code>&quot;rec2100-pq&quot;</code> \| <code>&quot;rec2100-hlg&quot;</code>
    - [~ImagePixels](#module_pngEncoder--encodePng..ImagePixels) : <code>object</code>

<a name="exp_module_pngEncoder--encodePng"></a>

### encodePng(pixels) ⇒ <code>Promise.&lt;Blob&gt;</code> ⏏

Encode pixels as an RGBA PNG: 8-bit from a `Uint8Array` or
`Uint8ClampedArray`, 16-bit from a `Uint16Array` or a `Float16Array`, clamped
to 0–1. The color space is written as an `sRGB` chunk, or a `cICP` one for
the others.

`data` is read until the promise settles: don't modify it before.

**Kind**: Exported function

| Param  | Type                                                                   |
| ------ | ---------------------------------------------------------------------- |
| pixels | [<code>ImagePixels</code>](#module_pngEncoder--encodePng..ImagePixels) |

<a name="module_pngEncoder--encodePng..ImageColorSpace"></a>

#### encodePng~ImageColorSpace : <code>&quot;srgb&quot;</code> \| <code>&quot;srgb-linear&quot;</code> \| <code>&quot;display-p3&quot;</code> \| <code>&quot;display-p3-linear&quot;</code> \| <code>&quot;rec2100-pq&quot;</code> \| <code>&quot;rec2100-hlg&quot;</code>

Color space of encoded pixels: a canvas `PredefinedColorSpace`, or a CSS
Color HDR `color()` name.

**Kind**: inner typedef of [<code>encodePng</code>](#exp_module_pngEncoder--encodePng)
<a name="module_pngEncoder--encodePng..ImagePixels"></a>

#### encodePng~ImagePixels : <code>object</code>

`ImageData`'s fields, plus `Uint16Array` data
and the Rec. 2100 color spaces: an `ImageData` is one. RGBA, top row first.

**Kind**: inner typedef of [<code>encodePng</code>](#exp_module_pngEncoder--encodePng)
**Properties**

| Name         | Type                                                                                                               | Default                       | Description                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| data         | <code>Uint8Array</code> \| <code>Uint8ClampedArray</code> \| <code>Uint16Array</code> \| <code>Float16Array</code> |                               | Straight alpha, with the color space's transfer function applied. The array type sets the bit depth. `Float16Array` values are clamped to 0–1. |
| width        | <code>number</code>                                                                                                |                               |                                                                                                                                                |
| height       | <code>number</code>                                                                                                |                               |                                                                                                                                                |
| [colorSpace] | [<code>ImageColorSpace</code>](#module_pngEncoder--encodePng..ImageColorSpace)                                     | <code>&quot;srgb&quot;</code> |                                                                                                                                                |

<!-- api-end -->

## License

MIT. See [license file](https://github.com/dmnsgn/png-encoder/blob/main/LICENSE.md).
