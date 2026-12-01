import { toSheetCoords } from "./packer.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export class Viewer2D {
  constructor(hostEl, tabsEl, onSelectSlice) {
    this.hostEl = hostEl;
    this.tabsEl = tabsEl;
    this.onSelectSlice = onSelectSlice;

    this.sheets = [];
    this.activeSheetIdx = 0;
    this.sheetW = 600;
    this.sheetH = 400;
    this.engraveLabels = true;
    this.selectedId = null;

    // Pan/zoom state in viewBox coordinates
    this.vb = { x: -20, y: -20, w: 640, h: 440 };
    this.isPanning = false;
    this.panStart = null;

    this.svg = document.createElementNS(SVG_NS, "svg");
    this.svg.setAttribute("width", "100%");
    this.svg.setAttribute("height", "100%");
    this.svg.style.display = "block";
    this.hostEl.appendChild(this.svg);

    this._bindEvents();
  }

  _bindEvents() {
    this.svg.addEventListener("wheel", (e) => {
      e.preventDefault();
      const scale = e.deltaY > 0 ? 1.12 : 0.89;
      const rect = this.svg.getBoundingClientRect();
      const mx = (e.clientX - rect.left) / rect.width;
      const my = (e.clientY - rect.top) / rect.height;

      const worldX = this.vb.x + mx * this.vb.w;
      const worldY = this.vb.y + my * this.vb.h;

      const newW = Math.max(40, Math.min(8000, this.vb.w * scale));
      const newH = Math.max(40, Math.min(8000, this.vb.h * scale));

      this.vb.x = worldX - mx * newW;
      this.vb.y = worldY - my * newH;
      this.vb.w = newW;
      this.vb.h = newH;
      this._applyViewBox();
    }, { passive: false });

    const pointers = new Map();
    let pinchDist = null;

    this.svg.addEventListener("pointerdown", (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        this.isPanning = true;
        this.panStart = { x: e.clientX, y: e.clientY, vbX: this.vb.x, vbY: this.vb.y, moved: false };
      } else if (pointers.size === 2) {
        this.isPanning = false;
        const pts = Array.from(pointers.values());
        pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
    });

    window.addEventListener("pointermove", (e) => {
      if (pointers.has(e.pointerId)) {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (pointers.size === 2 && pinchDist) {
        const pts = Array.from(pointers.values());
        const newDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (newDist > 10) {
          const scale = pinchDist / newDist;
          pinchDist = newDist;
          const rect = this.svg.getBoundingClientRect();
          const cx = ((pts[0].x + pts[1].x) * 0.5 - rect.left) / (rect.width || 1);
          const cy = ((pts[0].y + pts[1].y) * 0.5 - rect.top) / (rect.height || 1);
          const worldX = this.vb.x + cx * this.vb.w;
          const worldY = this.vb.y + cy * this.vb.h;
          const newW = Math.max(40, Math.min(8000, this.vb.w * scale));
          const newH = Math.max(40, Math.min(8000, this.vb.h * scale));
          this.vb.x = worldX - cx * newW;
          this.vb.y = worldY - cy * newH;
          this.vb.w = newW;
          this.vb.h = newH;
          this._applyViewBox();
        }
        return;
      }
      if (!this.isPanning || !this.panStart) return;
      const dx = e.clientX - this.panStart.x;
      const dy = e.clientY - this.panStart.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) this.panStart.moved = true;

      const rect = this.svg.getBoundingClientRect();
      const scaleX = this.vb.w / (rect.width || 1);
      const scaleY = this.vb.h / (rect.height || 1);
      const s = Math.max(scaleX, scaleY);

      this.vb.x = this.panStart.vbX - dx * s;
      this.vb.y = this.panStart.vbY - dy * s;
      this._applyViewBox();
    });

    const endPointer = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchDist = null;
      if (!this.isPanning) return;
      const moved = this.panStart?.moved;
      this.isPanning = false;
      this.panStart = null;
      if (!moved && e.type === "pointerup") {
        const target = e.target.closest?.("[data-slice-id]");
        const id = target ? target.getAttribute("data-slice-id") : null;
        this.highlightSlice(id);
        this.onSelectSlice?.(id);
      }
    };

    window.addEventListener("pointerup", endPointer);
    window.addEventListener("pointercancel", endPointer);
  }

  _applyViewBox() {
    this.svg.setAttribute("viewBox", `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`);
  }

  fitSheet() {
    const pad = Math.max(this.sheetW, this.sheetH) * 0.06;
    this.vb = {
      x: -pad,
      y: -pad,
      w: this.sheetW + pad * 2,
      h: this.sheetH + pad * 2
    };
    this._applyViewBox();
  }

  setSheets(sheets, sheetW, sheetH, engraveLabels) {
    const sizeChanged = this.sheetW !== sheetW || this.sheetH !== sheetH;
    this.sheets = sheets;
    this.sheetW = sheetW;
    this.sheetH = sheetH;
    this.engraveLabels = engraveLabels;
    if (this.activeSheetIdx >= sheets.length) {
      this.activeSheetIdx = Math.max(0, sheets.length - 1);
    }
    if (sizeChanged || sheets.length > 0 && !this._hasFitOnce) {
      this.fitSheet();
      this._hasFitOnce = true;
    }
    this._renderTabs();
    this._renderActiveSheet();
  }

  highlightSlice(sliceId) {
    this.selectedId = sliceId;
    if (sliceId) {
      const foundIdx = this.sheets.findIndex((s) =>
        s.placements.some((p) => p.slice.id === sliceId)
      );
      if (foundIdx >= 0 && foundIdx !== this.activeSheetIdx) {
        this.activeSheetIdx = foundIdx;
        this._renderTabs();
      }
    }
    this._renderActiveSheet();
  }

  _renderTabs() {
    this.tabsEl.innerHTML = "";
    this.sheets.forEach((sheet, idx) => {
      const btn = document.createElement("button");
      btn.className = `sheet-tab${idx === this.activeSheetIdx ? " active" : ""}`;
      btn.textContent = `Sheet ${idx + 1} (${sheet.placements.length})`;
      btn.addEventListener("click", () => {
        this.activeSheetIdx = idx;
        this._renderTabs();
        this._renderActiveSheet();
      });
      this.tabsEl.appendChild(btn);
    });
  }

  _renderActiveSheet() {
    while (this.svg.firstChild) this.svg.removeChild(this.svg.firstChild);

    // Sheet background & border
    const bg = document.createElementNS(SVG_NS, "rect");
    bg.setAttribute("x", "0");
    bg.setAttribute("y", "0");
    bg.setAttribute("width", String(this.sheetW));
    bg.setAttribute("height", String(this.sheetH));
    bg.setAttribute("fill", "#111824");
    bg.setAttribute("stroke", "#334563");
    bg.setAttribute("stroke-width", "1.5");
    bg.setAttribute("vector-effect", "non-scaling-stroke");
    this.svg.appendChild(bg);

    const sheet = this.sheets[this.activeSheetIdx];
    if (!sheet) return;

    for (const p of sheet.placements) {
      const isSelected = p.slice.id === this.selectedId;
      let d = "";
      for (const poly of p.slice.multiPoly) {
        for (const ring of poly) {
          if (ring.length < 3) continue;
          for (let i = 0; i < ring.length; i++) {
            const [sx, sy] = toSheetCoords(p, ring[i][0], ring[i][1]);
            d += (i === 0 ? "M" : "L") + sx.toFixed(2) + " " + sy.toFixed(2) + " ";
          }
          d += "Z ";
        }
      }

      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d.trim());
      path.setAttribute("data-slice-id", p.slice.id);
      path.setAttribute("fill", isSelected ? "rgba(249, 115, 22, 0.25)" : "rgba(239, 68, 68, 0.08)");
      path.setAttribute("fill-rule", "evenodd");
      path.setAttribute("stroke", isSelected ? "#f97316" : "#ef4444");
      path.setAttribute("stroke-width", isSelected ? "2.4" : "1.3");
      path.setAttribute("vector-effect", "non-scaling-stroke");
      path.style.cursor = "pointer";
      this.svg.appendChild(path);

      if (this.engraveLabels) {
        const [lx, ly] = toSheetCoords(p, p.labelLocal[0], p.labelLocal[1]);
        const text = document.createElementNS(SVG_NS, "text");
        text.setAttribute("x", lx.toFixed(2));
        text.setAttribute("y", ly.toFixed(2));
        text.setAttribute("fill", "#60a5fa");
        text.setAttribute("font-family", "monospace");
        text.setAttribute("font-size", "5");
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("dominant-baseline", "central");
        text.setAttribute("pointer-events", "none");
        text.textContent = p.slice.id;
        this.svg.appendChild(text);
      }
    }
  }
}
