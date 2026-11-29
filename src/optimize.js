const idAlphabet =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#%()*+,-./:;=?@[]^_`{|}~";
const junkFileNames = new Set([".ds_store", "thumbs.db", "desktop.ini"]);
const storedExtensions = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "mp3",
  "woff",
  "woff2",
]);

export async function deflatedSize(data, sizer = measureDeflatedSize) {
  let bytes;
  if (typeof data === "string") bytes = new TextEncoder().encode(data);
  else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
  else bytes = data;
  const size = await sizer(bytes);
  if (!Number.isSafeInteger(size) || size < 0)
    throw new RangeError("the compressed size sizer returned an invalid size");
  return size;
}

async function measureDeflatedSize(bytes) {
  if (typeof CompressionStream !== "function")
    throw new Error("this browser cannot measure deflated size");
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return (await new Response(stream).arrayBuffer()).byteLength;
}

export function getBlockIdStats(data) {
  let count = 0;
  let length = 0;
  for (const target of data.targets ?? [])
    for (const id of Object.keys(target.blocks ?? {})) {
      count++;
      length += id.length;
    }
  return { count, averageLength: count ? length / count : 0 };
}

function createId(index) {
  let id = "";
  let value = index;
  do {
    id = idAlphabet[value % idAlphabet.length] + id;
    value = Math.floor(value / idAlphabet.length) - 1;
  } while (value >= 0);
  return id;
}

export function compressBlockIds(data) {
  const targets = data.targets ?? [];
  const references = new Map();
  const reserved = new Set(["of"]);
  const count = (id) => {
    if (typeof id === "string" && id)
      references.set(id, (references.get(id) ?? 0) + 1);
  };
  for (const target of targets) {
    for (const id of Object.keys(target.variables ?? {})) reserved.add(id);
    for (const id of Object.keys(target.lists ?? {})) reserved.add(id);
    for (const id of Object.keys(target.broadcasts ?? {})) reserved.add(id);
    for (const [id, block] of Object.entries(target.blocks ?? {})) {
      count(id);
      if (!block || Array.isArray(block)) continue;
      count(block.parent);
      count(block.next);
      count(block.comment);
      for (const input of Object.values(block.inputs ?? {}))
        if (Array.isArray(input))
          for (let index = 1; index < input.length; index++)
            count(input[index]);
    }
    for (const [id, comment] of Object.entries(target.comments ?? {})) {
      count(id);
      count(comment?.blockId);
    }
  }

  const replacements = new Map();
  let nextIndex = 0;
  for (const [id] of [...references].sort((a, b) => b[1] - a[1])) {
    let replacement = createId(nextIndex++);
    while (reserved.has(replacement)) replacement = createId(nextIndex++);
    replacements.set(id, replacement);
  }
  const rename = (id) =>
    typeof id === "string" ? (replacements.get(id) ?? id) : id;

  for (const target of targets) {
    if (target.blocks) {
      const blocks = {};
      for (const [id, block] of Object.entries(target.blocks)) {
        if (block && !Array.isArray(block)) {
          if (block.parent) block.parent = rename(block.parent);
          if (block.next) block.next = rename(block.next);
          if (block.comment) block.comment = rename(block.comment);
          for (const input of Object.values(block.inputs ?? {}))
            if (Array.isArray(input))
              for (let index = 1; index < input.length; index++)
                if (typeof input[index] === "string")
                  input[index] = rename(input[index]);
        }
        blocks[rename(id)] = block;
      }
      target.blocks = blocks;
    }
    if (target.comments) {
      const comments = {};
      for (const [id, comment] of Object.entries(target.comments)) {
        if (comment?.blockId) comment.blockId = rename(comment.blockId);
        comments[rename(id)] = comment;
      }
      target.comments = comments;
    }
  }
  return references.size;
}

function readAscii(bytes, offset, length) {
  let text = "";
  for (let index = 0; index < length; index++)
    text += String.fromCharCode(bytes[offset + index]);
  return text;
}

export function stripMp3Metadata(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let start = 0;
  let end = bytes.length;
  while (end - start >= 10 && readAscii(bytes, start, 3) === "ID3") {
    const size =
      ((bytes[start + 6] & 0x7f) << 21) |
      ((bytes[start + 7] & 0x7f) << 14) |
      ((bytes[start + 8] & 0x7f) << 7) |
      (bytes[start + 9] & 0x7f);
    const footer = bytes[start + 5] & 0x10 ? 10 : 0;
    start += 10 + size + footer;
  }
  if (end - start >= 128 && readAscii(bytes, end - 128, 3) === "TAG")
    end -= 128;
  if (end - start >= 32 && readAscii(bytes, end - 32, 8) === "APETAGEX") {
    const view = new DataView(bytes.buffer, bytes.byteOffset + end - 32, 32);
    const size = view.getUint32(12, true);
    const hasHeader = view.getUint32(20, true) >>> 31 === 1;
    end -= size + (hasHeader ? 32 : 0);
  }
  if (start >= end || (start === 0 && end === bytes.length)) return bytes;
  if (bytes[start] !== 0xff || (bytes[start + 1] & 0xe0) !== 0xe0)
    return bytes;
  return bytes.slice(start, end);
}

export function isJunkEntry(name) {
  const parts = name.split("/");
  const base = parts[parts.length - 1].toLowerCase();
  return (
    parts.includes("__MACOSX") ||
    base.startsWith("._") ||
    junkFileNames.has(base)
  );
}

export function findJunkEntries(archive) {
  return Object.values(archive.files)
    .filter((entry) => !entry.dir && isJunkEntry(entry.name))
    .map((entry) => entry.name);
}

function collectReferencedNames(projectData, projectText) {
  const referencedNames = new Set();
  const addName = (name) => {
    if (typeof name !== "string") return;
    referencedNames.add(name);
    referencedNames.add(name.slice(name.lastIndexOf("/") + 1));
  };
  const addAsset = (asset) => {
    addName(asset?.md5ext);
    if (
      typeof asset?.assetId === "string" &&
      typeof asset?.dataFormat === "string"
    )
      addName(`${asset.assetId}.${asset.dataFormat}`);
  };
  for (const target of projectData?.targets ?? [])
    for (const asset of [...(target.costumes ?? []), ...(target.sounds ?? [])])
      addAsset(asset);
  for (const font of projectData?.customFonts ?? []) addAsset(font);
  for (const match of projectText.matchAll(/"((?:\\.|[^"\\])*)"/g))
    addName(match[1]);
  return referencedNames;
}

export function findUnreferencedEntries(archive, projectText, projectData) {
  const referencedNames = collectReferencedNames(projectData, projectText);
  return Object.values(archive.files)
    .filter((entry) => {
      if (
        entry.dir ||
        entry.name === "project.json" ||
        entry.name.toLowerCase() === "blokko.json" ||
        isJunkEntry(entry.name)
      )
        return false;
      const base = entry.name.slice(entry.name.lastIndexOf("/") + 1);
      if (referencedNames.has(base)) return false;
      const dot = base.lastIndexOf(".");
      return !(dot > 0 && referencedNames.has(base.slice(0, dot)));
    })
    .map((entry) => entry.name);
}

export function removeEmptyFolders(archive) {
  let removed = 0;
  let changed = true;
  while (changed) {
    changed = false;
    const names = Object.keys(archive.files);
    for (const name of names) {
      if (!archive.files[name]?.dir) continue;
      if (names.some((other) => other !== name && other.startsWith(name)))
        continue;
      archive.remove(name);
      removed++;
      changed = true;
    }
  }
  return removed;
}

function getCompression(name) {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return storedExtensions.has(extension)
    ? { compression: "STORE" }
    : { compression: "DEFLATE", compressionOptions: { level: 9 } };
}

export async function recompressArchive(archive, onProgress) {
  const entries = Object.values(archive.files).filter((entry) => !entry.dir);
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const bytes = await entry.async("uint8array");
    archive.file(entry.name, bytes, {
      ...getCompression(entry.name),
      binary: true,
      date: entry.date,
      createFolders: false,
    });
    onProgress?.((index + 1) / entries.length);
  }
}