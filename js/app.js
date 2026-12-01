import {
  parseSTL,
  computeBounds,
  normalizeAndScale,
  rotate90,
  generateSampleModel
} from "./stlParser.js";
import { generateSlices } from "./slotEngine.js";
import {
  packSlicesIntoSheets,
  generateSheetSVG,
  generateAllSheetsDXF
} from "./packer.js";
import { Viewer3D } from "./viewer3d.js";
import { Viewer2D } from "./viewer2d.js";

const state = {
  modelName: "torus",
  rawPositions: null,
  triCount: 0,
  scaledPositions: null,
  bounds: null,
  slices: [],
  sheets: [],
  params: {
    targetHeight: 140,
    mode: "grid",
    thickness: 3.0,
    kerf: 0.15,
    aSlices: 8,
    bSlices: 8,
    crossAngle: 90,
    radialFins: 10,
    radialRings: 4,
    radialCore: 8,
    hollowRibs: false,
    ribWidth: 8,
    sheetW: 600,
    sheetH: 400,
    spacing: 4,
    engraveLabels: true
  }
};

const el = (id) => document.getElementById(id);

const viewer3d = new Viewer3D(el("canvas3dHost"), (sliceId) => {
  viewer2d.highlightSlice(sliceId);
  updateSelectionStatus(sliceId);
});

const viewer2d = new Viewer2D(el("canvas2dHost"), el("sheetTabs"), (sliceId) => {
  viewer3d.highlightSlice(sliceId);
  updateSelectionStatus(sliceId);
});

function updateSelectionStatus(sliceId) {
  if (sliceId) {
    const s = state.slices.find((x) => x.id === sliceId);
    if (s) {
      const w = (s.bounds.maxU - s.bounds.minU).toFixed(1);
      const h = (s.bounds.maxV - s.bounds.minV).toFixed(1);
      el("assemblyStatus").textContent = `Selected: ${s.id} (${w} × ${h} mm)`;
      return;
    }
  }
  el("assemblyStatus").textContent = `${state.slices.length} slices ready · ${state.params.mode}`;
}

function loadModelData(name, parsed) {
  state.modelName = name;
  state.rawPositions = parsed.positions;
  state.triCount = parsed.triCount;
  el("modelMeta").textContent = `${parsed.triCount.toLocaleString()} tris`;
  rebuildModelAndSlices();
}

function rebuildModelAndSlices() {
  if (!state.rawPositions) return;
  state.scaledPositions = normalizeAndScale(state.rawPositions, state.params.targetHeight);
  state.bounds = computeBounds(state.scaledPositions);

  el("dimX").textContent = `${state.bounds.sizeX.toFixed(1)}mm`;
  el("dimY").textContent = `${state.bounds.sizeY.toFixed(1)}mm`;
  el("dimZ").textContent = `${state.bounds.sizeZ.toFixed(1)}mm`;

  viewer3d.setModelMesh(state.scaledPositions, state.bounds);
  resliceOnly();
}

let sliceTimer = null;
function scheduleReslice() {
  clearTimeout(sliceTimer);
  sliceTimer = setTimeout(resliceOnly, 40);
}

function resliceOnly() {
  if (!state.scaledPositions) return;
  const t0 = performance.now();
  state.slices = generateSlices(state.scaledPositions, state.bounds, state.params);
  state.sheets = packSlicesIntoSheets(
    state.slices,
    state.params.sheetW,
    state.params.sheetH,
    state.params.spacing
  );
  const dt = Math.round(performance.now() - t0);

  viewer3d.setSlices(state.slices, state.params.thickness);
  viewer2d.setSheets(
    state.sheets,
    state.params.sheetW,
    state.params.sheetH,
    state.params.engraveLabels
  );

  el("assemblyStatus").textContent = `${state.slices.length} slices generated in ${dt}ms`;
  el("sheetStats").textContent = `${state.slices.length} parts · ${state.sheets.length} sheet${state.sheets.length === 1 ? "" : "s"} (${state.params.sheetW}×${state.params.sheetH}mm)`;
}

/* ---------------- UI Event Wiring ---------------- */

// File Upload
el("stlFileInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const buf = await file.arrayBuffer();
  loadModelData(file.name.replace(/\.stl$/i, ""), parseSTL(buf));
  e.target.value = "";
});

// Drag & drop STL onto 3D viewport
const host3d = el("canvas3dHost");
const dropOverlay = el("dropOverlay");
host3d.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropOverlay.classList.remove("hidden");
});
host3d.addEventListener("dragleave", () => {
  dropOverlay.classList.add("hidden");
});
host3d.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropOverlay.classList.add("hidden");
  const file = e.dataTransfer?.files?.[0];
  if (!file || !file.name.toLowerCase().endsWith(".stl")) return;
  const buf = await file.arrayBuffer();
  loadModelData(file.name.replace(/\.stl$/i, ""), parseSTL(buf));
});

// Sample selector
el("sampleSelect").addEventListener("change", (e) => {
  const name = e.target.value;
  loadModelData(name, generateSampleModel(name));
});

// Target height
el("targetHeight").addEventListener("change", (e) => {
  const val = Math.max(20, Math.min(1000, parseFloat(e.target.value) || 140));
  e.target.value = val;
  state.params.targetHeight = val;
  rebuildModelAndSlices();
});

// Rotate 90 buttons
document.querySelectorAll("[data-rot]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!state.rawPositions) return;
    rotate90(state.rawPositions, btn.dataset.rot);
    rebuildModelAndSlices();
  });
});

// Slicing Mode
document.querySelectorAll("#modeSelector .mode-card").forEach((card) => {
  card.addEventListener("click", () => {
    document.querySelectorAll("#modeSelector .mode-card").forEach((c) => c.classList.remove("active"));
    card.classList.add("active");
    const mode = card.dataset.mode;
    state.params.mode = mode;
    el("gridControls").classList.toggle("hidden", mode !== "grid");
    el("radialControls").classList.toggle("hidden", mode !== "radial");
    scheduleReslice();
  });
});

// Thickness & presets
el("materialThickness").addEventListener("input", (e) => {
  const val = Math.max(0.4, Math.min(25, parseFloat(e.target.value) || 3));
  state.params.thickness = val;
  document.querySelectorAll("#thicknessPresets .chip").forEach((c) => {
    c.classList.toggle("active", Math.abs(parseFloat(c.dataset.val) - val) < 0.05);
  });
  scheduleReslice();
});

document.querySelectorAll("#thicknessPresets .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    const val = parseFloat(chip.dataset.val);
    el("materialThickness").value = val;
    state.params.thickness = val;
    document.querySelectorAll("#thicknessPresets .chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    scheduleReslice();
  });
});

el("kerfInput").addEventListener("input", (e) => {
  state.params.kerf = Math.max(0, Math.min(1, parseFloat(e.target.value) || 0));
  scheduleReslice();
});

// Range sliders
const bindRange = (id, valId, paramKey, suffix = "") => {
  const input = el(id);
  const label = el(valId);
  input.addEventListener("input", () => {
    const v = parseInt(input.value, 10);
    label.textContent = `${v}${suffix}`;
    state.params[paramKey] = v;
    scheduleReslice();
  });
};

bindRange("aSlices", "aSlicesVal", "aSlices");
bindRange("bSlices", "bSlicesVal", "bSlices");
bindRange("crossAngle", "crossAngleVal", "crossAngle", "°");
bindRange("radialFins", "radialFinsVal", "radialFins");
bindRange("radialRings", "radialRingsVal", "radialRings");

el("radialCore").addEventListener("input", (e) => {
  state.params.radialCore = Math.max(1, parseFloat(e.target.value) || 8);
  scheduleReslice();
});

el("hollowRibs").addEventListener("change", (e) => {
  state.params.hollowRibs = e.target.checked;
  el("ribWidthRow").classList.toggle("hidden", !e.target.checked);
  scheduleReslice();
});

el("ribWidth").addEventListener("input", (e) => {
  state.params.ribWidth = Math.max(2, parseFloat(e.target.value) || 8);
  scheduleReslice();
});

// Sheet settings
el("sheetPreset").addEventListener("change", (e) => {
  const v = e.target.value;
  if (v === "custom") return;
  const [w, h] = v.split("x").map(Number);
  el("sheetWidth").value = w;
  el("sheetHeight").value = h;
  state.params.sheetW = w;
  state.params.sheetH = h;
  scheduleReslice();
});

const syncCustomSheet = () => {
  state.params.sheetW = Math.max(80, parseFloat(el("sheetWidth").value) || 600);
  state.params.sheetH = Math.max(80, parseFloat(el("sheetHeight").value) || 400);
  el("sheetPreset").value = "custom";
  scheduleReslice();
};
el("sheetWidth").addEventListener("change", syncCustomSheet);
el("sheetHeight").addEventListener("change", syncCustomSheet);

el("partSpacing").addEventListener("change", (e) => {
  state.params.spacing = Math.max(1, parseFloat(e.target.value) || 4);
  scheduleReslice();
});

el("engraveLabels").addEventListener("change", (e) => {
  state.params.engraveLabels = e.target.checked;
  viewer2d.setSheets(
    state.sheets,
    state.params.sheetW,
    state.params.sheetH,
    state.params.engraveLabels
  );
});

// 3D Viewport controls
el("explodeSlider").addEventListener("input", (e) => {
  viewer3d.setExplode(parseFloat(e.target.value));
});
el("showGhostMesh").addEventListener("change", (e) => {
  viewer3d.setGhostVisible(e.target.checked);
});
el("resetCamBtn").addEventListener("click", () => {
  viewer3d.resetCamera(state.bounds);
});
el("fitSheetBtn").addEventListener("click", () => {
  viewer2d.fitSheet();
});

// Exports
function downloadText(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

el("exportSvgBtn").addEventListener("click", () => {
  if (state.sheets.length === 0) return;
  state.sheets.forEach((sheet, idx) => {
    const svg = generateSheetSVG(
      sheet,
      state.params.sheetW,
      state.params.sheetH,
      state.params.engraveLabels
    );
    const suffix = state.sheets.length > 1 ? `-sheet-${idx + 1}` : "";
    downloadText(`${state.modelName}-${state.params.mode}${suffix}.svg`, svg, "image/svg+xml");
  });
});

el("exportDxfBtn").addEventListener("click", () => {
  if (state.sheets.length === 0) return;
  const dxf = generateAllSheetsDXF(
    state.sheets,
    state.params.sheetW,
    state.params.sheetH,
    state.params.engraveLabels
  );
  downloadText(`${state.modelName}-${state.params.mode}.dxf`, dxf, "application/dxf");
});

// Mobile tab switching
document.querySelectorAll("#mobileTabs .mobile-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    const target = tab.dataset.tab;
    document.querySelectorAll("#mobileTabs .mobile-tab").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");

    el("sidebarPanel").classList.toggle("mobile-active", target === "controls");
    el("viewportsMain").classList.toggle("mobile-active", target !== "controls");
    el("pane3d").classList.toggle("mobile-active", target === "3d");
    el("pane2d").classList.toggle("mobile-active", target === "2d");

    if (target === "2d") {
      requestAnimationFrame(() => viewer2d.fitSheet());
    } else if (target === "3d") {
      requestAnimationFrame(() => viewer3d._resize());
    }
  });
});

// Initialize with Torus sample
loadModelData("torus", generateSampleModel("torus"));
