import { optimize } from "svgo/browser";

const config = {
  multipass: true,
  plugins: [
    "removeDoctype",
    "removeXMLProcInst",
    "removeComments",
    "removeMetadata",
    "removeEditorsNSData",
    "cleanupAttrs",
    "removeEmptyAttrs",
    "removeEmptyContainers",
    { name: "cleanupNumericValues", params: { floatPrecision: 3 } },
    {
      name: "convertPathData",
      params: {
        floatPrecision: 3,
        transformPrecision: 5,
        applyTransforms: false,
        applyTransformsStroked: false,
      },
    },
    "convertColors",
  ],
};

export function optimiseSvg(text) {
  const source = text.replace(/^\uFEFF/, "");
  try {
    const { data } = optimize(source, config);
    return data.length < source.length ? data : text;
  } catch {
    return text;
  }
}
