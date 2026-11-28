export async function decodeOgg(bytes) {
  const data = new Uint8Array(bytes);
  const header = String.fromCharCode(...data.subarray(0, 256));
  let decoder;
  try {
    if (header.includes("OpusHead")) {
      const { OggOpusDecoder } = await import("ogg-opus-decoder");
      decoder = new OggOpusDecoder();
    } else {
      const { OggVorbisDecoder } = await import(
        "@wasm-audio-decoders/ogg-vorbis"
      );
      decoder = new OggVorbisDecoder();
    }
    await decoder.ready;
    const { channelData, sampleRate } = await decoder.decodeFile(data);
    return {
      channels: channelData,
      sampleRate,
      sampleCount: channelData[0]?.length ?? 0,
    };
  } finally {
    decoder?.free();
  }
}
