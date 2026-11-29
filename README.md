# Blokko

Blokko is a nifty browser tool for analyzing Scratch, TurboWarp and PenguinMod projects. Open an `.sb3` or `.pmp` file, and it gives you a clear view of the blocks, sprites, costumes, sounds, extensions, fonts, variables, lists, and more hiding inside.

It can also make a project smaller. Pick the optimizations you want, and Blokko creates a separate optimized copy without changing the original file!

## What you can do with it

### Inspect a project

- Count blocks, scripts, sprites, costumes, sounds, variables, lists, and extensions.
- Break down block usage by sprite and category.
- See which extensions are used and how often.
- Explore stage dimensions and sprite details.
- Export the collected statistics as a CSV file.

#### Counting rules

- A block is a non-shadow object with an `opcode` in a target's `blocks` store. Array-valued variable/list reporters are not blocks.
- A script is a counted block with no `parent` block.
- A sprite is any target that is not marked as the stage.
- Category totals use the same counted blocks as the block total. Pen blocks stay in the Pen category even when the project declares the Pen extension; argument reporters are counted under My Blocks.

### Open a project

You can:

- Choose an `.sb3` or `.pmp` file from your device.
- Paste a Scratch project URL.
- Paste a PenguinMod studio or project URL.

Scratch projects are downloaded through Scratch's CDN and TurboWarp's trampoline API. PenguinMod projects are downloaded through the API and CDN and converted into a project archive for inspection.

### Optimize a project

Blokko offers a ton of cool optional optimizations that happen locally inside your browser:

- Shorten block IDs in `project.json`.
- Remove leftover files from macOS and Windows.
- Heuristically remove unreferenced files that no project data appears to use.
- Convert WAV sounds to MP3.
- Convert OGG sounds to MP3 (when the MP3 copy is at least 10% smaller).
- Strip metadata from MP3 files.
- Losslessly optimize PNG images, including PNG images embedded in SVG files.
- Convert opaque PNG costumes to JPG when it is at least 10% smaller.
- Downscale images larger than twice the stage dimensions.
- Clean up SVG costumes and round path numbers.
- Convert TTF and OTF custom fonts to WOFF2.
- Recompress the project archive more aggressively.

The optimizer keeps a copy of the original project untouched and lets you download the optimized result. It saves the optimization details inside the new file, so Blokko can show what changed when the project is opened again.

The unreferenced-file check is a heuristic. Projects may contain references that Blokko cannot recognize, so you should probably review the result for yourself before relying on it to remove files.

Converted or edited assets may retain their original Scratch `assetId` even when their content changes or their filename extension changes. Blokko doesn't recompute the MD5 asset IDs, so external caching or deduplication tools that rely on the IDs matching the content may treat those assets as stale.

## How it works

Blokko is a client-side Svelte 5 app built with Vite. Project files are opened with JSZip and analyzed in web workers so the interface stays responsive.

It uses browser and WebAssembly libraries for conversion and compression tasks, including (but not limited to):

- JSZip for project archives
- LAME for MP3 encoding
- OGG and WAV decoders
- jsquash for JPEG and PNG processing
- SVGO for SVG cleanup
- woff2-encoder for custom fonts
- Chart.js for project statistics
- Material 3 Web components for the interface

No project upload service is used! Opening a local file happens entirely in your browser. When you enter a public project URL, Blokko downloads that project's public data and assets from the corresponding service.

## Run it locally

Requirements:

- Node.js
- npm
- a [computer](https://en.wikipedia.org/wiki/Personal_computer)
- a [human brain](https://en.wikipedia.org/wiki/Human_brain)

```bash
npm install
npm run dev
```

Vite will print the local development URL in the terminal

To create a production build:

```bash
npm run build
```

To preview that build:

```bash
npm run preview
```