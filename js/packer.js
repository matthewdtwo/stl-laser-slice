import { scanlineIntervals } from "./meshSlicer.js";

/**
 * Finds a safe interior point (u, v) inside a MultiPolygon for placing an engraved label.
 */
function findInteriorLabelPoint(multiPoly, bounds) {
  const midV = (bounds.minV + bounds.maxV) * 0.5;
  const intervals = scanlineIntervals(multiPoly, "v", midV);
  if (intervals.length > 0) {
    // Pick widest horizontal span
    let best = intervals[0];
    for (const iv of intervals) {
      if (iv[1] - iv[0] > best[1] - best[0]) best = iv;
    }
    return [(best[0] + best[1]) * 0.5, midV];
  }
  return [(bounds.minU + bounds.maxU) * 0.5, midV];
}

/**
 * Packs 2D slice MultiPolygons onto laser-cutter sheets using a shelf-packing algorithm.
 */
export function packSlicesIntoSheets(slices, sheetW, sheetH, spacing) {
  const items = slices.map((slice) => {
    const rawW = slice.bounds.maxU - slice.bounds.minU;
    const rawH = slice.bounds.maxV - slice.bounds.minV;
    // Rotate 90 deg if taller than wide and rotating helps shelf density
    const rotated = rawH > rawW && rawH <= sheetW - spacing * 2 && rawW <= sheetH - spacing * 2;
    const w = rotated ? rawH : rawW;
    const h = rotated ? rawW : rawH;
    const labelLocal = findInteriorLabelPoint(slice.multiPoly, slice.bounds);
    return { slice, w, h, rotated, labelLocal };
  });

  // Sort tallest first for tightest shelf packing
  items.sort((a, b) => b.h - a.h || b.w - a.w);

  const sheets = [];
  let currentSheet = createSheet(0, spacing);
  sheets.push(currentSheet);

  for (const item of items) {
    // Try fitting on current shelf
    if (currentSheet.cursorX + item.w + spacing > sheetW) {
      // New shelf
      currentSheet.cursorX = spacing;
      currentSheet.cursorY += currentSheet.shelfH + spacing;
      currentSheet.shelfH = 0;
    }

    // If doesn't fit vertically on current sheet, start a new sheet
    if (currentSheet.cursorY + item.h + spacing > sheetH) {
      currentSheet = createSheet(sheets.length, spacing);
      sheets.push(currentSheet);
    }

    const px = currentSheet.cursorX;
    const py = currentSheet.cursorY;

    currentSheet.placements.push({
      slice: item.slice,
      x: px,
      y: py,
      w: item.w,
      h: item.h,
      rotated: item.rotated,
      labelLocal: item.labelLocal
    });

    currentSheet.cursorX += item.w + spacing;
    if (item.h > currentSheet.shelfH) currentSheet.shelfH = item.h;
  }

  return sheets.filter((s) => s.placements.length > 0);
}

function createSheet(index, spacing) {
  return {
    index,
    cursorX: spacing,
    cursorY: spacing,
    shelfH: 0,
    placements: []
  };
}

/**
 * Transforms a local (u, v) point into sheet 2D coordinates (mm, Y-down for SVG).
 */
export function toSheetCoords(placement, u, v) {
  const b = placement.slice.bounds;
  if (!placement.rotated) {
    return [
      placement.x + (u - b.minU),
      placement.y + (b.maxV - v) // flip V so +V is up
    ];
  } else {
    return [
      placement.x + (v - b.minV),
      placement.y + (u - b.minU)
    ];
  }
}

/**
 * Generates an SVG string for a single sheet (in mm units, ready for LightBurn/Glowforge).
 */
export function generateSheetSVG(sheet, sheetW, sheetH, engraveLabels) {
  const paths = [];
  const labels = [];

  for (const p of sheet.placements) {
    let d = "";
    for (const poly of p.slice.multiPoly) {
      for (const ring of poly) {
        if (ring.length < 3) continue;
        for (let i = 0; i < ring.length; i++) {
          const [sx, sy] = toSheetCoords(p, ring[i][0], ring[i][1]);
          d += (i === 0 ? "M" : "L") + sx.toFixed(3) + " " + sy.toFixed(3) + " ";
        }
        d += "Z ";
      }
    }
    paths.push(`<path data-slice-id="${p.slice.id}" d="${d.trim()}" />`);

    if (engraveLabels) {
      const [lx, ly] = toSheetCoords(p, p.labelLocal[0], p.labelLocal[1]);
      labels.push(
        `<text x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" text-anchor="middle" dominant-baseline="central">${p.slice.id}</text>`
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}mm" height="${sheetH}mm" viewBox="0 0 ${sheetW} ${sheetH}">
  <g id="cut" stroke="#ff0000" stroke-width="0.2" fill="none">
    ${paths.join("\n    ")}
  </g>
  ${engraveLabels ? `<g id="engrave" fill="#0066ff" font-family="monospace" font-size="4">\n    ${labels.join("\n    ")}\n  </g>` : ""}
</svg>`;
}

/**
 * Generates an ASCII R12 DXF containing all sheets arranged horizontally.
 */
export function generateAllSheetsDXF(sheets, sheetW, sheetH, engraveLabels) {
  const lines = [
    "0", "SECTION",
    "2", "ENTITIES"
  ];

  const gap = 25;
  for (const sheet of sheets) {
    const offsetX = sheet.index * (sheetW + gap);

    // Sheet border on layer SHEET (color 8 = gray)
    addDxfPolyline(lines, [
      [offsetX, 0],
      [offsetX + sheetW, 0],
      [offsetX + sheetW, sheetH],
      [offsetX, sheetH]
    ], "SHEET", 8);

    for (const p of sheet.placements) {
      for (const poly of p.slice.multiPoly) {
        for (const ring of poly) {
          if (ring.length < 3) continue;
          const pts = [];
          for (let i = 0; i < ring.length - 1; i++) {
            const [sx, sy] = toSheetCoords(p, ring[i][0], ring[i][1]);
            // Flip Y back to CAD Y-up
            pts.push([offsetX + sx, sheetH - sy]);
          }
          addDxfPolyline(lines, pts, "CUT", 1);
        }
      }

      if (engraveLabels) {
        const [lx, ly] = toSheetCoords(p, p.labelLocal[0], p.labelLocal[1]);
        lines.push(
          "0", "TEXT",
          "8", "ENGRAVE",
          "62", "5",
          "10", (offsetX + lx).toFixed(3),
          "20", (sheetH - ly).toFixed(3),
          "30", "0",
          "40", "3.5",
          "1", p.slice.id
        );
      }
    }
  }

  lines.push("0", "ENDSEC", "0", "EOF");
  return lines.join("\n");
}

function addDxfPolyline(lines, pts, layer, color) {
  lines.push(
    "0", "POLYLINE",
    "8", layer,
    "62", String(color),
    "66", "1",
    "70", "1"
  );
  for (const [x, y] of pts) {
    lines.push(
      "0", "VERTEX",
      "8", layer,
      "10", x.toFixed(3),
      "20", y.toFixed(3),
      "30", "0"
    );
  }
  lines.push("0", "SEQEND");
}
