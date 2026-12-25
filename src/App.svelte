<script>
  import {
    createExtensionMetadata,
    getExtensionSourceLabel,
    lookUpExtensionMetadata,
  } from "./extensions.js";
  import { getStatDetail } from "./stat-details.js";
import { summarizeProject } from "./project.js";
  import JSZip from "jszip";
  import { protobufToJson, protobufToPMP } from "pmp-protobuf";
  // crime against svelte:
  import "@material/web/button/filled-button.js";
  import "@material/web/button/filled-tonal-button.js";
  import "@material/web/button/outlined-button.js";
  import "@material/web/button/text-button.js";
  import "@material/web/checkbox/checkbox.js";
  import "@material/web/divider/divider.js";
  import "@material/web/dialog/dialog.js";
  import "@material/web/icon/icon.js";
  import "@material/web/iconbutton/icon-button.js";
  import "@material/web/labs/card/filled-card.js";
  import "@material/web/labs/card/outlined-card.js";
  import "@material/web/list/list.js";
  import "@material/web/list/list-item.js";
  import "@material/web/progress/linear-progress.js";
  import "@material/web/select/outlined-select.js";
  import "@material/web/select/select-option.js";
  import "@material/web/tabs/primary-tab.js";
  import "@material/web/tabs/tabs.js";
  import "@material/web/textfield/outlined-text-field.js";
  import { styles as typescaleStyles } from "@material/web/typography/md-typescale-styles.js";
  import { ArcElement, Chart, Legend, PieController, Tooltip } from "chart.js";
  import { onDestroy, tick } from "svelte";
  import { quartOut } from "svelte/easing";
  import { Tween } from "svelte/motion";

  Chart.register(PieController, ArcElement, Tooltip, Legend);
  document.adoptedStyleSheets = [
    ...document.adoptedStyleSheets,
    typescaleStyles.styleSheet,
  ];

  const initialStats = {
    blocks: 0,
    scripts: 0,
    sprites: 0,
    extensions: 0,
    media: 0,
  };
  const numberFormatter = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  });
  const urlsExamples = [
    "https://scratch.mit.edu/projects/...",
    "https://studio.penguinmod.com/#...",
  ];
  const settingsStorageKey = "blokko-optimizer-settings";
  const optionKeys = [
    "blockIds",
    "junk",
    "unreferenced",
    "maxCompression",
    "mp3",
    "ogg",
    "mp3Tags",
    "png",
    "jpg",
    "downscale",
    "svg",
    "fonts",
  ];
  const defaultOptions = {
    blockIds: true,
    junk: true,
    unreferenced: false,
    maxCompression: true,
    mp3: false,
    ogg: false,
    bitrate: 128,
    mp3Tags: true,
    png: true,
    jpg: false,
    jpgQuality: 85,
    jpgSubsample: false,
    downscale: false,
    svg: false,
    fonts: false,
  };
  let project = $state(null);
  const animatedStats = new Tween(
    { ...initialStats },
    { duration: 1500, easing: quartOut },
  );

  // should probably re-do this later
  let originalUrl = $state("");
  let packagedUrl = $state("");
  let packagedName = $state("");
  let conversionResults = $state(null);
  let options = $state({ ...defaultOptions });
  let optimizeDialog = $state(null);
  let optimizePage = $state("options");
  let optimizeError = $state("");
  let sidebarOpen = $state(false);
  let sidebarPosition = $state({ x: 0, y: 0 });
  let sidebarIsDragging = $state(false);
  let sidebarDrag = null;
  let loading = $state(false);
  let importingUrl = $state(false);
  let urlImportProgress = $state({
    value: 0,
    status: "Downloading project data...",
    receivedBytes: 0,
    totalBytes: null,
  });
  let projectUrl = $state("");
  let urlDialog = $state(null);
  let animatedUrlPlaceholder = $state(urlsExamples[0]);
  let urlPlaceholderAnimationId = 0;
  let urlPlaceholderTimer;
  let resolveUrlPlaceholderPause;
  let loadProgress = $state(0);
  let loadStatus = $state("");
  let converting = $state(false);
  let conversionProgress = $state(0);
  let conversionItemProgress = $state(null);
  let conversionStatus = $state("");
  let error = $state("");
  let search = $state("");
  let activeChart = $state("Categories");
  let dragOver = $state(false);
  let fileInput = $state(null);
  let toast = $state("");
  let pieTooltip = $state(null);
  let pieTooltipPosition = $state({ x: 0, y: 0 });
  let pieTooltipTarget = { x: 0, y: 0 };
  let pieTooltipFrame = 0;
  let pieTooltipPinned = false;
  let pieCanvas = $state(null);
  let pieChart;
  let spriteColors = $state({});
  let extensionMetadata = $state([]);
  let extensionLookupBusy = $state(false);
  let extensionLookupId = 0;
  let cancelActiveLoad;
  let projectWorker;
  let activeLoadId = 0;
  let conversionWorker;

  const browseSources = [
    { id: "scratch", label: "Scratch" },
    { id: "penguinmod", label: "PenguinMod" },
  ];
  const scratchPageSize = 16;
  const PMapi = "https://projects.penguinmod.com/api/v1/projects";
  let browseDialog = $state(null);
  let browseScroller = $state(null);
  let browseSource = $state("scratch");
  let browseQuery = $state("");
  let browseItems = $state([]);
  let browseLoading = $state(false);
  let browseDone = $state(false);
  let browseError = $state("");
  let browseNotice = $state("");
  let browseOpening = $state("");
  let browsePage = $state(0);
  let browsePreviews = $state({});
  let browseRequestId = 0;
  let browseAppliedQuery = "";
  let browseSearchTimer;
  const activeBrowseSource = $derived(
    browseSources.find((source) => source.id === browseSource) ??
      browseSources[0],
  );

  function startSidebarDrag(event) {
    if (event.button !== 0 || event.isPrimary === false) return;
    const sidebar = event.currentTarget.closest(".optimize-sidebar");
    if (!sidebar) return;
    event.preventDefault();
    const rect = sidebar.getBoundingClientRect();
    sidebarDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      rect,
      position: { ...sidebarPosition },
    };
    sidebarIsDragging = true;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveSidebar(event) {
    if (!sidebarDrag || event.pointerId !== sidebarDrag.pointerId) return;
    const dx = event.clientX - sidebarDrag.startX;
    const dy = event.clientY - sidebarDrag.startY;
    const minX = sidebarDrag.position.x - sidebarDrag.rect.left;
    const maxX = sidebarDrag.position.x + window.innerWidth - sidebarDrag.rect.right;
    const minY = sidebarDrag.position.y - sidebarDrag.rect.top;
    const maxY = sidebarDrag.position.y + window.innerHeight - sidebarDrag.rect.bottom;
    sidebarPosition = {
      x: Math.min(Math.max(sidebarDrag.position.x + dx, minX), maxX),
      y: Math.min(Math.max(sidebarDrag.position.y + dy, minY), maxY),
    };
  }

  function endSidebarDrag(event) {
    if (!sidebarDrag || event.pointerId !== sidebarDrag.pointerId) return;
    sidebarDrag = null;
    sidebarIsDragging = false;
  }

  const stats = $derived(
    project
      ? [
          {
            key: "blocks",
            label: "Blocks",
            value: project.blocks,
            detail: getStatDetail("blocks", project.blocks),
          },
          {
            key: "scripts",
            label: "Scripts",
            value: project.scripts,
            detail: "top-level scripts",
          },
          {
            key: "sprites",
            label: "Sprites",
            value: project.sprites,
            detail: `not including the stage`,
          },
          {
            key: "extensions",
            label: "Extensions",
            value: project.extensions.length,
            detail: "used by this project",
          },
          {
            key: "media",
            label: "Media assets",
            value: project.costumes + project.sounds,
            detail: "(this gets replaced later)",
          },
        ].map((item) => ({
          ...item,
          digits: Math.max(1, formatNumber(item.value).replace(/\./g, "").length),
        }))
      : [],
  );
  const filteredExtensions = $derived(
    extensionMetadata.filter((item) =>
      `${item.name} ${item.id}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    ),
  );
  const optimizable = $derived(project?.optimizable ?? {});
  const availability = $derived(
    computeAvailability(optimizable, Boolean(project?.hasArchive)),
  );
  const bitrateOwner = $derived(
    options.ogg && availability.ogg
      ? "ogg"
      : options.mp3 && availability.mp3
        ? "mp3"
        : "",
  );
  const optimizationGroups = $derived([
    {
      title: "Project data",
      items: [
        {
          key: "blockIds",
          label: "Shorten block IDs",
          detail: availability.blockIds
            ? `Rewrites the IDs of ${plural(optimizable.blockCount, "block")} to a few characters. Nothing changes in the editor.`
            : "Block IDs are already short.",
        },
        {
          key: "junk",
          label: "Remove junk files",
          detail: availability.junk
            ? `Deletes ${plural(optimizable.junk, "leftover file")} from macOS and Windows, like __MACOSX folders.`
            : "No junk files found.",
        },
        {
          key: "unreferenced",
          label: "Remove unused files",
          detail: availability.unreferenced
            ? `Heuristically deletes ${plural(optimizable.unreferenced, "file")} that nothing in the project appears to reference, including extra files added by other tools.`
            : "No unreferenced files were found by the heuristic check.",
        },
        {
          key: "maxCompression",
          label: "Compress the archive harder",
          detail:
            "Uses maximum ZIP compression and stores PNG, JPG and MP3 files as they are.",
        },
      ],
    },
    {
      title: "Sounds",
      items: [
        {
          key: "mp3",
          label: "Convert WAV sounds to MP3",
          lossy: true,
          detail: availability.mp3
            ? `Converts ${plural(optimizable.wavs, "WAV sound")}. Mono sounds are encoded as mono, and sounds that wouldn't get smaller stay as WAVs.`
            : "No WAV sounds in this project.",
        },
        {
          key: "ogg",
          label: "Convert OGG sounds to MP3",
          lossy: true,
          detail: availability.ogg
            ? `Converts ${plural(optimizable.oggs, "OGG sound")}. OGG is already compressed, so a sound only converts when the MP3 is at least 10% smaller.`
            : "No OGG sounds in this project.",
        },
        {
          key: "mp3Tags",
          label: "Strip MP3 metadata",
          detail: availability.mp3Tags
            ? `Removes tags and cover art from ${plural(optimizable.mp3s, "MP3 sound")} without touching the audio.`
            : "No MP3 sounds in this project.",
        },
      ],
    },
    {
      title: "Images",
      items: [
        {
          key: "png",
          label: "Optimize PNGs",
          detail: availability.png
            ? `Re-encodes ${plural((optimizable.pngs ?? 0) + (optimizable.embeddedImages ?? 0), "PNG")}, including ones inside SVGs, with no quality loss.`
            : "No PNG images in this project.",
        },
        {
          key: "jpg",
          label: "Convert opaque PNGs to JPG",
          lossy: true,
          detail: availability.jpg
            ? "Converts images without transparency and keeps the PNG when JPG isn't at least 10% smaller."
            : "No opaque PNG images in this project.",
        },
        {
          key: "downscale",
          label: "Downscale oversized images",
          lossy: true,
          detail: availability.downscale
            ? `Shrinks ${plural(optimizable.oversizedPngs, "image")} larger than twice the stage size while keeping the same size on stage.`
            : "No PNG is larger than twice the stage size.",
        },
        {
          key: "svg",
          label: "Optimize SVG costumes",
          lossy: true,
          detail: availability.svg
            ? `Cleans up ${plural(optimizable.svgs, "SVG")} and rounds path numbers to three decimals.`
            : "No SVG costumes in this project.",
        },
      ],
    },
    {
      title: "Fonts",
      items: [
        {
          key: "fonts",
          label: "Convert fonts to WOFF2",
          detail: availability.fonts
            ? `Converts ${plural(optimizable.fonts, "TTF or OTF font")}.`
            : "No TTF or OTF fonts in this project.",
        },
      ],
    },
  ]);
  const availableOptionKeys = $derived(
    optionKeys.filter((key) => availability[key]),
  );
  const selectedCount = $derived(
    availableOptionKeys.filter((key) => options[key]).length,
  );
  const allSelected = $derived(
    availableOptionKeys.length > 0 &&
      availableOptionKeys.every((key) => options[key]),
  );
  const optimizeHeadline = $derived(
    optimizePage === "done" && conversionResults
      ? "Optimization complete"
      : "Optimize project",
  );
  const chartData = $derived(getChartData());
  const chartTotal = $derived(
    chartData.reduce((sum, item) => sum + item.value, 0),
  );
  const compact = $derived(Boolean(project) && !loading);
  const chartOptions = ["Categories", "Sprites", "Media", "Extensions"];
  const bitrateOptions = [64, 96, 128, 160, 192, 224, 256, 320];
  const jpgQualityOptions = [70, 75, 80, 85, 90, 95];
  const chartColors = [
    "#4C97FF",
    "#9966FF",
    "#CF63CF",
    "#FFBF00",
    "#FFAB19",
    "#5CB1D6",
    "#59C059",
    "#FF8C1A",
    "#FF661A",
    "#FF6680",
    "#2BBE8C",
    "#758195",
  ];

  $effect(() => {
    const canvas = pieCanvas;
    const items = chartData;
    const total = chartTotal;
    if (!canvas || !total) {
      pieChart?.destroy();
      pieChart = undefined;
      clearPieTooltip();
      return;
    }

    const frame = requestAnimationFrame(() => {
      if (!canvas.isConnected || canvas !== pieCanvas) return;
      renderPieChart(canvas, items, total);
    });
    return () => cancelAnimationFrame(frame);
  });

  function renderPieChart(canvas, items, total) {
    if (pieChart && pieChart.canvas !== canvas) {
      pieChart.destroy();
      pieChart = undefined;
    }

    const sliceBorder =
      getComputedStyle(document.documentElement)
        .getPropertyValue("--md-sys-color-surface-container-low")
        .trim() || "#ffffff";
    const data = {
      labels: items.map((item) => item.label),
      datasets: [
        {
          data: items.map((item) => item.value),
          backgroundColor: items.map((item) => item.chartColor ?? item.color),
          borderColor: sliceBorder,
          borderWidth: 1,
          hoverBorderWidth: 1,
          hoverOffset: 7,
        },
      ],
    };
    const externalTooltip = (context) =>
      updatePieTooltip(context.chart, context.tooltip, items, total);

    if (!pieChart) {
      pieChart = new Chart(canvas, {
        type: "pie",
        data,
        options: {
          responsive: true,
          maintainAspectRatio: false,
          devicePixelRatio: window.devicePixelRatio || 1,
          animation: {
            duration: 480,
            easing: "easeOutQuart",
            animateRotate: true,
            animateScale: true,
          },
          interaction: { mode: "nearest", intersect: true },
          events: ["mousemove", "mouseout", "click", "touchstart", "touchmove"],
          onHover: (event, activeElements) => {
            if (event.native?.type?.startsWith("touch"))
              pieTooltipPinned = activeElements.length > 0;
            else if (event.native?.type === "mousemove")
              pieTooltipPinned = false;
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              enabled: false,
              external: externalTooltip,
              callbacks: {
                label: (context) => {
                  const value = Number(context.raw) || 0;
                  const percent = total
                    ? ((value / total) * 100).toFixed(1)
                    : "0.0";
                  return `${formatNumber(value)} (${percent}%)`;
                },
              },
            },
          },
        },
      });
      return;
    }

    pieChart.data = data;
    pieChart.options.plugins.tooltip.external = externalTooltip;
    pieChart.options.plugins.tooltip.callbacks.label = (context) => {
      const value = Number(context.raw) || 0;
      const percent = total ? ((value / total) * 100).toFixed(1) : "0.0";
      return `${formatNumber(value)} (${percent}%)`;
    };
    pieChart.update();
  }

  onDestroy(() => {
    stopUrlPlaceholderAnimation();
    clearTimeout(browseSearchTimer);
    animatedStats.set(animatedStats.current, { duration: 0 });
    pieChart?.destroy();
    projectWorker?.terminate();
    conversionWorker?.terminate();
  });

  function getChartData() {
    if (!project) return [];
    if (activeChart === "Sprites")
      return project.targetStats
        .filter((target) => !target.isStage)
        .slice()
        .sort((a, b) => b.blocks - a.blocks)
        .slice(0, 10)
        .map((target) => {
          const color = spriteColors[target.index];
          return {
            label: target.name,
            value: target.blocks,
            color: color ?? "#758195",
          };
        });
    if (activeChart === "Media")
      return [
        { label: "Costumes", value: project.costumes, color: chartColors[1] },
        { label: "Sounds", value: project.sounds, color: chartColors[2] },
        { label: "Fonts", value: project.fonts, color: chartColors[5] },
      ];
    if (activeChart === "Extensions")
      return project.extensionStats
        .slice()
        .sort((a, b) => b.value - a.value)
        .slice(0, 10)
        .map((item) => {
          const metadata = extensionMetadata.find(
            (extension) => extension.id === item.label,
          );
          return {
            ...item,
            label: metadata?.name,
            color: metadata?.color ?? "#2BBE8C",
          };
        });
    return project.categories;
  }

  function setPieTooltipPosition(event, snap = false) {
    pieTooltipTarget = {
      x: Math.max(8, Math.min(event.clientX + 14, window.innerWidth - 190)),
      y: Math.max(8, Math.min(event.clientY + 14, window.innerHeight - 90)),
    };
    if (snap) pieTooltipPosition = { ...pieTooltipTarget };
    if (!pieTooltipFrame)
      pieTooltipFrame = requestAnimationFrame(animatePieTooltip);
  }

  function animatePieTooltip() {
    const x =
      pieTooltipPosition.x + (pieTooltipTarget.x - pieTooltipPosition.x) * 0.22;
    const y =
      pieTooltipPosition.y + (pieTooltipTarget.y - pieTooltipPosition.y) * 0.22;
    pieTooltipPosition = { x, y };
    if (
      Math.abs(pieTooltipTarget.x - x) > 0.5 ||
      Math.abs(pieTooltipTarget.y - y) > 0.5
    )
      pieTooltipFrame = requestAnimationFrame(animatePieTooltip);
    else pieTooltipFrame = 0;
  }

  function showPieTooltip(event, item) {
    const isFirstShow = !pieTooltip;
    pieTooltip = { ...item, percent: (item.share * 100).toFixed(1) };
    setPieTooltipPosition(event, isFirstShow);
  }

  function updatePieTooltip(chart, tooltip, items, total) {
    if (!tooltip || tooltip.opacity === 0) {
      if (!pieTooltipPinned) pieTooltip = null;
      return;
    }
    const point = tooltip.dataPoints?.[0];
    const item = point && items[point.dataIndex];
    if (!item) return;
    const rect = chart.canvas.getBoundingClientRect();
    showPieTooltip(
      {
        clientX: rect.left + tooltip.caretX,
        clientY: rect.top + tooltip.caretY,
      },
      { ...item, share: total ? item.value / total : 0 },
    );
  }

  function clearPieTooltip() {
    pieTooltipPinned = false;
    pieTooltip = null;
  }

  function handleChartTab(event) {
    const option = chartOptions[event.currentTarget.activeTabIndex];
    if (option && option !== activeChart) selectChart(option);
  }

  function computeAvailability(info, hasArchive) {
    return {
      blockIds: Boolean(info?.blockIds),
      junk: (info?.junk ?? 0) > 0,
      unreferenced: (info?.unreferenced ?? 0) > 0,
      maxCompression: Boolean(hasArchive),
      mp3: (info?.wavs ?? 0) > 0,
      ogg: (info?.oggs ?? 0) > 0,
      mp3Tags: (info?.mp3s ?? 0) > 0,
      png: (info?.pngs ?? 0) + (info?.embeddedImages ?? 0) > 0,
      jpg: (info?.opaquePngs ?? 0) + (info?.embeddedImages ?? 0) > 0,
      downscale: (info?.oversizedPngs ?? 0) > 0,
      svg: (info?.svgs ?? 0) > 0,
      fonts: (info?.fonts ?? 0) > 0,
    };
  }

  function readSavedSettings() {
    try {
      const saved = JSON.parse(
        localStorage.getItem(settingsStorageKey) ?? "null",
      );
      return saved && typeof saved === "object" && !Array.isArray(saved)
        ? saved
        : {};
    } catch {
      return {};
    }
  }

  function isLockedDefault(key, currentAvailability) {
    return defaultOptions[key] === true && !currentAvailability[key];
  }

  function saveSettings() {
    const saved = readSavedSettings();
    for (const key of Object.keys(defaultOptions))
      if (!isLockedDefault(key, availability)) saved[key] = options[key];
    try {
      localStorage.setItem(settingsStorageKey, JSON.stringify(saved));
    } catch {
      return;
    }
  }

  function setOption(key, value) {
    clearConvertedDownload();
    options[key] = value;
    saveSettings();
  }

  function toggleAllOptions() {
    clearConvertedDownload();
    const select = !allSelected;
    for (const key of availableOptionKeys) options[key] = select;
    saveSettings();
  }

  function resetOptimizer(nextProject) {
    const saved = readSavedSettings();
    const nextAvailability = computeAvailability(
      nextProject?.optimizable,
      nextProject?.hasArchive,
    );
    const next = { ...defaultOptions };
    for (const key of Object.keys(defaultOptions)) {
      if (typeof saved[key] !== typeof defaultOptions[key]) continue;
      if (isLockedDefault(key, nextAvailability)) continue;
      next[key] = saved[key];
    }
    if (!bitrateOptions.includes(next.bitrate))
      next.bitrate = defaultOptions.bitrate;
    if (!jpgQualityOptions.includes(next.jpgQuality))
      next.jpgQuality = defaultOptions.jpgQuality;
    options = next;
    optimizePage = "options";
    optimizeError = "";
    sidebarOpen = false;
    conversionResults = getStoredOptimizationResults(nextProject);
  }

  function getStoredOptimizationResults(sourceProject) {
    const metadata = sourceProject?.optimization;
    if (!metadata) return null;
    const compressionStep = metadata.steps.find(
      (step) => step.key === "compression",
    );
    return {
      overall: getSavingsPercent(metadata.originalBytes, sourceProject.size),
      before: metadata.originalBytes,
      after: sourceProject.size,
      steps: metadata.steps,
      compression: compressionStep
        ? {
            saved: compressionStep.saved,
            percent: metadata.originalBytes
              ? (compressionStep.saved / metadata.originalBytes) * 100
              : 0,
          }
        : null,
      optimizedAt: metadata.optimizedAt,
    };
  }

  function plural(count, word) {
    return `${formatNumber(count ?? 0)} ${word}${count === 1 ? "" : "s"}`;
  }

  function selectChart(option) {
    activeChart = option;
    clearPieTooltip();
    if (option === "Sprites") void loadSpriteColors();
  }

  function loadSpriteColors() {
    if (project) spriteColors = project.spriteColors ?? {};
  }

  function formatNumber(value) {
    return numberFormatter.format(Math.round(Number(value) || 0));
  }

  function animateStats(analyzed) {
    animatedStats.set({ ...initialStats }, { duration: 0 });
    animatedStats.set({
      blocks: analyzed.blocks,
      scripts: analyzed.scripts,
      sprites: analyzed.sprites,
      extensions: analyzed.extensions.length,
      media: analyzed.costumes + analyzed.sounds,
    });
  }

  function formatBytes(bytes) {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function exportProjectStatsCsv() {
    if (!project) return;
    const rows = [["Section", "Metric", "Target", "Value", "Details"]];
    const addRow = (section, metric, target = "", value = "", details = "") =>
      rows.push([section, metric, target, value, details]);

    addRow("Project", "Title", "", project.name);
    addRow("Project", "Platform", "", project.platform);
    addRow("Project", "File size", "", project.size, "bytes");
    for (const stat of stats)
      addRow("Summary", stat.label, "", stat.value, stat.detail);
    addRow("At a glance", "Variables", "", project.variables);
    addRow("At a glance", "Lists", "", project.lists);
    addRow("At a glance", "Custom fonts", "", project.fonts);
    addRow("At a glance", "Stage size", "", project.stageSize);

    for (const category of project.categories)
      addRow("Block category", category.label, "", category.value);
    for (const extension of project.extensionStats)
      addRow("Extension", extension.label, "", extension.value, "blocks used");

    for (const target of project.targetStats) {
      const targetType = target.isStage ? "Stage" : "Sprite";
      for (const [metric, value] of [
        ["Blocks", target.blocks],
        ["Scripts", target.scripts],
        ["Variables", target.variables],
        ["Lists", target.lists],
        ["Costumes", target.costumes],
        ["Sounds", target.sounds],
      ]) addRow(targetType, metric, target.name, value);
      for (const [category, value] of target.categories)
        addRow("Target block category", category, target.name, value);
    }

    for (const asset of project.audioAssets)
      addRow(
        "Audio asset",
        asset.name,
        asset.target,
        asset.rate && asset.samples ? (asset.samples / asset.rate).toFixed(2) : "",
        `${asset.filename}; ${asset.rate} Hz; ${asset.samples} samples; ${asset.available ? "available" : "missing"}`,
      );
    for (const asset of project.imageAssets)
      addRow(
        "Image asset",
        asset.name,
        asset.target,
        asset.transparent === null ? "unknown transparency" : asset.transparent ? "transparent" : "opaque",
        `${asset.filename}; ${asset.available ? "available" : "missing"}`,
      );
    for (const asset of project.svgAssets)
      addRow(
        "SVG asset",
        asset.name,
        asset.target,
        "SVG",
        `${asset.filename}; ${asset.available ? "available" : "missing"}`,
      );

    const csv = rows
      .map((row) =>
        row
          .map((value) => {
            const cell = String(value ?? "");
            const safeCell = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
            return `"${safeCell.replaceAll('"', '""')}"`;
          })
          .join(","),
      )
      .join("\r\n");
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${makeSafeProjectName(project.name, "project")}-stats.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function setError(message = "") {
    error = message;
  }

  function showToast(message) {
    toast = message;
    setTimeout(() => (toast = ""), 2400);
  }

  async function handleProjectInput(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    await loadProject(file);
  }

  async function importProjectUrl() {
    if (importingUrl || !projectUrl.trim()) return;
    importingUrl = true;
    error = "";
    urlImportProgress = {
      value: 0,
      status: "Downloading project data...",
      receivedBytes: 0,
      totalBytes: null,
    };
    try {
      const url = new URL(projectUrl.trim());
      if (url.protocol !== "https:") throw new Error("use an HTTPS project URL");
      const scratch = url.hostname === "scratch.mit.edu"
        ? url.pathname.match(/^\/projects\/(\d+)\/?$/)?.[1]
        : undefined;
      const PMstudio = url.hostname === "studio.penguinmod.com" && /^\/(?:editor\.html)?\/?$/i.test(url.pathname)
        ? url.hash.match(/^#(\d+)(?:[?&].*)?$/)?.[1]
        : undefined;
      const PMprojects = url.hostname === "projects.penguinmod.com"
        ? url.pathname.match(/^\/(\d+)\/?$/)?.[1]
        : undefined;
      let file;
      let projectTitle;
      if (scratch) {
        const fetchedProject = await fetchScratchProject(scratch);
        file = fetchedProject.file;
        projectTitle = fetchedProject.title;
      } else if (PMstudio || PMprojects) {
        const fetchedProject = await fetchPenguinModProject(PMstudio || PMprojects);
        file = fetchedProject.file;
        projectTitle = fetchedProject.title;
      } else throw new Error("enter a valid Scratch or PenguinMod project URL");
      const projectLoading = loadProject(file, projectTitle);
      await tick();
      void urlDialog?.close();
      await projectLoading;
    } catch (exception) {
      error = exception.message || "couldn't download this project";
    } finally {
      importingUrl = false;
    }
  }

  function openUrlDialog() {
    if (converting) return;
    error = "";
    void urlDialog?.show();
  }

  function closeUrlDialog() {
    if (!importingUrl) void urlDialog?.close();
  }

  function handleMaterialButtonKeydown(event) {
    if (
      event.composedPath()[0] !== event.currentTarget ||
      event.currentTarget.disabled ||
      (event.key !== "Enter" && event.key !== " ") ||
      event.repeat
    )
      return;
    event.preventDefault();
    event.currentTarget.click();
  }

  function handleUrlDialogCancel(event) {
    if (importingUrl) event.preventDefault();
  }

  function createUrlProgressTracker() {
    let completedDataRequests = 0;
    let completedAssets = 0;
    let totalAssets = null;
    let receivedBytes = 0;
    let phase = "project";
    const requests = new Map();

    function update() {
      const requestValues = [...requests.values()];
      const currentRequests = requestValues.filter((request) =>
        phase === "assets" ? request.isAsset : !request.isAsset,
      );
      const completedCurrentRequests =
        phase === "assets" ? completedAssets : completedDataRequests;
      const totalCurrentRequests = phase === "assets" ? totalAssets : 2;
      const partialRequests = currentRequests.reduce((sum, request) => {
        if (request.completed || request.totalBytes === null) return sum;
        if (request.totalBytes === 0) return sum;
        return sum + Math.min(1, request.loadedBytes / request.totalBytes);
      }, 0);
      const expectedRequestCount = totalAssets === null ? 2 : 2 + totalAssets;
      const hasCompleteByteTotals =
        requestValues.length === expectedRequestCount &&
        requestValues.every((request) => request.totalBytes !== null);
      const totalBytes = hasCompleteByteTotals
        ? requestValues.reduce((sum, request) => sum + request.totalBytes, 0)
        : null;
      urlImportProgress = {
        value:
          totalCurrentRequests === 0
            ? 1
            : Math.min(
                1,
                (completedCurrentRequests + partialRequests) /
                  totalCurrentRequests,
              ),
        status:
          phase === "assets"
            ? `Downloading assets (${completedAssets} of ${totalAssets})...`
            : `Downloading project data (${completedDataRequests} of 2 requests)...`,
        receivedBytes,
        totalBytes,
      };
    }

    return {
      begin(id, isAsset) {
        requests.set(id, {
          loadedBytes: 0,
          totalBytes: null,
          completed: false,
          isAsset,
        });
        update();
      },
      report(id, loadedBytes, totalBytes) {
        const request = requests.get(id);
        if (!request) return;
        receivedBytes += loadedBytes - request.loadedBytes;
        request.loadedBytes = loadedBytes;
        if (totalBytes !== null) request.totalBytes = totalBytes;
        update();
      },
      complete(id, isAsset = false) {
        const request = requests.get(id);
        if (request) request.completed = true;
        if (isAsset) completedAssets++;
        else completedDataRequests++;
        update();
      },
      setAssetCount(count) {
        totalAssets = count;
        phase = "assets";
        update();
      },
    };
  }

  async function fetchUrlBytes(url, tracker, id, errorMessage, isAsset = false) {
    tracker.begin(id, isAsset);
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("GET", isAsset ? url : addCacheBuster(url));
      request.responseType = "arraybuffer";
      request.onprogress = (event) => {
        tracker.report(
          id,
          event.loaded,
          event.lengthComputable ? event.total : null,
        );
      };
      request.onload = (event) => {
        if (request.status < 200 || request.status >= 300) {
          reject(new Error(errorMessage));
          return;
        }
        tracker.report(
          id,
          event.loaded,
          event.lengthComputable ? event.total : null,
        );
        tracker.complete(id, isAsset);
        resolve(new Uint8Array(request.response ?? new ArrayBuffer(0)));
      };
      request.onerror = () => reject(new Error(errorMessage));
      request.onabort = () => reject(new Error("download was cancelled"));
      request.send();
    });
  }

  function addCacheBuster(url) {
    const requestUrl = new URL(url);
    requestUrl.searchParams.set(
      "_",
      `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    return requestUrl.href;
  }

  function startUrlPlaceholderAnimation() {
    stopUrlPlaceholderAnimation();
    const animationId = urlPlaceholderAnimationId;
    let exampleIndex = 0;
    void animateUrlPlaceholder(animationId, exampleIndex);
  }

  function stopUrlPlaceholderAnimation() {
    urlPlaceholderAnimationId++;
    if (urlPlaceholderTimer) clearTimeout(urlPlaceholderTimer);
    urlPlaceholderTimer = undefined;
    resolveUrlPlaceholderPause?.(false);
    resolveUrlPlaceholderPause = undefined;
    animatedUrlPlaceholder = urlsExamples[0];
  }

  async function animateUrlPlaceholder(animationId, exampleIndex) {
    const eraseCadence = [0, 3, -2, 4, -1, 2, -3];
    const typeCadence = [0, 6, -2, 3, -1, 4, -3, 2];
    while (animationId === urlPlaceholderAnimationId) {
      if (!(await pauseForUrlPlaceholder(2600, animationId))) return;
      const erasingLength = animatedUrlPlaceholder.length;
      let erasedCount = 0;
      while (animatedUrlPlaceholder.length) {
        animatedUrlPlaceholder = animatedUrlPlaceholder.slice(0, -1);
        erasedCount++;
        const eraseProgress = 1 - animatedUrlPlaceholder.length / erasingLength;
        const eraseDelay = Math.max(
          8,
          78 - Math.pow(eraseProgress, 1.5) * 70 + eraseCadence[erasedCount % eraseCadence.length],
        );
        if (!(await pauseForUrlPlaceholder(eraseDelay, animationId))) return;
      }
      exampleIndex = (exampleIndex + 1) % urlsExamples.length;
      const nextExample = urlsExamples[exampleIndex];
      for (let index = 0; index < nextExample.length; index++) {
        const character = nextExample[index];
        animatedUrlPlaceholder += character;
        const separatorPause = character === ":" || character === "#"
          ? 58
          : character === "/"
            ? 32
            : character === "."
              ? 26
              : 0;
        const typeDelay = Math.max(
          12,
          18 + Math.min(index * 0.4, 12) + typeCadence[index % typeCadence.length] + separatorPause,
        );
        if (!(await pauseForUrlPlaceholder(typeDelay, animationId))) return;
      }
    }
  }

  function pauseForUrlPlaceholder(duration, animationId) {
    return new Promise((resolve) => {
      resolveUrlPlaceholderPause = resolve;
      urlPlaceholderTimer = setTimeout(() => {
        urlPlaceholderTimer = undefined;
        resolveUrlPlaceholderPause = undefined;
        resolve(animationId === urlPlaceholderAnimationId);
      }, duration);
    });
  }

  async function fetchScratchProject(projectId) {
    const tracker = createUrlProgressTracker();
    const metadataBytes = await fetchUrlBytes(
      `https://trampoline.turbowarp.org/api/projects/${projectId}`,
      tracker,
      "metadata",
      "couldn't find that Scratch project",
    );
    const metadata = JSON.parse(new TextDecoder().decode(metadataBytes));
    if (!metadata.project_token) throw new Error("Scratch did not provide a project token");
    const projectBytes = await fetchUrlBytes(
      `https://projects.scratch.mit.edu/${projectId}?token=${encodeURIComponent(metadata.project_token)}`,
      tracker,
      "project",
      "couldn't download the Scratch project data",
    );
    const projectText = new TextDecoder().decode(projectBytes);
    const data = JSON.parse(projectText);
    const assets = new Set();
    for (const target of data.targets ?? [])
      for (const item of [...(target.costumes ?? []), ...(target.sounds ?? [])])
        if (item.md5ext) assets.add(item.md5ext);
    tracker.setAssetCount(assets.size);
    const archive = new JSZip();
    archive.file("project.json", projectText);
    await Promise.all(
      [...assets].map(async (asset) => {
        const bytes = await fetchUrlBytes(
          `https://assets.scratch.mit.edu/internalapi/asset/${encodeURIComponent(asset)}/get/`,
          tracker,
          `asset:${asset}`,
          `couldn't download Scratch asset ${asset}`,
          true,
        );
        archive.file(asset, bytes.buffer);
      }),
    );
    const blob = await archive.generateAsync({
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    return {
      file: new File([blob], `${makeSafeProjectName(metadata.title, projectId)}.sb3`, { type: "application/zip" }),
      title:
        typeof metadata.title === "string" && metadata.title
          ? metadata.title
          : projectId,
    };
  }

  async function fetchPenguinModProject(projectId) {
    const tracker = createUrlProgressTracker();
    const endpoint = "https://projects.penguinmod.com/api/v1/projects/getproject";
    const [metadataBytes, protobuf] = await Promise.all([
      fetchUrlBytes(
        `${endpoint}?projectID=${encodeURIComponent(projectId)}&requestType=metadata`,
        tracker,
        "metadata",
        "couldn't download the PenguinMod project",
      ),
      fetchUrlBytes(
        `${endpoint}?requestType=protobuf&projectID=${encodeURIComponent(projectId)}`,
        tracker,
        "protobuf",
        "couldn't download the PenguinMod project",
      ),
    ]);
    const metadata = JSON.parse(new TextDecoder().decode(metadataBytes));
    const projectData = protobufToJson(protobuf);
    const filenames = new Set();
    for (const target of projectData.targets ?? []) {
      for (const asset of [...(target.costumes ?? []), ...(target.sounds ?? [])]) {
        const filename =
          asset.md5ext ||
          (asset.assetId && asset.dataFormat
            ? `${asset.assetId}.${asset.dataFormat}`
            : "");
        if (filename) filenames.add(filename);
      }
    }
    for (const font of projectData.customFonts ?? []) {
      if (typeof font?.md5ext === "string" && font.md5ext)
        filenames.add(font.md5ext);
    }
    tracker.setAssetCount(filenames.size);
    const pmpAssets = await Promise.all(
      [...filenames].map(async (filename) => {
        const bytes = await fetchUrlBytes(
          `https://asset-cdn.penguinmod.com/file/penguinmod-warm-tier-s2-cf/${encodeURIComponent(projectId)}_${encodeURIComponent(filename)}`,
          tracker,
          `asset:${filename}`,
          `couldn't download PenguinMod asset ${filename}`,
          true,
        );
        return { id: filename, buffer: bytes.buffer };
      }),
    );
    const pmp = await protobufToPMP(protobuf, pmpAssets);
    const pmpArchive = await JSZip.loadAsync(pmp);
    const pmpBlob = await pmpArchive.generateAsync({
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    return {
      file: new File([pmpBlob], `${makeSafeProjectName(metadata.title, projectId)}.pmp`, { type: "application/zip" }),
      title:
        typeof metadata.title === "string" && metadata.title
          ? metadata.title
          : projectId,
    };
  }

  function openBrowseDialog() {
    if (converting) return;
    browseNotice = "";
    void browseDialog?.show();
    if (!browseItems.length && !browseLoading && !browseDone) resetBrowse();
  }

  function browseProjectUrl(item) {
    const projectId = encodeURIComponent(item.id);
    return item.source === "penguinmod"
      ? `https://projects.penguinmod.com/${projectId}`
      : `https://scratch.mit.edu/projects/${projectId}`;
  }

  function browseCreatorUrl(item) {
    const username = encodeURIComponent(item.author);
    return item.source === "penguinmod"
      ? `https://penguinmod.com/profile?user=${username}`
      : `https://scratch.mit.edu/users/${username}`;
  }

  function closeBrowseDialog() {
    if (!browseOpening) void browseDialog?.close();
  }

  function handleBrowseCancel(event) {
    if (browseOpening) event.preventDefault();
  }

  function handleBrowseTab(event) {
    const source = browseSources[event.currentTarget.activeTabIndex];
    if (!source || source.id === browseSource) return;
    browseSource = source.id;
    resetBrowse();
  }

  function handleBrowseSearchInput(event) {
    browseQuery = event.currentTarget.value;
    clearTimeout(browseSearchTimer);
    browseSearchTimer = setTimeout(() => {
      if (browseQuery.trim() !== browseAppliedQuery) resetBrowse();
    }, 450);
  }

  function submitBrowseSearch(event) {
    event.preventDefault();
    resetBrowse();
  }

  function clearBrowseSearch() {
    browseQuery = "";
    clearTimeout(browseSearchTimer);
    if (browseAppliedQuery) resetBrowse();
  }

  function resetBrowse() {
    clearTimeout(browseSearchTimer);
    browseRequestId++;
    browseItems = [];
    browseDone = false;
    browseError = "";
    browseNotice = "";
    browseLoading = false;
    browsePage = 0;
    browseAppliedQuery = browseQuery.trim();
    browseScroller?.scrollTo({ top: 0 });
    void loadMoreProjects();
  }

  function retryBrowse() {
    browseError = "";
    void loadMoreProjects();
  }

  async function loadMoreProjects() {
    if (browseLoading || browseDone || browseError) return;
    const requestId = browseRequestId;
    const source = browseSource;
    const query = browseAppliedQuery;
    const page = browsePage;
    browseLoading = true;
    try {
      const result =
        source === "scratch"
          ? await fetchScratchListing(query, page)
          : await fetchPenguinModListing(query, page);
      if (requestId !== browseRequestId) return;
      const known = new Set(browseItems.map((item) => item.key));
      browseItems = [
        ...browseItems,
        ...result.items.filter((item) => !known.has(item.key)),
      ];
      browsePage = page + 1;
      browseDone = result.done;
    } catch (exception) {
      if (requestId === browseRequestId)
        browseError = exception.message || "couldn't load projects";
    } finally {
      if (requestId === browseRequestId) browseLoading = false;
    }
  }

  function watchEnd(node) {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          void loadMoreProjects();
      },
      { root: node.closest(".browse-scroll"), rootMargin: "0px 0px 320px 0px" },
    );
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }

  async function fetchJson(url, errorMessage) {
    let response;
    try {
      response = await fetch(url);
    } catch {
      throw new Error(errorMessage);
    }
    if (!response.ok) throw new Error(errorMessage);
    try {
      return await response.json();
    } catch {
      throw new Error(errorMessage);
    }
  }

  async function fetchBytes(url, errorMessage) {
    let response;
    try {
      response = await fetch(url);
    } catch {
      throw new Error(errorMessage);
    }
    if (!response.ok) throw new Error(errorMessage);
    return new Uint8Array(await response.arrayBuffer());
  }

  async function fetchScratchListing(query, page) {
    const params = new URLSearchParams({
      limit: String(scratchPageSize),
      offset: String(page * scratchPageSize),
      language: "en",
      q: query || "*",
    });
    const results = await fetchJson(
      `https://www.allorigins.net/api?address=${encodeURIComponent(`https://api.scratch.mit.edu/explore/projects?${params}`)}`,
      "couldn't load Scratch projects",
    );
    if (!Array.isArray(results))
      throw new Error("Scratch sent back something unexpected");
    return {
      items: results.map((item) => ({
        key: `scratch:${item.id}`,
        source: "scratch",
        id: String(item.id),
        title: item.title?.trim() || String(item.id),
        author: item.author?.username ?? "",
        thumbnail: item.images?.["216x163"] ?? item.image ?? "",
        views: item.stats?.views ?? null,
        loves: item.stats?.loves ?? null,
      })),
      done: results.length < scratchPageSize,
    };
  }

  async function fetchPenguinModListing(query, page) {
    const params = new URLSearchParams({ page: String(page), query });
    if (query) params.set("reverse", "false");
    else params.set("type", "newest");
    const results = await fetchJson(
      `${PMapi}/searchprojects?${params}`,
      "couldn't load PenguinMod projects",
    );
    if (!Array.isArray(results))
      throw new Error("PenguinMod sent back something unexpected");
    return {
      items: results.map((item) => ({
        key: `penguinmod:${item.id}`,
        source: "penguinmod",
        id: String(item.id),
        title: item.title?.trim() || String(item.id),
        author: item.author?.username ?? "",
        thumbnail: `${PMapi}/getproject?projectID=${encodeURIComponent(item.id)}&requestType=thumbnail`,
        views: item.views ?? null,
        loves: item.loves ?? null,
      })),
      done: results.length === 0,
    };
  }

  async function fetchScratchProjectData(projectId) {
    const metadata = await fetchJson(
      addCacheBuster(
        `https://trampoline.turbowarp.org/api/projects/${encodeURIComponent(projectId)}`,
      ),
      "couldn't find that Scratch project",
    );
    if (!metadata.project_token)
      throw new Error("Scratch did not provide a project token");
    const data = await fetchJson(
      addCacheBuster(
        `https://projects.scratch.mit.edu/${encodeURIComponent(projectId)}?token=${encodeURIComponent(metadata.project_token)}`,
      ),
      "couldn't download the Scratch project data",
    );
    if (!Array.isArray(data.targets) || !data.targets.length)
      throw new Error("this project uses an old format that can't be inspected");
    return data;
  }

  async function fetchPenguinModProjectData(projectId) {
    const protobuf = await fetchBytes(
      addCacheBuster(
        `${PMapi}/getproject?requestType=protobuf&projectID=${encodeURIComponent(projectId)}`,
      ),
      "couldn't download the PenguinMod project",
    );
    let data;
    try {
      data = protobufToJson(protobuf);
    } catch {
      throw new Error("couldn't read the PenguinMod project data");
    }
    if (!Array.isArray(data?.targets) || !data.targets.length)
      throw new Error("this project has no data to inspect");
    return data;
  }

  function patchPreview(key, patch) {
    browsePreviews[key] = { ...browsePreviews[key], ...patch };
  }

  function togglePreview(item) {
    const preview = browsePreviews[item.key];
    if (preview) {
      patchPreview(item.key, { open: !preview.open });
      return;
    }
    patchPreview(item.key, {
      open: true,
      status: "loading",
      message: "Reading the project data...",
      search: "",
    });
    void loadPreview(item);
  }

  function retryPreview(item) {
    patchPreview(item.key, {
      status: "loading",
      message: "Reading the project data...",
    });
    void loadPreview(item);
  }

  function setPreviewSearch(key, value) {
    browsePreviews[key].search = value;
  }

  function filterPreviewExtensions(preview) {
    const needle = (preview.search ?? "").trim().toLowerCase();
    if (!needle) return preview.extensions;
    return preview.extensions.filter((extension) =>
      `${extension.name ?? ""} ${extension.id}`.toLowerCase().includes(needle),
    );
  }

  async function loadPreview(item) {
    try {
      const data =
        item.source === "scratch"
          ? await fetchScratchProjectData(item.id)
          : await fetchPenguinModProjectData(item.id);
      const summary = summarizeProject(data);
      const extensionURLs = data.extensionURLs ?? {};
      const vmSource =
        item.source === "penguinmod"
          ? "penguinmod"
          : summary.platform === "TurboWarp"
            ? "turbowarp"
            : "scratch";
      const unavailable = summary.extensions.map((id) => ({
        id,
        name: id,
        status: "unavailable",
      }));
      let extensions = unavailable;
      if (summary.extensions.length) {
        patchPreview(item.key, { message: "Looking up extension details..." });
        extensions = await lookUpExtensionMetadata(
          summary.extensions,
          extensionURLs,
          vmSource,
        ).catch(() => unavailable);
      }
      patchPreview(item.key, { status: "ready", summary, extensions });
    } catch (exception) {
      patchPreview(item.key, {
        status: "error",
        message: exception.message || "couldn't read this project",
      });
    }
  }

  function previewStats(summary) {
    return [
      ["Blocks", formatNumber(summary.blocks)],
      ["Scripts", formatNumber(summary.scripts)],
      ["Sprites", formatNumber(summary.sprites)],
      ["Costumes", formatNumber(summary.costumes)],
      ["Sounds", formatNumber(summary.sounds)],
      ["Variables", formatNumber(summary.variables)],
      ["Lists", formatNumber(summary.lists)],
      ["Stage", summary.stageSize],
    ];
  }

  function describeMix(categories) {
    return categories
      .slice(0, 3)
      .map((category) => `${category.label} ${formatNumber(category.value)}`)
      .join(", ");
  }

  async function openBrowsedProject(item) {
    if (browseOpening || converting) return;
    browseOpening = item.key;
    browseNotice = "";
    urlImportProgress = {
      value: 0,
      status: "Downloading project data...",
      receivedBytes: 0,
      totalBytes: null,
    };
    try {
      const fetched =
        item.source === "scratch"
          ? await fetchScratchProject(item.id)
          : await fetchPenguinModProject(item.id);
      const projectLoading = loadProject(fetched.file, fetched.title);
      await tick();
      void browseDialog?.close();
      browseOpening = "";
      await projectLoading;
    } catch (exception) {
      browseNotice = exception.message || "couldn't download this project";
    } finally {
      browseOpening = "";
    }
  }

  function makeSafeProjectName(title, fallback) {
    return (typeof title === "string" ? title : "")
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
      .trim()
      .replace(/[. ]+$/g, "") || fallback;
  }

  async function loadProject(file, displayName = "") {
    if (!file || converting) return;
    const loadId = ++activeLoadId;
    cancelActiveLoad?.();
    projectWorker?.terminate();
    loading = true;
    loadProgress = 0;
    loadStatus = "Starting project loader...";
    error = "";
    let worker;
    try {
      const extension = file.name.split(".").pop().toLowerCase();
      if (!["sb3", "pmp"].includes(extension))
        throw new Error("must be .sb3 or .pmp");
      const result = await new Promise((resolve, reject) => {
        worker = new Worker(new URL("./project.worker.js", import.meta.url), {
          type: "module",
        });
        projectWorker = worker;
        cancelActiveLoad = () => reject(new Error("project loading was cancelled"));
        worker.onmessage = ({ data: message }) => {
          if (message.id !== loadId) return;
          if (message.type === "progress") {
            loadProgress = message.value;
            loadStatus = message.status;
          } else if (message.type === "complete") {
            resolve(message);
          } else if (message.type === "error") {
            reject(new Error(message.message));
          }
        };
        worker.onerror = (event) =>
          reject(new Error(event.message || "couldn't load this project"));
        worker.postMessage({ type: "load", file, id: loadId });
      });
      if (loadId !== activeLoadId) return;
      const analyzed = {
        ...result.project,
        name: displayName || result.project.name,
        platform: extension === "pmp" ? "PenguinMod" : result.project.platform,
        file,
        spriteColors: result.spriteColors,
      };
      if (originalUrl) URL.revokeObjectURL(originalUrl);
      clearConvertedDownload();
      originalUrl = URL.createObjectURL(file);
      resetOptimizer(analyzed);
      spriteColors = result.spriteColors ?? {};
      animateStats(analyzed);
      project = analyzed;
      loadStatus = "Loading extension metadata...";
      loadProgress = 100;
      await loadExtensionMetadata(
        analyzed.extensions,
        analyzed.data.extensionURLs ?? {},
      );
      if (loadId !== activeLoadId) return;
      activeChart = "Categories";
      search = "";
      showToast(`Opened ${displayName || file.name}`);
    } catch (exception) {
      if (loadId === activeLoadId)
        error = exception.message || "couldn't read this project file";
    } finally {
      worker?.terminate();
      if (projectWorker === worker) projectWorker = null;
      if (loadId === activeLoadId) {
        cancelActiveLoad = null;
        loading = false;
        loadStatus = "";
      }
    }
  }

  async function loadExtensionMetadata(extensionIds, extensionURLs) {
    const lookupId = ++extensionLookupId;
    extensionLookupBusy = true;
    const vmSource =
      project.extension.toLowerCase() === "pmp" ||
      project.platform === "PenguinMod"
        ? "penguinmod"
        : project.platform === "TurboWarp"
          ? "turbowarp"
          : "scratch";
    extensionMetadata = createExtensionMetadata(
      extensionIds,
      extensionURLs,
      vmSource,
    );
    try {
      const results = await lookUpExtensionMetadata(
        extensionIds,
        extensionURLs,
        vmSource,
      );
      if (lookupId !== extensionLookupId) return;
      extensionMetadata = results;
    } catch (exception) {
      if (lookupId !== extensionLookupId) return;
      const reason = exception.message || "couldn't load extension metadata";
      extensionMetadata = extensionMetadata.map((extension) => ({
        ...extension,
        status: "unavailable",
        reason,
      }));
    } finally {
      if (lookupId === extensionLookupId) extensionLookupBusy = false;
    }
  }

  function handleProjectDrop(event) {
    event.preventDefault();
    dragOver = false;
    loadProject(event.dataTransfer.files[0]);
  }

  function clearConvertedDownload() {
    if (packagedUrl) URL.revokeObjectURL(packagedUrl);
    packagedUrl = "";
    packagedName = "";
    conversionResults = getStoredOptimizationResults(project);
  }

  function getActiveOptions() {
    const active = {
      bitrate: options.bitrate,
      jpgQuality: options.jpgQuality,
      jpgSubsample: options.jpgSubsample,
    };
    for (const key of optionKeys)
      active[key] = Boolean(availability[key] && options[key]);
    return active;
  }

  function openOptimizeDialog() {
    if (converting) return;
    optimizeError = "";
    optimizePage = conversionResults ? "done" : "options";
    void optimizeDialog?.show();
  }

  function closeOptimizeDialog() {
    void optimizeDialog?.close();
  }

  function reviseOptions() {
    sidebarOpen = false;
    openOptimizeDialog();
  }

  function handleBeforeUnload(event) {
    if (!converting) return;
    event.preventDefault();
    event.returnValue = "";
  }

  async function runOptimization() {
    if (!project?.hasArchive || selectedCount === 0 || converting) return;
    const sourceProject = project;
    clearConvertedDownload();
    closeOptimizeDialog();
    converting = true;
    sidebarOpen = true;
    optimizeError = "";
    conversionProgress = 0;
    conversionItemProgress = null;
    conversionStatus = "Starting optimization...";
    const conversionId = Date.now();
    const activeOptions = getActiveOptions();
    let worker;
    try {
      const result = await new Promise((resolve, reject) => {
        worker = new Worker(new URL("./conversion.worker.js", import.meta.url), {
          type: "module",
        });
        conversionWorker = worker;
        worker.onmessage = ({ data: message }) => {
          if (message.id !== conversionId) return;
          if (message.type === "progress") {
            conversionProgress = message.value;
            conversionItemProgress = message.itemProgress ?? null;
            conversionStatus = message.status;
          } else if (message.type === "complete") resolve(message);
          else if (message.type === "error") reject(new Error(message.message));
        };
        worker.onerror = (event) =>
          reject(new Error(event.message || "couldn't optimize this project"));
        worker.postMessage({
          type: "convert",
          id: conversionId,
          file: sourceProject.file,
          options: activeOptions,
        });
      });
      const { blob, steps } = result;
      if (project !== sourceProject) return;
      packagedUrl = URL.createObjectURL(blob);
      packagedName = `${sourceProject.name}-optimized.${sourceProject.extension}`;
      const compressionStep = steps.find((step) => step.key === "compression");
      conversionResults = {
        overall: getSavingsPercent(sourceProject.size, blob.size),
        before: sourceProject.size,
        after: blob.size,
        steps,
        optimizedAt: result.metadata.optimizedAt,
        compression: compressionStep
          ? {
              saved: compressionStep.saved,
              percent: sourceProject.size
                ? (compressionStep.saved / sourceProject.size) * 100
                : 0,
            }
          : null,
      };
      optimizePage = "done";
    } catch (exception) {
      optimizeError =
        exception.message ||
        "something went wrong while optimizing this project";
      optimizePage = "options";
    } finally {
      worker?.terminate();
      if (conversionWorker === worker) conversionWorker = null;
      converting = false;
      conversionStatus = "";
      conversionItemProgress = null;
    }
  }

  function getSavingsPercent(before, after) {
    return before ? ((before - after) / before) * 100 : 0;
  }

  function formatSavings(percent) {
    return `${Math.abs(percent).toFixed(1)}%`;
  }

  function formatOptimizationDate(timestamp) {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(timestamp));
  }

  function formatExactBytes(bytes) {
    const size = Math.abs(bytes);
    return size < 1024 ? `${Math.round(size)} B` : formatBytes(size);
  }

  function formatSaved(bytes) {
    if (!bytes) return "No change";
    return `${bytes > 0 ? "−" : "+"}${formatExactBytes(bytes)}`;
  }

  function formatShare(bytes, total) {
    const percent = total ? (Math.abs(bytes) / total) * 100 : 0;
    return percent > 0 && percent < 0.1 ? "<0.1%" : `${percent.toFixed(1)}%`;
  }

  function formatStepSavings(bytes, total) {
    if (!bytes) return "No change";
    return `${formatSaved(bytes)} · ${formatShare(bytes, total)}`;
  }
</script>

<svelte:head>
  <title>{project ? `${project.name} - Blokko` : "Blokko"}</title>
</svelte:head>

<svelte:window
  onbeforeunload={handleBeforeUnload}
  onpointermove={moveSidebar}
  onpointerup={endSidebarDrag}
  onpointercancel={endSidebarDrag}
/>

{#snippet digits(value)}
  {#each Array.from(String(value)) as char}<span class:one={char === "1"}>{char}</span>{/each}
{/snippet}

{#snippet urlImporter()}
  <form class="url-import" onsubmit={(event) => { event.preventDefault(); importProjectUrl(); }}>
    <md-outlined-text-field
      label="Project URL"
      type="url"
      placeholder={animatedUrlPlaceholder}
      value={projectUrl}
      oninput={(event) => (projectUrl = event.currentTarget.value)}
      required
    ></md-outlined-text-field>
    {#if importingUrl}
      <div class="url-import-progress" role="status" aria-live="polite">
        <div class="progress-row">
          <md-linear-progress
            value={urlImportProgress.value}
            aria-label="Project download progress"
          ></md-linear-progress>
          <strong class="progress-label md-typescale-label-large">
            {Math.round(urlImportProgress.value * 100)}%
          </strong>
        </div>
        <span class="md-typescale-body-small">
          {urlImportProgress.status}
          · {formatExactBytes(urlImportProgress.receivedBytes)}
          {#if urlImportProgress.totalBytes !== null}
            / {formatExactBytes(urlImportProgress.totalBytes)}
          {/if}
          received
        </span>
      </div>
    {/if}
    {#if error}<p class="url-import-error" role="alert">{error}</p>{/if}
    <span class="format-hint md-typescale-body-small">We support both Scratch and PenguinMod project URLs :D</span>
  </form>
{/snippet}

<div class="app-shell">
  <main id="top">
    <header class="top-app-bar">
      <div>
        <h1
          class="app-name {compact
            ? 'md-typescale-headline-large'
            : 'md-typescale-display-large'}"
        >
          Blokko
        </h1>
        <p class="tagline md-typescale-body-large">
          Take a looksie inside your TurboWarp or PenguinMod projects!
        </p>
      </div>
      {#if compact}
        <div class="project-actions">
          <md-filled-tonal-button role="button" tabindex="-1" onkeydown={handleMaterialButtonKeydown} disabled={converting} onclick={() => fileInput?.click()}>
            <md-icon slot="icon">refresh</md-icon>Choose another file
          </md-filled-tonal-button>
          <md-outlined-button role="button" tabindex="-1" onkeydown={handleMaterialButtonKeydown} disabled={converting} onclick={openUrlDialog}>
            <md-icon slot="icon">link</md-icon>Open from URL
          </md-outlined-button>
          <md-outlined-button role="button" tabindex="-1" onkeydown={handleMaterialButtonKeydown} disabled={converting} onclick={openBrowseDialog}>
            <md-icon slot="icon">explore</md-icon>Browse projects
          </md-outlined-button>
        </div>
      {/if}
    </header>
    <md-dialog
      bind:this={urlDialog}
      class="url-dialog"
      onopened={startUrlPlaceholderAnimation}
      onclosed={stopUrlPlaceholderAnimation}
      oncancel={handleUrlDialogCancel}
    >
      <span slot="headline">Open project from URL</span>
      <div slot="content">
        {@render urlImporter()}
      </div>
      <div slot="actions">
        <md-text-button role="button" tabindex="-1" onkeydown={handleMaterialButtonKeydown} type="button" disabled={importingUrl} onclick={closeUrlDialog}>Cancel</md-text-button>
        <md-filled-button
          role="button"
          tabindex="-1"
          onkeydown={handleMaterialButtonKeydown}
          type="button"
          disabled={importingUrl || !projectUrl.trim()}
          onclick={importProjectUrl}
        ><md-icon slot="icon">arrow_forward</md-icon>{importingUrl ? "Downloading..." : "Open URL"}</md-filled-button>
      </div>
    </md-dialog>

    <md-dialog
      bind:this={browseDialog}
      class="browse-dialog"
      oncancel={handleBrowseCancel}
    >
      <span slot="headline">Browse projects</span>
      <div slot="content" class="browse-content">
        <md-tabs
          class="browse-tabs"
          aria-label="Project source"
          onchange={handleBrowseTab}
        >
          {#each browseSources as source}
            <md-primary-tab active={browseSource === source.id}>
              {source.label}
            </md-primary-tab>
          {/each}
        </md-tabs>
        <form class="browse-search-form" onsubmit={submitBrowseSearch}>
          <md-outlined-text-field
            class="browse-search"
            label="Search projects"
            placeholder={`Search ${activeBrowseSource.label}`}
            value={browseQuery}
            oninput={handleBrowseSearchInput}
          >
            <md-icon slot="leading-icon">search</md-icon>
            {#if browseQuery}
              <md-icon-button
                slot="trailing-icon"
                role="button"
                tabindex="-1"
                onkeydown={handleMaterialButtonKeydown}
                aria-label="Clear search"
                onclick={clearBrowseSearch}
              >
                <md-icon>close</md-icon>
              </md-icon-button>
            {/if}
          </md-outlined-text-field>
        </form>
        {#if browseNotice}
          <div class="error-message md-typescale-body-medium" role="alert">
            <md-icon>error</md-icon>
            <span class="error-text">{browseNotice}</span>
            <md-icon-button
              role="button"
              tabindex="-1"
              onkeydown={handleMaterialButtonKeydown}
              aria-label="Dismiss message"
              onclick={() => (browseNotice = "")}
            >
              <md-icon>close</md-icon>
            </md-icon-button>
          </div>
        {/if}
        <div class="browse-scroll" bind:this={browseScroller}>
          {#if browseItems.length}
            <ul class="browse-list" aria-label={`${activeBrowseSource.label} projects`}>
              {#each browseItems as item (item.key)}
                {@const preview = browsePreviews[item.key]}
                {@const opening = browseOpening === item.key}
                <li class="browse-card">
                  <div class="browse-card-main">
                    <div class="browse-thumb">
                      <md-icon>image</md-icon>
                      {#if item.thumbnail}
                        <img
                          src={item.thumbnail}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          onerror={(event) => (event.currentTarget.hidden = true)}
                        />
                      {/if}
                    </div>
                    <div class="browse-info">
                      <h3 class="browse-title md-typescale-title-small">
                        <a href={browseProjectUrl(item)} target="_blank" rel="noopener noreferrer">
                          {item.title}
                        </a>
                      </h3>
                      {#if item.author}
                        <p class="browse-author md-typescale-body-small">
                          by
                          <a href={browseCreatorUrl(item)} target="_blank" rel="noopener noreferrer">
                            {item.author}
                          </a>
                        </p>
                      {/if}
                      <div class="browse-counts md-typescale-label-medium">
                        {#if item.views !== null}
                          <span title="Views"><md-icon>visibility</md-icon>{formatNumber(item.views)}</span>
                        {/if}
                        {#if item.loves !== null}
                          <span title="Loves"><md-icon>favorite</md-icon>{formatNumber(item.loves)}</span>
                        {/if}
                      </div>
                    </div>
                  </div>
                  {#if opening}
                    <div class="browse-opening" role="status" aria-live="polite">
                      <div class="progress-row">
                        <md-linear-progress
                          value={urlImportProgress.value}
                          aria-label="Project download progress"
                        ></md-linear-progress>
                        <strong class="progress-label md-typescale-label-large">
                          {Math.round(urlImportProgress.value * 100)}%
                        </strong>
                      </div>
                      <span class="muted md-typescale-body-small">{urlImportProgress.status}</span>
                    </div>
                  {/if}
                  <div class="browse-actions">
                    <md-text-button
                      role="button"
                      tabindex="-1"
                      onkeydown={handleMaterialButtonKeydown}
                      aria-expanded={Boolean(preview?.open)}
                      onclick={() => togglePreview(item)}
                    >
                      <md-icon slot="icon">bar_chart</md-icon>{preview?.open ? "Hide stats" : "Stats"}
                    </md-text-button>
                    <md-filled-tonal-button
                      role="button"
                      tabindex="-1"
                      onkeydown={handleMaterialButtonKeydown}
                      disabled={Boolean(browseOpening)}
                      onclick={() => openBrowsedProject(item)}
                    >
                      <md-icon slot="icon">folder_open</md-icon>{opening ? "Downloading..." : "Open"}
                    </md-filled-tonal-button>
                  </div>
                  {#if preview?.open}
                    <div class="browse-preview" role="region" aria-label={`Stats for ${item.title}`}>
                      {#if preview.status === "loading"}
                        <md-linear-progress indeterminate aria-label="Reading project data"></md-linear-progress>
                        <p class="muted md-typescale-body-small">{preview.message}</p>
                      {:else if preview.status === "error"}
                        <p class="preview-error md-typescale-body-medium" role="alert">{preview.message}</p>
                        <md-text-button
                          class="preview-retry"
                          role="button"
                          tabindex="-1"
                          onkeydown={handleMaterialButtonKeydown}
                          onclick={() => retryPreview(item)}
                        >
                          <md-icon slot="icon">refresh</md-icon>Try again
                        </md-text-button>
                      {:else}
                        {@const summary = preview.summary}
                        {@const visibleExtensions = filterPreviewExtensions(preview)}
                        <dl class="preview-stats">
                          {#each previewStats(summary) as [label, value]}
                            <div>
                              <dt class="md-typescale-label-small">{label}</dt>
                              <dd class="md-typescale-title-medium">{value}</dd>
                            </div>
                          {/each}
                        </dl>
                        {#if summary.categories.length}
                          <div class="preview-mix-block">
                            <div
                              class="preview-mix"
                              role="img"
                              aria-label={`Most used block categories: ${describeMix(summary.categories)}`}
                            >
                              {#each summary.categories as category}
                                <span
                                  style={`flex:${category.value} 1 0%;--segment:${category.color}`}
                                  title={`${category.label}: ${formatNumber(category.value)}`}
                                ></span>
                              {/each}
                            </div>
                            <div class="preview-mix-keys md-typescale-label-medium">
                              {#each summary.categories.slice(0, 3) as category}
                                <span>
                                  <span class="swatch" style={`--swatch:${category.color}`}></span>
                                  {category.label} {formatNumber(category.value)}
                                </span>
                              {/each}
                            </div>
                          </div>
                        {/if}
                        <div class="preview-extensions">
                          <div class="preview-extensions-title">
                            <span class="md-typescale-label-large">Extensions</span>
                            <span class="count-badge md-typescale-label-medium">
                              {preview.extensions.length}
                            </span>
                          </div>
                          {#if preview.extensions.length}
                            <md-outlined-text-field
                              class="preview-extension-search"
                              label="Filter extensions"
                              placeholder="Filter by name or ID"
                              value={preview.search ?? ""}
                              oninput={(event) =>
                                setPreviewSearch(item.key, event.currentTarget.value)}
                            >
                              <md-icon slot="leading-icon">search</md-icon>
                              {#if preview.search}
                                <md-icon-button
                                  slot="trailing-icon"
                                  role="button"
                                  tabindex="-1"
                                  onkeydown={handleMaterialButtonKeydown}
                                  aria-label="Clear filter"
                                  onclick={() => setPreviewSearch(item.key, "")}
                                >
                                  <md-icon>close</md-icon>
                                </md-icon-button>
                              {/if}
                            </md-outlined-text-field>
                            {#if visibleExtensions.length}
                              <ul class="preview-chips">
                                {#each visibleExtensions as extension (extension.id)}
                                  <li
                                    class="preview-chip md-typescale-label-medium"
                                    class:plain={extension.status !== "loaded"}
                                    title={extension.reason ?? extension.id}
                                  >
                                    {#if extension.status === "loaded"}
                                      <span class="swatch" style={`--swatch:${extension.color}`}></span>
                                      <span>{extension.name}</span>
                                    {:else}
                                      <span>{extension.id}</span>
                                    {/if}
                                  </li>
                                {/each}
                              </ul>
                            {:else}
                              <span class="muted md-typescale-body-small">No matching extensions.</span>
                            {/if}
                          {:else}
                            <span class="muted md-typescale-body-small">This project has no extensions.</span>
                          {/if}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
          {#if browseLoading}
            <div class="browse-status" role="status">
              <md-linear-progress indeterminate aria-label="Loading projects"></md-linear-progress>
              <span class="md-typescale-body-medium">Loading projects...</span>
            </div>
          {:else if browseError}
            <div class="browse-status">
              <p class="md-typescale-body-medium" role="alert">{browseError}</p>
              <md-filled-tonal-button
                role="button"
                tabindex="-1"
                onkeydown={handleMaterialButtonKeydown}
                onclick={retryBrowse}
              >
                <md-icon slot="icon">refresh</md-icon>Try again
              </md-filled-tonal-button>
            </div>
          {:else if browseDone}
            <p class="browse-status md-typescale-body-medium">
              {browseItems.length ? "That's everything for now." : "No projects matched that search."}
            </p>
          {/if}
          {#if !browseDone && !browseError}
            {#key browsePage}
              <div class="browse-sentinel" use:watchEnd></div>
            {/key}
          {/if}
        </div>
      </div>
      <div slot="actions">
        <md-text-button
          role="button"
          tabindex="-1"
          onkeydown={handleMaterialButtonKeydown}
          type="button"
          disabled={Boolean(browseOpening)}
          onclick={closeBrowseDialog}
        >
          Close
        </md-text-button>
      </div>
    </md-dialog>

    <input
      bind:this={fileInput}
      class="file-input"
      type="file"
      accept=".sb3,.pmp"
      onchange={handleProjectInput}
    />
    {#if loading || !project}
      <section
        class:dragOver
        class="upload-panel"
        aria-label="Drop zone"
        ondragover={(event) => {
          event.preventDefault();
          dragOver = true;
        }}
        ondragleave={() => (dragOver = false)}
        ondrop={handleProjectDrop}
      >
        <md-outlined-card>
          {#if loading}
            <h2 class="md-typescale-headline-small">Getting your project ready</h2>
            <p class="md-typescale-body-large">{loadStatus}</p>
            <div class="progress-row">
              <md-linear-progress
                value={loadProgress / 100}
                aria-label="Project loading progress"
              ></md-linear-progress>
              <strong class="progress-label md-typescale-label-large">
                {Math.round(loadProgress)}%
              </strong>
            </div>
          {:else}
            <div class="glyph"><md-icon>upload_file</md-icon></div>
            <h2 class="md-typescale-headline-small">Drop a project file here</h2>
            <p class="md-typescale-body-large">
              Choose a TurboWarp or PenguinMod project to inspect!
            </p>
            <md-filled-button role="button" tabindex="-1" onkeydown={handleMaterialButtonKeydown} onclick={() => fileInput?.click()}>
              <md-icon slot="icon">upload</md-icon>Choose project
            </md-filled-button>
            <span class="format-hint md-typescale-body-small">
              Supports .sb3 and .pmp files :)
            </span>
            <md-divider></md-divider>
            <div class="source-actions">
              <md-outlined-button role="button" tabindex="-1" onkeydown={handleMaterialButtonKeydown} onclick={openUrlDialog}>
                <md-icon slot="icon">link</md-icon>Open from URL
              </md-outlined-button>
              <md-outlined-button role="button" tabindex="-1" onkeydown={handleMaterialButtonKeydown} onclick={openBrowseDialog}>
                <md-icon slot="icon">explore</md-icon>Browse projects
              </md-outlined-button>
            </div>
          {/if}
        </md-outlined-card>
      </section>
    {:else}
      <section class="file-summary">
        <div class="file-description">
          <h2 class="md-typescale-headline-medium">{project.name}</h2>
          <p class="muted md-typescale-body-large">
            {project.platform}
            -
            {formatBytes(project.size)}
          </p>
        </div>
        <div class="file-actions">
          <md-outlined-button role="button" tabindex="-1" onkeydown={handleMaterialButtonKeydown} onclick={exportProjectStatsCsv}>
            <md-icon slot="icon">table_view</md-icon>Export stats CSV
          </md-outlined-button>
          <md-outlined-button href={originalUrl} download={project.filename}>
            <md-icon slot="icon">download</md-icon>Download original
            <span class="ext">.{project.extension}</span>
          </md-outlined-button>
        </div>
      </section>

      <md-filled-card class="convert-card">
        <div class="convert-copy">
          <h2 class="md-typescale-title-large">
            {#if converting}
              Optimizing your project
            {:else if project.optimization && !packagedUrl}
              This project is already optimized
            {:else if conversionResults}
              Your optimized project is ready
            {:else}
              Make this project smaller
            {/if}
          </h2>
          <p class="md-typescale-body-medium">
            {#if converting}
              Progress is in the sidebar, so you can keep exploring your stats.
            {:else if project.optimization && !packagedUrl && conversionResults}
              Optimized {formatOptimizationDate(project.optimization.optimizedAt)}.
              Went from {formatBytes(conversionResults.before)} to {formatBytes(conversionResults.after)}, which is {formatSavings(conversionResults.overall)} {conversionResults.overall >= 0 ? "smaller" : "larger"}.<br><b>This metadata will be removed automatically by the editor if this project is saved again!</b>
            {:else if conversionResults}
              {formatBytes(conversionResults.before)} to {formatBytes(conversionResults.after)}, which is {formatSavings(conversionResults.overall)} {conversionResults.overall >= 0 ? "smaller" : "larger"}.
            {:else}
              Pick what to optimize in your sounds, images, fonts and project data, then download the smaller copy.
            {/if}
          </p>
        </div>
        <div class="convert-actions">
          {#if packagedUrl && !converting}
            <md-filled-button href={packagedUrl} download={packagedName}>
              <md-icon slot="icon">download</md-icon>Download optimized project
            </md-filled-button>
            <md-outlined-button
              role="button"
              tabindex="-1"
              onkeydown={handleMaterialButtonKeydown}
              onclick={openOptimizeDialog}
            >
              <md-icon slot="icon">list_alt</md-icon>View details
            </md-outlined-button>
          {:else if project.optimization && conversionResults && !converting}
            <md-outlined-button
              role="button"
              tabindex="-1"
              onkeydown={handleMaterialButtonKeydown}
              onclick={openOptimizeDialog}
            >
              <md-icon slot="icon">list_alt</md-icon>View details
            </md-outlined-button>
          {:else}
            <md-filled-button
              role="button"
              tabindex="-1"
              onkeydown={handleMaterialButtonKeydown}
              disabled={!project.hasArchive || converting}
              onclick={openOptimizeDialog}
            >
              <md-icon slot="icon">auto_fix_high</md-icon>{converting ? "Optimizing..." : "Optimize"}
            </md-filled-button>
          {/if}
        </div>
      </md-filled-card>

      <md-dialog bind:this={optimizeDialog} class="optimize-dialog">
        <span slot="headline">{optimizeHeadline}</span>
        <div slot="content" class="optimize-content">
          {#if optimizePage === "done" && conversionResults}
            <div class="optimize-results">
              <div class="result-summary">
                <span class="md-typescale-label-large">Project size</span>
                <strong
                  class="md-typescale-display-small"
                  class:win-loss={conversionResults.overall < 0}
                >
                  {formatSavings(conversionResults.overall)}
                  {conversionResults.overall >= 0 ? "smaller" : "larger"}
                </strong>
                <span class="muted md-typescale-body-medium">
                  {formatBytes(conversionResults.before)} to {formatBytes(conversionResults.after)}
                </span>
                {#if conversionResults.optimizedAt}
                  <span class="muted md-typescale-body-small">
                    Optimized {formatOptimizationDate(conversionResults.optimizedAt)}
                  </span>
                  <span class="muted md-typescale-body-small">
                    <b>This metadata will be removed automatically by the editor if this project is saved again!</b>
                  </span>
                {/if}
                {#if conversionResults.overall < 0}
                  <span class="md-typescale-body-small">
                    This copy is larger than the original. Try different options.
                  </span>
                {/if}
              </div>
              <md-list class="result-steps">
                {#each conversionResults.steps as step, index}
                  {#if index > 0}<md-divider></md-divider>{/if}
                  <md-list-item>
                    <div slot="headline">{step.label}</div>
                    <div slot="supporting-text">{step.detail}</div>
                    {#if step.saved !== null}
                      <strong
                        slot="trailing-supporting-text"
                        class="md-typescale-label-large"
                        class:win-loss={step.saved < 0}
                      >
                        {formatStepSavings(step.saved, conversionResults.before)}
                      </strong>
                    {/if}
                  </md-list-item>
                {/each}
              </md-list>
              <md-text-button
                class="change-options"
                role="button"
                tabindex="-1"
                onkeydown={handleMaterialButtonKeydown}
                onclick={() => (optimizePage = "options")}
              >
                <md-icon slot="icon">tune</md-icon>Change options
              </md-text-button>
            </div>
          {:else}
            <div class="optimize-toolbar">
              <span class="selected-count md-typescale-label-large">
                {selectedCount} selected
              </span>
              <md-text-button
                role="button"
                tabindex="-1"
                onkeydown={handleMaterialButtonKeydown}
                onclick={toggleAllOptions}
              >
                {allSelected ? "Clear all" : "Select all"}
              </md-text-button>
            </div>
            {#each optimizationGroups as group, groupIndex}
              {#if groupIndex > 0}<md-divider></md-divider>{/if}
              <section class="option-group" aria-label={group.title}>
                <h3 class="option-group-title md-typescale-title-small">{group.title}</h3>
                <md-list class="option-list">
                  {#each group.items as item}
                    <md-list-item class:unavailable={!availability[item.key]}>
                      <md-checkbox
                        slot="start"
                        id={`optimize-${item.key}`}
                        touch-target="wrapper"
                        checked={Boolean(options[item.key] && availability[item.key])}
                        disabled={!availability[item.key]}
                        onchange={(event) =>
                          setOption(item.key, event.currentTarget.checked)}
                      ></md-checkbox>
                      <label slot="headline" for={`optimize-${item.key}`}>{item.label}</label>
                      <label slot="supporting-text" for={`optimize-${item.key}`}>{item.detail}</label>
                      {#if item.lossy}
                        <span slot="trailing-supporting-text" class="md-typescale-label-small">Lossy</span>
                      {/if}
                    </md-list-item>
                    {#if item.key === bitrateOwner}
                      <md-list-item class="sub-option">
                        <div slot="headline" class="sub-controls">
                          <md-outlined-select
                            label="Stereo bitrate"
                            menu-positioning="popover"
                            value={String(options.bitrate)}
                            onchange={(event) =>
                              setOption("bitrate", Number(event.currentTarget.value))}
                          >
                            {#each bitrateOptions as quality}
                              <md-select-option
                                value={String(quality)}
                                selected={quality === options.bitrate}
                              >
                                <div slot="headline">{quality} kbps</div>
                              </md-select-option>
                            {/each}
                          </md-outlined-select>
                          <span class="muted md-typescale-body-small">Mono sounds use half of this.</span>
                        </div>
                      </md-list-item>
                    {/if}
                    {#if item.key === "jpg" && options.jpg && availability.jpg}
                      <md-list-item class="sub-option">
                        <div slot="headline" class="sub-controls">
                          <md-outlined-select
                            label="JPG quality"
                            menu-positioning="popover"
                            value={String(options.jpgQuality)}
                            onchange={(event) =>
                              setOption("jpgQuality", Number(event.currentTarget.value))}
                          >
                            {#each jpgQualityOptions as quality}
                              <md-select-option
                                value={String(quality)}
                                selected={quality === options.jpgQuality}
                              >
                                <div slot="headline">{quality}</div>
                              </md-select-option>
                            {/each}
                          </md-outlined-select>
                          <div class="inline-check md-typescale-body-medium">
                            <md-checkbox
                              touch-target="wrapper"
                              aria-label="Smaller color data (can blur sharp edges)"
                              checked={options.jpgSubsample}
                              onchange={(event) =>
                                setOption("jpgSubsample", event.currentTarget.checked)}
                            ></md-checkbox>
                            <span>Smaller color data (can blur sharp edges)</span>
                          </div>
                        </div>
                      </md-list-item>
                    {/if}
                  {/each}
                </md-list>
              </section>
            {/each}
          {/if}
        </div>
        <div slot="actions">
          {#if optimizePage === "done" && conversionResults}
            <md-text-button
              role="button"
              tabindex="-1"
              onkeydown={handleMaterialButtonKeydown}
              onclick={closeOptimizeDialog}
            >
              Close
            </md-text-button>
            {#if packagedUrl}
              <md-filled-button href={packagedUrl} download={packagedName}>
                <md-icon slot="icon">download</md-icon>Download
              </md-filled-button>
            {/if}
          {:else}
            <md-text-button
              role="button"
              tabindex="-1"
              onkeydown={handleMaterialButtonKeydown}
              onclick={closeOptimizeDialog}
            >
              Cancel
            </md-text-button>
            <md-filled-button
              role="button"
              tabindex="-1"
              onkeydown={handleMaterialButtonKeydown}
              disabled={selectedCount === 0}
              onclick={runOptimization}
            >
              <md-icon slot="icon">auto_fix_high</md-icon>Optimize
            </md-filled-button>
          {/if}
        </div>
      </md-dialog>

      <md-filled-card
        class="stats-rail"
        role="group"
        aria-label="Project statistics"
      >
        <md-list>
          {#each stats as item, index}
            {#if index > 0}<md-divider></md-divider>{/if}
            <md-list-item>
              <div slot="headline" class="stat-row">
                <div class="stat-copy">
                  <div class="md-typescale-title-small">{item.label}</div>
                  <div class="md-typescale-body-medium">
                    {#if item.label === "Media assets"}
                      {project.costumes} costumes
                      and
                      {project.sounds} sounds
                    {:else}
                      {item.detail}
                    {/if}
                  </div>
                </div>
                <span
                  class="stat-counter-slot"
                  style={`--stat-digits: ${item.digits}`}
                >
                  <strong class="stat-value numbers">
                    {@render digits(formatNumber(animatedStats.current[item.key] ?? item.value))}
                  </strong>
                </span>
              </div>
            </md-list-item>
          {/each}
        </md-list>
      </md-filled-card>

      <section class="content-grid">
        <md-filled-card class="chart-surface">
          <div class="section-heading">
            <h2 class="md-typescale-title-large">Block and asset counts</h2>
          </div>
          <md-tabs aria-label="Chart data" onchange={handleChartTab}>
            {#each chartOptions as option}
              <md-primary-tab active={activeChart === option}>
                {option}
              </md-primary-tab>
            {/each}
          </md-tabs>
          <div class="chart" aria-label={`${activeChart} pie chart`}>
            <div class="chart-stage">
              <div class="pie-chart-box" class:is-hidden={chartTotal === 0}>
                <canvas
                  bind:this={pieCanvas}
                  class="pie-canvas"
                  aria-label={`${activeChart}: ${chartData.map((item) => `${item.label} ${item.value}`).join(", ")}`}
                >
                  {activeChart} pie chart
                </canvas>
              </div>
              {#if chartTotal > 0}
                <md-list class="legend">
                  {#each chartData as item}
                    <md-list-item title={`${item.label}: ${item.value}`}>
                      <span
                        slot="start"
                        class="swatch"
                        style={`--swatch:${item.color}`}
                      ></span>
                      <div slot="headline" class="ellipsis">{item.label}</div>
                      <span
                        slot="trailing-supporting-text"
                        class="legend-value md-typescale-label-large"
                      >
                        {formatNumber(item.value)}
                      </span>
                    </md-list-item>
                  {/each}
                </md-list>
              {:else}
                <div class="empty-chart md-typescale-body-large">
                  No {activeChart.toLowerCase()} to display.
                </div>
              {/if}
            </div>
          </div>
          <div class="chart-footer md-typescale-body-small">
            {activeChart === "Categories"
              ? `${formatNumber(project.blocks)} block records across ${project.targets.length} targets`
              : `${formatNumber(chartTotal)} total`}
          </div>
        </md-filled-card>

        <md-outlined-card class="detail-card">
          <div class="section-heading">
            <h2 class="md-typescale-title-large">At a glance</h2>
          </div>
          <dl class="details-list">
            <div>
              <dt class="md-typescale-label-medium">Variables</dt>
              <dd class="md-typescale-title-large">{project.variables}</dd>
            </div>
            <div>
              <dt class="md-typescale-label-medium">Lists</dt>
              <dd class="md-typescale-title-large">{project.lists}</dd>
            </div>
            <div>
              <dt class="md-typescale-label-medium">Custom fonts</dt>
              <dd class="md-typescale-title-large">{project.fonts}</dd>
            </div>
            <div>
              <dt class="md-typescale-label-medium">Stage</dt>
              <dd class="md-typescale-title-large">{project.stageSize}</dd>
            </div>
          </dl>
          <md-divider></md-divider>
          <div class="extension-title">
            <span class="md-typescale-title-medium">Extensions</span>
            <span class="count-badge md-typescale-label-medium">
              {project.extensions.length}
            </span>
          </div>
          <md-outlined-text-field
            class="extension-search"
            label="Filter extensions"
            placeholder="Filter by name or ID"
            value={search}
            oninput={(event) => (search = event.currentTarget.value)}
          >
            <md-icon slot="leading-icon">search</md-icon>
            {#if search}
              <md-icon-button
                slot="trailing-icon"
                role="button"
                tabindex="-1"
                onkeydown={handleMaterialButtonKeydown}
                aria-label="Clear filter"
                onclick={() => (search = "")}
              >
                <md-icon>close</md-icon>
              </md-icon-button>
            {/if}
          </md-outlined-text-field>
          <md-list class="extension-list">
            {#each filteredExtensions as extension}
              <md-list-item title={extension.reason ?? extension.source}>
                <span
                  slot="start"
                  class="swatch"
                  style={`--swatch:${extension.color}`}
                ></span>
                <div slot="headline" class="ellipsis">{extension.name}</div>
                <div slot="supporting-text" class="ellipsis">
                  {extension.id}
                  {getExtensionSourceLabel(extension)}
                </div>
              </md-list-item>
            {/each}
            {#if filteredExtensions.length === 0}
              <span class="empty-extension md-typescale-body-large">
                {search ? "No matching extensions." : "This project has no extensions."}
              </span>
            {/if}
          </md-list>
        </md-outlined-card>
      </section>
    {/if}

    {#if error}
      <div class="error-message md-typescale-body-medium" role="alert">
        <md-icon>error</md-icon>
        <span class="error-text">{error}</span>
        <md-icon-button role="button" tabindex="-1" onkeydown={handleMaterialButtonKeydown} aria-label="Dismiss message" onclick={() => (error = "")}>
          <md-icon>close</md-icon>
        </md-icon-button>
      </div>
    {/if}
    <footer class="md-typescale-body-small">
      <md-divider></md-divider>
      <p>
        Made with ❤️ by <a
          href="https://gen1xlol.github.io/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Gen1x
        </a>.
      </p>
    </footer>
  </main>

  {#if toast}
    <div class="toast md-typescale-body-medium" role="status">
      <md-icon>check</md-icon>{toast}
    </div>
  {/if}

  {#if sidebarOpen && project}
    <aside
      class="optimize-sidebar"
      class:dragging={sidebarIsDragging}
      aria-label="Project optimization"
      style={`--sidebar-x: ${sidebarPosition.x}px; --sidebar-y: ${sidebarPosition.y}px;`}
    >
      <button
        type="button"
        class="sheet-handle"
        aria-label="Drag to move the optimization window"
        onpointerdown={startSidebarDrag}
      ></button>
      <div class="sidebar-header">
        <div class="sidebar-icon"><md-icon>folder_zip</md-icon></div>
        <div class="sidebar-project">
          <h2 class="md-typescale-title-medium">{project.name}</h2>
          <p class="muted md-typescale-body-small">
            {project.platform} - {formatBytes(project.size)}
          </p>
        </div>
        {#if !converting}
          <md-icon-button
            role="button"
            tabindex="-1"
            onkeydown={handleMaterialButtonKeydown}
            aria-label="Dismiss"
            onclick={() => (sidebarOpen = false)}
          >
            <md-icon>close</md-icon>
          </md-icon-button>
        {/if}
      </div>
      {#if converting}
        <div class="sidebar-progress" role="status">
          <p class="md-typescale-body-medium">{conversionStatus}</p>
          <div class="progress-row">
            <md-linear-progress
              value={conversionProgress / 100}
              aria-label="Optimization progress"
            ></md-linear-progress>
            <strong class="progress-label md-typescale-label-large">
              {Math.round(conversionProgress)}%
            </strong>
          </div>
          {#if conversionItemProgress !== null}
            <md-linear-progress
              value={conversionItemProgress}
              aria-label="Current conversion step progress"
            ></md-linear-progress>
          {/if}
        </div>
        <p class="sidebar-extra muted md-typescale-body-small">
          We'll be done soon! You can still see your stats while we optimize your project in the background.
        </p>
      {:else if optimizeError}
        <div class="error-message md-typescale-body-medium" role="alert">
          <md-icon>error</md-icon>
          <span class="error-text">{optimizeError}</span>
        </div>
        <div class="sidebar-actions sidebar-extra">
          <md-filled-button
            role="button"
            tabindex="-1"
            onkeydown={handleMaterialButtonKeydown}
            onclick={reviseOptions}
          >
            <md-icon slot="icon">tune</md-icon>Change options
          </md-filled-button>
        </div>
      {:else if conversionResults}
        <div class="sidebar-summary">
          <strong
            class="md-typescale-headline-small"
            class:win-loss={conversionResults.overall < 0}
          >
            {formatSavings(conversionResults.overall)}
            {conversionResults.overall >= 0 ? "smaller" : "larger"}
          </strong>
          <span class="muted md-typescale-body-small">
            {formatBytes(conversionResults.before)} to {formatBytes(conversionResults.after)}
          </span>
          {#if conversionResults.compression}
            <span class="muted md-typescale-body-small">
              Harder compression: {formatSaved(conversionResults.compression.saved)} ({formatShare(conversionResults.compression.saved, conversionResults.before)} of the original)
            </span>
          {/if}
        </div>
        <div class="sidebar-actions sidebar-extra">
          <md-text-button
            role="button"
            tabindex="-1"
            onkeydown={handleMaterialButtonKeydown}
            onclick={openOptimizeDialog}
          >
            View details
          </md-text-button>
          <md-filled-button href={packagedUrl} download={packagedName}>
            <md-icon slot="icon">download</md-icon>Download
          </md-filled-button>
        </div>
      {/if}
    </aside>
  {/if}
</div>
{#if pieTooltip}
  <div
    class="pie-tooltip md-typescale-label-large"
    role="status"
    aria-live="polite"
    style={`--tooltip-x:${pieTooltipPosition.x}px;--tooltip-y:${pieTooltipPosition.y}px;--tooltip-color:${pieTooltip.color}`}
  >
    <span></span><strong>{pieTooltip.label}</strong><b class="md-typescale-title-small">
      {formatNumber(pieTooltip.value)}
    </b><small class="md-typescale-label-small">{pieTooltip.percent}%</small>
  </div>
{/if}