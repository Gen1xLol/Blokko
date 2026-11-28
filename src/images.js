import { optimise } from "@jsquash/oxipng";
import { init as initOxipng } from "@jsquash/oxipng/optimise";
import oxipngWasmUrl from "@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm?url";
import encodeJpeg, { init as initJpeg } from "@jsquash/jpeg/encode";
import jpegWasmUrl from "@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url";

const defaultJpgQuality = 85;
const minJpgSavings = 0.1;

let oxipngReady;
let jpegReady;

async function ensureOxipng() {
  if (!oxipngReady) oxipngReady = initOxipng(oxipngWasmUrl);
  await oxipngReady;
}

async function ensureJpeg() {
  if (!jpegReady) jpegReady = initJpeg(null, { locateFile: () => jpegWasmUrl });
  await jpegReady;
}

function toBase64(bytes) {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (let offset = 0; offset < view.length; offset += 0x8000)
    binary += String.fromCharCode(...view.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

export function getEmbeddedPngs(svgText) {
  const images = [];
  const expression = /data:image\/(png|jpeg|jpg)\s*;\s*base64\s*,([^"'\s)>]+)/gi;
  let match;
  let uriIndex = 0;
  while ((match = expression.exec(svgText))) {
    const index = uriIndex++;
    if (match[1].toLowerCase() !== "png") continue;
    try {
      const binary = atob(match[2].replace(/\s/g, ""));
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++)
        bytes[index] = binary.charCodeAt(index);
      images.push({ index, bytes: bytes.buffer });
    } catch {
      images.push({ index, bytes: null });
    }
  }
  return images;
}

export function replaceEmbeddedImage(svgText, imageIndex, mimeType, bytes) {
  let index = 0;
  const expression = /data:image\/(?:png|jpeg|jpg)\s*;\s*base64\s*,([^"'\s)>]+)/gi;
  return svgText.replace(expression, (uri) => {
    if (index++ !== imageIndex) return uri;
    return `data:${mimeType};base64,${toBase64(bytes)}`;
  });
}

async function rasterize(bytes) {
  const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  try {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    return { context, width: image.width, height: image.height };
  } finally {
    image.close();
  }
}

export async function inspectPng(bytes) {
  const { context, width, height } = await rasterize(bytes);
  const pixels = context.getImageData(0, 0, width, height).data;
  let transparent = false;
  for (let index = 3; index < pixels.length; index += 4) {
    if (pixels[index] < 255) {
      transparent = true;
      break;
    }
  }
  return { transparent, width, height };
}

export async function resizePng(bytes, width, height) {
  const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return await blob.arrayBuffer();
  } finally {
    image.close();
  }
}

export async function optimisePng(bytes) {
  await ensureOxipng();
  const output = await optimise(bytes, { level: 3, optimiseAlpha: true });
  return output.byteLength < bytes.byteLength ? output : bytes;
}

export async function pngToJpg(
  bytes,
  { quality = defaultJpgQuality, subsample = false } = {},
) {
  const { context, width, height } = await rasterize(bytes);
  const pixels = context.getImageData(0, 0, width, height);
  await ensureJpeg();
  return encodeJpeg(pixels, {
    quality,
    chroma_subsample: subsample ? 2 : 1,
    auto_subsample: false,
  });
}

export async function convertImage(
  bytes,
  { lossless = true, jpg = false, quality, subsample, transparent } = {},
) {
  const png = lossless ? await optimisePng(bytes) : bytes;
  if (!jpg || transparent !== false)
    return { format: "png", bytes: png, jpgRejected: false };
  const converted = await pngToJpg(bytes, { quality, subsample });
  if (converted.byteLength <= png.byteLength * (1 - minJpgSavings))
    return { format: "jpg", bytes: converted, jpgRejected: false };
  return { format: "png", bytes: png, jpgRejected: true };
}
