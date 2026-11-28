export async function compressFont(bytes) {
  const { compress } = await import("woff2-encoder");
  return compress(bytes);
}
