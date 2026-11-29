import JSZip from "jszip";
import lameScriptUrl from "lamejs/lame.all.js?url";
import { decodeWav } from "./audio.js";
import { decodeOgg } from "./ogg.js";
import { compressFont } from "./fonts.js";
import {
  convertImage,
  getEmbeddedPngs,
  inspectPng,
  replaceEmbeddedImage,
  resizePng,
} from "./images.js";
import {
  compressBlockIds,
  deflatedSize,
  findJunkEntries,
  findUnreferencedEntries,
  getBlockIdStats,
  recompressArchive,
  removeEmptyFolders,
  stripMp3Metadata,
} from "./optimize.js";
import { getStageDimensions } from "./project.js";
import { optimiseSvg } from "./svg.js";

const minSavings = 0.1;
const minFontSavings = 0.05;

self.onmessage = async ({ data: request }) => {
  if (request.type !== "convert") return;
  const { id, file, options } = request;
  const includeReceipt = request.includeReceipt !== false;
  const optimizedAt = request.optimizedAt ?? Date.now();
  const progress = (value, status, itemProgress = null) =>
    self.postMessage({ type: "progress", id, value, status, itemProgress });

  try {
    if (
      request.optimizedAt !== undefined &&
      (!Number.isFinite(request.optimizedAt) ||
        !Number.isFinite(new Date(request.optimizedAt).getTime()))
    )
      throw new Error("the optimization timestamp must be a finite number");
    progress(1, "Reading the project archive...");
    const fileBuffer = await readFile(file, (loaded, total) =>
      progress(
        Math.min(10, (loaded / total) * 10),
        "Reading the project archive...",
      ),
    );
    const archive = await JSZip.loadAsync(fileBuffer);
    const projectEntry = archive.file("project.json");
    if (!projectEntry)
      throw new Error("this archive does not contain project.json");
    const projectText = await projectEntry.async("text");
    const projectData = JSON.parse(projectText);
    const steps = [];

    const sounds = collectAssets(projectData, "sounds", archive);
    const costumes = collectAssets(projectData, "costumes", archive);
    const wavs = options.mp3 ? sounds.filter((asset) => asset.format === "wav") : [];
    const oggs = options.ogg ? sounds.filter((asset) => asset.format === "ogg") : [];
    const mp3s = options.mp3Tags ? sounds.filter((asset) => asset.format === "mp3") : [];
    const pngs =
      options.png || options.jpg || options.downscale
        ? costumes.filter((asset) => asset.format === "png")
        : [];
    const svgs =
      options.png || options.jpg || options.svg
        ? costumes.filter((asset) => asset.format === "svg")
        : [];
    const fonts = options.fonts ? collectFonts(projectData, archive) : [];
    const tracker = createTracker(
      wavs.length +
        oggs.length +
        mp3s.length +
        pngs.length +
        svgs.length +
        fonts.length,
      progress,
    );

    if (options.junk) {
      progress(12, "Removing junk files...");
      const removed = await removeEntries(archive, findJunkEntries(archive));
      steps.push({
        label: "Removed junk files",
        detail: removed.count
          ? `${plural(removed.count, "file")} removed`
          : "No junk files found",
        saved: removed.bytes,
      });
    }

    if (options.unreferenced) {
      progress(12, "Removing unused files...");
      const removed = await removeEntries(
        archive,
        findUnreferencedEntries(archive, projectText, projectData),
      );
      steps.push({
        label: "Removed unused files",
        detail: removed.count
          ? `${plural(removed.count, "file")} removed`
          : "No unused files found",
        saved: removed.bytes,
      });
    }

    if (options.mp3)
      steps.push(
        await convertSounds(wavs, "WAV", archive, options.bitrate, tracker),
      );

    if (options.ogg)
      steps.push(
        await convertSounds(oggs, "OGG", archive, options.bitrate, tracker),
      );

    if (options.mp3Tags) steps.push(await stripSoundTags(mp3s, archive, tracker));

    if (pngs.length || svgs.length) {
      const stage = getStageDimensions(projectData);
      const images = await processImages(
        pngs,
        svgs,
        archive,
        options,
        stage,
        tracker,
      );
      if (options.png || options.jpg || options.downscale)
        steps.push({
          label: "Optimized images",
          detail: describeImages(images, options),
          saved: images.saved,
        });
      if (options.svg)
        steps.push({
          label: "Optimized vector costumes",
          detail: images.svgFailed
            ? `${plural(images.svgChanged, "SVG")} optimized, ${images.svgFailed} couldn't be processed`
            : `${plural(images.svgChanged, "SVG")} optimized`,
          saved: images.svgSaved,
        });
    }

    if (options.fonts) steps.push(await convertFonts(fonts, archive, tracker));

    if (options.blockIds) {
      progress(88, "Shortening block IDs...");
      const stats = getBlockIdStats(projectData);
      if (stats.averageLength > 6) {
        const before = await deflatedSize(JSON.stringify(projectData));
        compressBlockIds(projectData);
        const after = await deflatedSize(JSON.stringify(projectData));
        steps.push({
          label: "Shortened block IDs",
          detail: `${plural(stats.count, "block")} updated`,
          saved: before - after,
        });
      } else
        steps.push({
          label: "Shortened block IDs",
          detail: "IDs were already short",
          saved: 0,
        });
    }

    archive.file("project.json", JSON.stringify(projectData), {
      date: projectEntry.date,
    });

    let baselineSize = null;
    let packagingStart = 90;
    if (options.maxCompression) {
      const baseline = await archive.generateAsync(
        {
          type: "blob",
          compression: "DEFLATE",
          compressionOptions: { level: 6 },
        },
        (metadata) =>
          progress(90 + metadata.percent * 0.04, "Measuring the baseline size..."),
      );
      baselineSize = baseline.size;
      await recompressArchive(archive, (fraction) =>
        progress(94 + fraction * 2, "Compressing files..."),
      );
      packagingStart = 96;
    }

    const optimizedBlob = await archive.generateAsync(
      {
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: options.maxCompression ? 9 : 6 },
      },
      (metadata) =>
        progress(
          packagingStart + metadata.percent * ((98 - packagingStart) / 100),
          "Packaging the optimized project...",
        ),
    );
    if (baselineSize !== null)
      steps.push({
        key: "compression",
        label: "Compressed the archive harder",
        detail: "Maximum ZIP compression, with PNG, JPG and MP3 files stored as they are",
        saved: baselineSize - optimizedBlob.size,
      });
    const metadata = {
      format: "blokko.optimization",
      version: 1,
      optimizedAt,
      originalBytes: file.size,
      optimizedPayloadBytes: optimizedBlob.size,
      savedPayloadBytes: file.size - optimizedBlob.size,
      payloadSavingsPercent: file.size
        ? ((file.size - optimizedBlob.size) / file.size) * 100
        : 0,
      options: { ...options },
      steps: steps.map((step) => ({ ...step })),
    };
    let blob = optimizedBlob;
    if (includeReceipt) {
      progress(98, "Writing optimization details...");
      archive.file("blokko.json", JSON.stringify(metadata), {
        date: new Date(optimizedAt),
      });
      blob = await archive.generateAsync(
        {
          type: "blob",
          compression: "DEFLATE",
          compressionOptions: { level: options.maxCompression ? 9 : 6 },
        },
        (metadata) =>
          progress(
            98 + metadata.percent * 0.02,
            "Saving optimization details...",
          ),
      );
    }
    progress(100, "Optimization complete");
    self.postMessage({ type: "complete", id, blob, steps, metadata });
  } catch (error) {
    self.postMessage({
      type: "error",
      id,
      message:
        error?.message || "something went wrong while optimizing this project",
    });
  }
};

function readFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    };
    reader.onload = () => resolve(reader.result);
    reader.onerror = () =>
      reject(reader.error ?? new Error("couldn't read the project file"));
    reader.readAsArrayBuffer(file);
  });
}

function createTracker(total, progress) {
  let completed = 0;
  const toPercent = (value) => 12 + (value / Math.max(total, 1)) * 76;
  return {
    report: (fraction, status) =>
      progress(
        toPercent(completed + fraction),
        status,
        fraction > 0 ? fraction : null,
      ),
    complete: (status) => {
      completed++;
      progress(toPercent(completed), status);
    },
  };
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function collectAssets(projectData, listKey, archive) {
  const assets = new Map();
  for (const target of projectData.targets ?? [])
    for (const item of target[listKey] ?? []) {
      const format = (
        item.dataFormat ??
        item.md5ext?.split(".").pop() ??
        ""
      ).toLowerCase();
      const filename = item.md5ext || `${item.assetId}.${format}`;
      let asset = assets.get(filename);
      if (!asset) {
        const entry =
          archive.file(filename) ?? archive.file(`${item.assetId}.${format}`);
        asset = {
          filename,
          format,
          name: item.name || filename,
          entry,
          items: [],
        };
        assets.set(filename, asset);
      }
      asset.items.push(item);
    }
  return [...assets.values()].filter((asset) => asset.entry);
}

function collectFonts(projectData, archive) {
  const groups = new Map();
  for (const font of projectData.customFonts ?? []) {
    if (
      !font ||
      font.system ||
      typeof font.md5ext !== "string" ||
      !/\.(ttf|otf)$/i.test(font.md5ext)
    )
      continue;
    const entry = archive.file(font.md5ext);
    if (!entry) continue;
    if (!groups.has(font.md5ext))
      groups.set(font.md5ext, {
        filename: font.md5ext,
        name: font.family || font.md5ext,
        entry,
        items: [],
      });
    groups.get(font.md5ext).items.push(font);
  }
  return [...groups.values()];
}

async function removeEntries(archive, names) {
  let bytes = 0;
  for (const name of names) {
    const entry = archive.file(name);
    if (!entry) continue;
    bytes += (await entry.async("uint8array")).byteLength;
    archive.remove(name);
  }
  removeEmptyFolders(archive);
  return { count: names.length, bytes };
}

async function convertSounds(sounds, kind, archive, bitrate, tracker) {
  let converted = 0;
  let kept = 0;
  let failed = 0;
  let saved = 0;
  for (const asset of sounds) {
    tracker.report(0, `Converting ${asset.name} to MP3...`);
    try {
      const input = await asset.entry.async("arraybuffer");
      const first = asset.items[0];
      const expectedSamples = kind === "WAV" ? (first.sampleCount ?? 0) : 0;
      const decoded =
        kind === "WAV"
          ? decodeWav(input, expectedSamples, first.rate ?? 0, {
              lenient: true,
            })
          : await decodeOgg(input);
      const output = await convertAudio(
        decoded,
        expectedSamples,
        bitrate,
        (fraction) =>
          tracker.report(fraction, `Converting ${asset.name} to MP3...`),
      );
      const cost = Math.min(input.byteLength, await deflatedSize(input));
      if (output.bytes.size > cost * (1 - minSavings)) kept++;
      else {
        const filename = `${asset.filename.replace(/\.[^.]+$/, "")}.mp3`;
        archive.file(filename, output.bytes, {
          date: asset.entry.date,
          createFolders: false,
        });
        archive.remove(asset.entry.name);
        for (const item of asset.items) {
          item.dataFormat = "mp3";
          item.md5ext = filename;
          item.rate = 44100;
          item.sampleCount = output.sampleCount;
        }
        saved += cost - output.bytes.size;
        converted++;
      }
    } catch {
      failed++;
    }
    tracker.complete(`Converted ${asset.name}`);
  }
  return {
    label: `Converted ${kind} sounds to MP3`,
    detail: describe([
      sounds.length ? `${converted} converted` : `No ${kind} sounds found`,
      kept ? `${kept} kept as ${kind} because MP3 wasn't smaller` : "",
      failed ? `${failed} couldn't be read` : "",
    ]),
    saved,
  };
}

async function stripSoundTags(mp3s, archive, tracker) {
  let stripped = 0;
  let saved = 0;
  for (const asset of mp3s) {
    tracker.report(0, `Cleaning ${asset.name}...`);
    try {
      const bytes = new Uint8Array(await asset.entry.async("arraybuffer"));
      const output = stripMp3Metadata(bytes);
      if (output.byteLength < bytes.byteLength) {
        archive.file(asset.entry.name, output, {
          date: asset.entry.date,
          createFolders: false,
        });
        saved += bytes.byteLength - output.byteLength;
        stripped++;
      }
    } catch {
      continue;
    } finally {
      tracker.complete(`Cleaned ${asset.name}`);
    }
  }
  return {
    label: "Stripped MP3 metadata",
    detail: mp3s.length
      ? `${plural(stripped, "sound")} had tags to remove`
      : "No MP3 sounds found",
    saved,
  };
}

async function processImages(pngs, svgs, archive, options, stage, tracker) {
  const result = {
    optimised: 0,
    toJpg: 0,
    jpgRejected: 0,
    downscaled: 0,
    embedded: 0,
    failed: 0,
    saved: 0,
    svgChanged: 0,
    svgFailed: 0,
    svgSaved: 0,
  };
  const imageOptions = {
    lossless: options.png,
    jpg: options.jpg,
    quality: options.jpgQuality,
    subsample: options.jpgSubsample,
  };

  for (const asset of pngs) {
    tracker.report(0, `Optimizing ${asset.name}...`);
    try {
      const input = await asset.entry.async("arraybuffer");
      let current = input;
      let scale = null;
      let transparent;
      if (options.jpg || options.downscale) {
        const details = await inspectPng(input);
        transparent = details.transparent;
        const target = options.downscale
          ? getDownscaleSize(details, stage)
          : null;
        if (target) {
          const resized = await resizePng(input, target.width, target.height);
          if (resized.byteLength < input.byteLength) {
            current = resized;
            scale = {
              x: target.width / details.width,
              y: target.height / details.height,
            };
          }
        }
      }
      const converted = await convertImage(current, {
        ...imageOptions,
        transparent,
      });
      if (converted.jpgRejected) result.jpgRejected++;
      if (converted.bytes === input) {
        tracker.complete(`Optimized ${asset.name}`);
        continue;
      }
      const isJpg = converted.format === "jpg";
      const archiveName = isJpg
        ? asset.entry.name.replace(/\.[^.]+$/, ".jpg")
        : asset.entry.name;
      archive.file(archiveName, converted.bytes, {
        date: asset.entry.date,
        createFolders: false,
      });
      if (archiveName !== asset.entry.name) archive.remove(asset.entry.name);
      for (const item of asset.items) {
        if (isJpg) {
          item.dataFormat = "jpg";
          item.md5ext = asset.filename.replace(/\.[^.]+$/, ".jpg");
        }
        if (scale) applyScale(item, scale);
      }
      if (isJpg) result.toJpg++;
      if (scale) result.downscaled++;
      result.optimised++;
      result.saved += input.byteLength - converted.bytes.byteLength;
    } catch {
      result.failed++;
    }
    tracker.complete(`Optimized ${asset.name}`);
  }

  for (const asset of svgs) {
    tracker.report(0, `Optimizing ${asset.name}...`);
    try {
      const original = await asset.entry.async("text");
      let text = original;
      if (options.png || options.jpg) {
        for (const image of getEmbeddedPngs(text)) {
          if (!image.bytes) continue;
          try {
            const details = options.jpg ? await inspectPng(image.bytes) : null;
            const converted = await convertImage(image.bytes, {
              ...imageOptions,
              transparent: details?.transparent,
            });
            if (converted.bytes === image.bytes) continue;
            text = replaceEmbeddedImage(
              text,
              image.index,
              converted.format === "jpg" ? "image/jpeg" : "image/png",
              converted.bytes,
            );
            if (converted.jpgRejected) result.jpgRejected++;
            if (converted.format === "jpg") result.toJpg++;
            result.embedded++;
            result.saved += image.bytes.byteLength - converted.bytes.byteLength;
          } catch {
            result.failed++;
          }
        }
      }
      if (options.svg) {
        const optimised = optimiseSvg(text);
        if (optimised !== text) {
          result.svgSaved +=
            (await deflatedSize(text)) - (await deflatedSize(optimised));
          result.svgChanged++;
          text = optimised;
        }
      }
      if (text !== original)
        archive.file(asset.entry.name, text, {
          date: asset.entry.date,
          createFolders: false,
        });
    } catch {
      if (options.svg) result.svgFailed++;
      else result.failed++;
    }
    tracker.complete(`Optimized ${asset.name}`);
  }
  return result;
}

async function convertFonts(fonts, archive, tracker) {
  let converted = 0;
  let kept = 0;
  let failed = 0;
  let saved = 0;
  for (const group of fonts) {
    tracker.report(0, `Compressing ${group.name}...`);
    try {
      const input = await group.entry.async("arraybuffer");
      const output = await compressFont(input);
      const cost = Math.min(input.byteLength, await deflatedSize(input));
      if (output.byteLength > cost * (1 - minFontSavings)) kept++;
      else {
        const filename = group.filename.replace(/\.[^.]+$/, ".woff2");
        archive.file(filename, output, {
          date: group.entry.date,
          createFolders: false,
        });
        archive.remove(group.entry.name);
        for (const font of group.items) font.md5ext = filename;
        saved += cost - output.byteLength;
        converted++;
      }
    } catch {
      failed++;
    }
    tracker.complete(`Compressed ${group.name}`);
  }
  return {
    label: "Converted fonts to WOFF2",
    detail: describe([
      fonts.length ? `${plural(converted, "font")} converted` : "No fonts found",
      kept ? `${kept} kept because WOFF2 wasn't smaller` : "",
      failed ? `${failed} couldn't be converted` : "",
    ]),
    saved,
  };
}

function describe(parts) {
  return parts.filter(Boolean).join(", ");
}

function describeImages(images, options) {
  const parts = [
    `${plural(images.optimised + images.embedded, "image")} updated`,
  ];
  if (options.jpg) {
    parts.push(`${images.toJpg} saved as JPG`);
    if (images.jpgRejected)
      parts.push(`${images.jpgRejected} kept as PNG because JPG wasn't smaller`);
  }
  if (options.downscale) parts.push(`${images.downscaled} downscaled`);
  if (images.failed) parts.push(`${images.failed} couldn't be processed`);
  return describe(parts);
}

function getDownscaleSize(details, stage) {
  const maxWidth = stage.width * 2;
  const maxHeight = stage.height * 2;
  if (details.width <= maxWidth && details.height <= maxHeight) return null;
  const factor = Math.min(maxWidth / details.width, maxHeight / details.height);
  return {
    width: Math.max(1, Math.round(details.width * factor)),
    height: Math.max(1, Math.round(details.height * factor)),
  };
}

function applyScale(item, scale) {
  const resolution = Number(item.bitmapResolution) || 1;
  item.bitmapResolution = Math.round(resolution * scale.x * 10000) / 10000;
  if (typeof item.rotationCenterX === "number")
    item.rotationCenterX = Math.round(item.rotationCenterX * scale.x * 1000) / 1000;
  if (typeof item.rotationCenterY === "number")
    item.rotationCenterY = Math.round(item.rotationCenterY * scale.y * 1000) / 1000;
}

function channelsMatch(first, second, count) {
  for (let index = 0; index < count; index++)
    if (Math.abs(first[index] - second[index]) > 1e-4) return false;
  return true;
}

async function convertAudio(decoded, expectedSamples, bitrate, onProgress) {
  const sourceCount =
    expectedSamples > 0
      ? Math.min(expectedSamples, decoded.sampleCount)
      : decoded.sampleCount;
  if (!sourceCount) throw new Error("this sound contains no audio samples");
  const sampleRate = 44100;
  const sampleCount = Math.ceil(
    (sourceCount / decoded.sampleRate) * sampleRate,
  );
  const channels = decoded.channels;
  const mono =
    channels.length === 1 ||
    (channels.length === 2 &&
      channelsMatch(channels[0], channels[1], sourceCount));
  const left = new Int16Array(sampleCount);
  const right = mono ? null : new Int16Array(sampleCount);
  const values = new Array(channels.length);
  for (let index = 0; index < sampleCount; index++) {
    const position = Math.min(
      (index * decoded.sampleRate) / sampleRate,
      sourceCount - 1,
    );
    const sourceIndex = Math.floor(position);
    const nextIndex = Math.min(sourceIndex + 1, sourceCount - 1);
    const mix = position - sourceIndex;
    if (mono) {
      const channel = channels[0];
      left[index] = toInt16(
        channel[sourceIndex] +
          (channel[nextIndex] - channel[sourceIndex]) * mix,
      );
      continue;
    }
    for (let channel = 0; channel < channels.length; channel++)
      values[channel] =
        channels[channel][sourceIndex] +
        (channels[channel][nextIndex] - channels[channel][sourceIndex]) * mix;
    const [leftSample, rightSample] = toStereo(values);
    left[index] = toInt16(leftSample);
    right[index] = toInt16(rightSample);
  }

  const encoded = await encodeMp3(
    left,
    right,
    mono ? 1 : 2,
    mono ? bitrate / 2 : bitrate,
    onProgress,
  );
  return { bytes: new Blob([encoded], { type: "audio/mpeg" }), sampleCount };
}

function encodeMp3(left, right, channels, bitrate, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./mp3.worker.js", import.meta.url));
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") onProgress(data.value);
      else if (data.type === "complete") {
        worker.terminate();
        resolve(data.bytes);
      } else if (data.type === "error") {
        worker.terminate();
        reject(new Error(data.message));
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "the MP3 encoder failed"));
    };
    worker.postMessage(
      {
        type: "encode",
        scriptUrl: lameScriptUrl,
        left: left.buffer,
        right: right?.buffer,
        channels,
        bitrate,
      },
      right ? [left.buffer, right.buffer] : [left.buffer],
    );
  });
}

function toStereo(values) {
  if (values.length === 1) return [values[0], values[0]];
  if (values.length === 2) return values;
  let left = values[0];
  let right = values[1];
  let leftWeight = 1;
  let rightWeight = 1;
  if (values[2] !== undefined) {
    left += values[2] * 0.707;
    right += values[2] * 0.707;
    leftWeight += 0.707;
    rightWeight += 0.707;
  }
  if (values[3] !== undefined) {
    left += values[3] * 0.5;
    right += values[3] * 0.5;
    leftWeight += 0.5;
    rightWeight += 0.5;
  }
  for (let index = 4; index < values.length; index++) {
    const weight = 0.707;
    if (index % 2 === 0) {
      left += values[index] * weight;
      leftWeight += weight;
    } else {
      right += values[index] * weight;
      rightWeight += weight;
    }
  }
  return [left / leftWeight, right / rightWeight];
}

function toInt16(sample) {
  const bounded = Math.max(-1, Math.min(1, sample));
  return Math.round(bounded < 0 ? bounded * 32768 : bounded * 32767);
}