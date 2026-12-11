import encodePng from "png-encoder";
import { fromHex, toLinear, toP3, utils } from "pex-color";

const main = document.querySelector("main");
const width = 1024;
const height = 64;

// pex-color has no Rec. 2020: from the CSS Color 4 sample code.
const XYZ_TO_REC2020 = [
  [30_757_411 / 17_917_100, -6_372_589 / 17_917_100, -4_539_589 / 17_917_100],
  [-19_765_991 / 29_648_200, 47_925_759 / 29_648_200, 467_509 / 29_648_200],
  [792_561 / 44_930_125, -1_921_689 / 44_930_125, 42_328_811 / 44_930_125],
];
const multiply = (matrix, [x, y, z]) =>
  matrix.map(([a, b, c]) => a * x + b * y + c * z);

// Transfer functions from the CSS Color HDR sample code.
// HDR values are relative to reference white: 1 is 203 cd/m².
const REFERENCE_WHITE = 203;
const PQ_PEAK = 10_000;
const [PQ_N, PQ_M] = [2610 / 2 ** 14, 2523 / 2 ** 5];
const [PQ_C1, PQ_C2, PQ_C3] = [3424 / 2 ** 12, 2413 / 2 ** 7, 2392 / 2 ** 7];
const toPq = (value) => {
  const x = ((Math.max(value, 0) * REFERENCE_WHITE) / PQ_PEAK) ** PQ_N;
  return ((PQ_C1 + PQ_C2 * x) / (1 + PQ_C3 * x)) ** PQ_M;
};
const fromPq = (value) => {
  const x = value ** (1 / PQ_M);
  const y = (Math.max(x - PQ_C1, 0) / (PQ_C2 - PQ_C3 * x)) ** (1 / PQ_N);
  return (y * PQ_PEAK) / REFERENCE_WHITE;
};
// Puts reference white at 0.75, and the HLG peak at this value.
const HLG_SCALE = 3.7743;
const [HLG_A, HLG_B, HLG_C] = [0.17883277, 0.28466892, 0.55991073];
const toHlg = (value) => {
  const e = value / HLG_SCALE;
  return e <= 1 / 12
    ? Math.sqrt(3 * e)
    : HLG_A * Math.log(12 * e - HLG_B) + HLG_C;
};
const fromHlg = (value) =>
  (value <= 0.5
    ? value ** 2 / 3
    : (Math.exp((value - HLG_C) / HLG_A) + HLG_B) / 12) * HLG_SCALE;

// Encoded values to linear Rec. 2020, relative to reference white.
const toRec2020 = {
  srgb: (rgb) =>
    multiply(
      XYZ_TO_REC2020,
      utils.linearToXyzD65(...rgb.map(utils.srgbToLinear), []),
    ),
  "display-p3": (rgb) =>
    multiply(
      XYZ_TO_REC2020,
      utils.linearP3ToXyzD65(...rgb.map(utils.srgbToLinear), []),
    ),
  "rec2100-pq": (rgb) => rgb.map(fromPq),
  "rec2100-hlg": (rgb) => rgb.map(fromHlg),
};

const accent = getComputedStyle(document.documentElement)
  .getPropertyValue("--color-accent")
  .trim();
const accentSrgb = fromHex([], accent);
const accentLinear = toLinear(accentSrgb);
const accentRec2020 = toRec2020.srgb(accentSrgb);
const srgbRedInP3 = toP3([1, 0, 0]);

// Black to the accent at reference white on the left half, brighter up
// to `peak` on the right half, marked at the bottom.
function getHdrAccent(t, peak, encode) {
  const brightest = peak / Math.max(...accentRec2020);
  const scale = t < 0.5 ? 2 * t : brightest ** (2 * t - 1);
  return accentRec2020.map((value) => encode(value * scale));
}

// Columns of `getColor(t)`, t from 0 to 1, with an optional black mark at
// the bottom middle.
function createImage(ArrayType, getColor, mark = false) {
  const max = ArrayType === Uint8Array ? 255 : 65_535;
  const data = new ArrayType(width * height * 4);
  for (let x = 0; x < width; x++) {
    const color = getColor(x / (width - 1)).map((value) =>
      Math.round(Math.min(Math.max(value, 0), 1) * max),
    );
    const isMark = mark && Math.abs(x - width / 2) < 1;
    for (let y = 0; y < height; y++) {
      const i = (y * width + x) * 4;
      if (isMark && y >= (height * 7) / 8) data.fill(0, i, i + 3);
      else data.set(color, i);
      data[i + 3] = max;
    }
  }
  return data;
}

const getAccentRamp = (t) =>
  accentLinear.map((value) => utils.linearToSrgb(value * t));

const images = [
  {
    title: "sRGB, 8-bit",
    description: "A ramp to the accent color: 8 bits band.",
    data: createImage(Uint8Array, getAccentRamp),
  },
  {
    title: "sRGB, 16-bit",
    description: "The same ramp, smooth.",
    data: createImage(Uint16Array, getAccentRamp),
  },
  {
    title: "Display P3",
    colorSpace: "display-p3",
    description:
      "sRGB's reddest red, then Display P3's: more saturated on a wide gamut display.",
    data: createImage(Uint16Array, (t) => (t < 0.5 ? srgbRedInP3 : [1, 0, 0])),
  },
  {
    title: "Rec. 2100 PQ",
    colorSpace: "rec2100-pq",
    description:
      "The accent up to reference white (mark), then up to 1000 cd/m²: brighter than SDR on an HDR display.",
    data: createImage(
      Uint16Array,
      (t) => getHdrAccent(t, 1000 / REFERENCE_WHITE, toPq),
      true,
    ),
  },
  {
    title: "Rec. 2100 HLG",
    colorSpace: "rec2100-hlg",
    description:
      "The accent up to reference white (mark), then up to HLG's peak: brighter than SDR on an HDR display.",
    data: createImage(
      Uint16Array,
      (t) => getHdrAccent(t, HLG_SCALE, toHlg),
      true,
    ),
  },
];

// The page in a 1920x1080 Rec. 2100 PQ PNG, its HDR included.
async function saveScreenshot(figures) {
  const [screenWidth, screenHeight, margin] = [1920, 1080, 40];
  const panelWidth = screenWidth - 2 * margin;
  const panelHeight = Math.round((panelWidth * height) / width);

  const canvas = new OffscreenCanvas(screenWidth, screenHeight);
  const context = canvas.getContext("2d");
  const { backgroundColor, color, fontFamily } = getComputedStyle(
    document.body,
  );
  context.fillStyle = backgroundColor;
  context.fillRect(0, 0, screenWidth, screenHeight);
  context.fillStyle = color;
  context.font = `bold 48px ${fontFamily}`;
  context.fillText("png-encoder", margin, 90);
  context.font = `20px ${fontFamily}`;
  const tops = figures.map((figure, index) => {
    const top = 140 + index * (panelHeight + 64);
    context.fillText(figure.caption, margin, top + panelHeight + 32);
    return top;
  });

  const toPixel = (rgb, colorSpace) =>
    toRec2020[colorSpace](rgb).map((value) => Math.round(toPq(value) * 65_535));
  const page = context.getImageData(0, 0, screenWidth, screenHeight).data;
  const data = new Uint16Array(page.length).fill(65_535);
  for (let i = 0; i < page.length; i += 4) {
    data.set(
      toPixel([page[i] / 255, page[i + 1] / 255, page[i + 2] / 255], "srgb"),
      i,
    );
  }
  for (const [
    index,
    { data: pixels, colorSpace = "srgb" },
  ] of figures.entries()) {
    const max = pixels instanceof Uint8Array ? 255 : 65_535;
    for (let y = 0; y < panelHeight; y++) {
      for (let x = 0; x < panelWidth; x++) {
        const source =
          (Math.floor((y * height) / panelHeight) * width +
            Math.floor((x * width) / panelWidth)) *
          4;
        const rgb = [...pixels.subarray(source, source + 3)].map(
          (v) => v / max,
        );
        const i = ((tops[index] + y) * screenWidth + margin + x) * 4;
        data.set(toPixel(rgb, colorSpace), i);
      }
    }
  }

  const blob = await encodePng({
    data,
    width: screenWidth,
    height: screenHeight,
    colorSpace: "rec2100-pq",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "screenshot.png";
  link.click();
}

const figures = [];
const button = document.createElement("button");
button.textContent = "Save HDR screenshot";
button.addEventListener("click", () => saveScreenshot(figures));
main.append(button);

for (const image of images) {
  const { title, description, data, colorSpace } = image;
  const blob = await encodePng({ data, width, height, colorSpace });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = `${title}.png`;
  const element = new Image();
  element.src = url;
  link.append(element);

  const caption = `${title} (${blob.size} bytes). ${description}`;
  const figcaption = document.createElement("figcaption");
  figcaption.textContent = caption;
  const figure = document.createElement("figure");
  figure.append(link, figcaption);
  main.append(figure);
  figures.push({ ...image, caption });
}
