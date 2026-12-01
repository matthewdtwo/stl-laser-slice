import polygonClipping from "polygon-clipping";
import {
  sliceMeshByPlane,
  scanlineIntervals,
  intersectIntervals,
  multiPolyBounds,
  hollowMultiPolygon
} from "./meshSlicer.js";

function makeRectPoly(u0, v0, u1, v1) {
  return [[[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]]];
}

function makeRotatedRectPoly(cx, cy, dirX, dirY, len0, len1, halfW) {
  const nx = -dirY, ny = dirX;
  const p1 = [cx + dirX * len0 - nx * halfW, cy + dirY * len0 - ny * halfW];
  const p2 = [cx + dirX * len1 - nx * halfW, cy + dirY * len1 - ny * halfW];
  const p3 = [cx + dirX * len1 + nx * halfW, cy + dirY * len1 + ny * halfW];
  const p4 = [cx + dirX * len0 + nx * halfW, cy + dirY * len0 + ny * halfW];
  return [[p1, p2, p3, p4, p1]];
}

function makeCirclePoly(radius, segs = 28) {
  const ring = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    ring.push([radius * Math.cos(a), radius * Math.sin(a)]);
  }
  ring.push([ring[0][0], ring[0][1]]);
  return [[ring]];
}

function rayIntervals2D(multiPoly, dirX, dirY) {
  const hits = [];
  const nx = -dirY, ny = dirX;
  const eps = 1.37e-5;

  for (const poly of multiPoly) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const a = ring[i], b = ring[i + 1];
        const da = a[0] * nx + a[1] * ny - eps;
        const db = b[0] * nx + b[1] * ny - eps;
        if ((da < 0 && db > 0) || (db < 0 && da > 0)) {
          const s = da / (da - db);
          const px = a[0] + s * (b[0] - a[0]);
          const py = a[1] + s * (b[1] - a[1]);
          const t = px * dirX + py * dirY;
          if (t >= 0) hits.push(t);
        }
      }
    }
  }
  hits.sort((a, b) => a - b);
  if (hits.length % 2 === 1) hits.unshift(0);
  const intervals = [];
  for (let i = 0; i + 1 < hits.length; i += 2) {
    if (hits[i + 1] - hits[i] > 0.1) {
      intervals.push([hits[i], hits[i + 1]]);
    }
  }
  return intervals;
}

function safeDifference(mp, rects) {
  if (!rects || rects.length === 0 || mp.length === 0) return mp;
  try {
    return polygonClipping.difference(mp, ...rects);
  } catch {
    return mp;
  }
}

function evenlySpaced(minVal, maxVal, count) {
  const span = maxVal - minVal;
  const margin = span * 0.08;
  const start = minVal + margin;
  const end = maxVal - margin;
  if (count <= 1) return [(minVal + maxVal) * 0.5];
  const vals = [];
  for (let i = 0; i < count; i++) {
    vals.push(start + (i / (count - 1)) * (end - start));
  }
  return vals;
}

function splitIslands(baseId, group, mp, basis, explodeDir) {
  const out = [];
  mp.forEach((poly, idx) => {
    const subMp = [poly];
    const b = multiPolyBounds(subMp);
    if (!isFinite(b.minU) || b.maxU - b.minU < 1 || b.maxV - b.minV < 1) return;
    const suffix = mp.length > 1 ? String.fromCharCode(97 + idx) : "";
    out.push({
      id: `${baseId}${suffix}`,
      group,
      multiPoly: subMp,
      bounds: b,
      ...basis,
      explodeDir
    });
  });
  return out;
}

function projectBoundsOntoNormal(bounds, nx, nz) {
  const corners = [
    [bounds.minX, bounds.minZ],
    [bounds.maxX, bounds.minZ],
    [bounds.minX, bounds.maxZ],
    [bounds.maxX, bounds.maxZ]
  ];
  let minD = Infinity, maxD = -Infinity;
  for (const [x, z] of corners) {
    const d = x * nx + z * nz;
    if (d < minD) minD = d;
    if (d > maxD) maxD = d;
  }
  return [minD, maxD];
}

/**
 * Main Sliceform slicing entry point.
 */
export function generateSlices(positions, bounds, params) {
  const minSlotLen = Math.max(3.0, params.thickness * 1.4);

  if (params.mode === "radial") {
    const slotWidth = Math.max(0.2, params.thickness - params.kerf);
    return generateRadialSliceform(positions, bounds, params, slotWidth * 0.5, minSlotLen);
  }
  return generateGridSliceform(positions, bounds, params, minSlotLen);
}

/**
 * Generates an interlocking 2-axis Sliceform assembly at any crossAngle (30..90 deg).
 * All bases are strictly right-handed (uAxis x vAxis = normal, det = +1).
 */
function generateGridSliceform(positions, bounds, params, minSlotLen) {
  const angleDeg = Math.max(25, Math.min(90, params.crossAngle || 90));
  const angleRad = (angleDeg * Math.PI) / 180;
  const halfAngle = angleRad * 0.5;

  // Symmetric plane normals around Z/X for clean visual balance:
  // At 90 deg: alpha = -45 or 0? Use alpha = 0, beta = angleRad so 90 deg is pure X & Z!
  const alpha = angleDeg === 90 ? 0 : Math.PI * 0.25 - halfAngle;
  const beta = angleDeg === 90 ? Math.PI * 0.5 : Math.PI * 0.25 + halfAngle;

  // Right-handed basis for a vertical plane with horizontal normal (nx, 0, nz):
  // uAxis = (nz, 0, -nx), vAxis = (0, 1, 0), normal = (nx, 0, nz)
  // Check: uAxis x vAxis = (nz, 0, -nx) x (0, 1, 0) = (nx, 0, nz) = normal! (det = +1)
  const makeVerticalBasis = (theta, d) => {
    const nx = Math.cos(theta), nz = Math.sin(theta);
    return {
      nx,
      nz,
      d,
      basis: {
        origin: [nx * d, 0, nz * d],
        uAxis: [nz, 0, -nx],
        vAxis: [0, 1, 0],
        normal: [nx, 0, nz]
      }
    };
  };

  const [minA, maxA] = projectBoundsOntoNormal(bounds, Math.cos(alpha), Math.sin(alpha));
  const [minB, maxB] = projectBoundsOntoNormal(bounds, Math.cos(beta), Math.sin(beta));

  const dAs = evenlySpaced(minA, maxA, params.aSlices);
  const dBs = evenlySpaced(minB, maxB, params.bSlices);

  const setA = dAs.map((d, idx) => {
    const info = makeVerticalBasis(alpha, d);
    let mp = sliceMeshByPlane(
      positions,
      info.basis.origin,
      info.basis.uAxis,
      info.basis.vAxis,
      info.basis.normal
    );
    if (params.hollowRibs && mp.length > 0) {
      mp = hollowMultiPolygon(mp, params.ribWidth);
    }
    return { idx, ...info, mp, slots: [] };
  });

  const setB = dBs.map((d, idx) => {
    const info = makeVerticalBasis(beta, d);
    let mp = sliceMeshByPlane(
      positions,
      info.basis.origin,
      info.basis.uAxis,
      info.basis.vAxis,
      info.basis.normal
    );
    if (params.hollowRibs && mp.length > 0) {
      mp = hollowMultiPolygon(mp, params.ribWidth);
    }
    return { idx, ...info, mp, slots: [] };
  });

  // Slot width widens by 1/sin(angle) for skewed sliceforms so angled sheets fit cleanly
  const slotWidth = Math.max(0.2, (params.thickness - params.kerf) / Math.sin(angleRad));
  const halfSlot = slotWidth * 0.5;

  for (const a of setA) {
    if (a.mp.length === 0) continue;
    for (const b of setB) {
      if (b.mp.length === 0) continue;

      // Intersection of x*a.nx + z*a.nz = a.d and x*b.nx + z*b.nz = b.d
      const det = a.nx * b.nz - a.nz * b.nx;
      if (Math.abs(det) < 1e-5) continue;
      const ix = (a.d * b.nz - b.d * a.nz) / det;
      const iz = (a.nx * b.d - b.nx * a.d) / det;

      const uInA = ix * a.basis.uAxis[0] + iz * a.basis.uAxis[2];
      const uInB = ix * b.basis.uAxis[0] + iz * b.basis.uAxis[2];

      const intA = scanlineIntervals(a.mp, "u", uInA);
      const intB = scanlineIntervals(b.mp, "u", uInB);
      const overlaps = intersectIntervals(intA, intB);

      for (const [yLo, yHi] of overlaps) {
        if (yHi - yLo < minSlotLen) continue;
        const yMid = (yLo + yHi) * 0.5;
        // Set A slides down from above (bottom-entry slots); Set B sits upright (top-entry slots)
        a.slots.push(makeRectPoly(uInA - halfSlot, yLo - 1.5, uInA + halfSlot, yMid));
        b.slots.push(makeRectPoly(uInB - halfSlot, yMid, uInB + halfSlot, yHi + 1.5));
      }
    }
  }

  const slices = [];
  const liftHeight = bounds.sizeY * 1.35 + 25;

  for (const item of setA) {
    const finalMp = safeDifference(item.mp, item.slots);
    const id = `A-${String(item.idx + 1).padStart(2, "0")}`;
    // Explode lifts Set A clear above Set B's slots and fans slices apart
    const explodeDir = [item.nx * item.d * 0.7, liftHeight, item.nz * item.d * 0.7];
    slices.push(...splitIslands(id, "A", finalMp, item.basis, explodeDir));
  }

  for (const item of setB) {
    const finalMp = safeDifference(item.mp, item.slots);
    const id = `B-${String(item.idx + 1).padStart(2, "0")}`;
    const explodeDir = [item.nx * item.d * 0.7, 0, item.nz * item.d * 0.7];
    slices.push(...splitIslands(id, "B", finalMp, item.basis, explodeDir));
  }

  return slices;
}

/**
 * Generates a Radial Sliceform (starburst fins + interlocking horizontal rings).
 */
function generateRadialSliceform(positions, bounds, params, halfSlot, minSlotLen) {
  const finCount = params.radialFins;
  const ringCount = params.radialRings;
  const coreR = Math.max(1, params.radialCore);

  const ys = evenlySpaced(bounds.minY, bounds.maxY, ringCount);
  const halfPlaneClip = makeRectPoly(coreR, -5000, 5000, 5000);
  const coreCircle = makeCirclePoly(coreR, 28);

  const fins = [];
  for (let i = 0; i < finCount; i++) {
    const theta = (i / finCount) * Math.PI * 2;
    const ct = Math.cos(theta), st = Math.sin(theta);
    // Right-handed: [ct, 0, st] x [0, 1, 0] = [-st, 0, ct] (det = +1)
    const basis = {
      origin: [0, 0, 0],
      uAxis: [ct, 0, st],
      vAxis: [0, 1, 0],
      normal: [-st, 0, ct]
    };
    let mp = sliceMeshByPlane(positions, basis.origin, basis.uAxis, basis.vAxis, basis.normal);
    if (mp.length > 0) {
      try {
        mp = polygonClipping.intersection(mp, halfPlaneClip);
      } catch {
        mp = [];
      }
      if (params.hollowRibs && mp.length > 0) {
        mp = hollowMultiPolygon(mp, params.ribWidth);
      }
    }
    fins.push({ idx: i, theta, ct, st, basis, mp, slots: [] });
  }

  const rings = ys.map((y, idx) => {
    // Right-handed: [1, 0, 0] x [0, 0, -1] = [0, 1, 0] (det = +1)
    // Note: v = -z in 3D, so a 3D ray (ct, st) in XZ maps to (ct, -st) in ring (u, v)!
    const basis = {
      origin: [0, y, 0],
      uAxis: [1, 0, 0],
      vAxis: [0, 0, -1],
      normal: [0, 1, 0]
    };
    let mp = sliceMeshByPlane(positions, basis.origin, basis.uAxis, basis.vAxis, basis.normal);
    if (mp.length > 0 && coreR > 1) {
      mp = safeDifference(mp, [coreCircle]);
    }
    if (params.hollowRibs && mp.length > 0) {
      mp = hollowMultiPolygon(mp, params.ribWidth);
    }
    return { idx, y, basis, mp, slots: [] };
  });

  for (const fin of fins) {
    if (fin.mp.length === 0) continue;
    for (const ring of rings) {
      if (ring.mp.length === 0) continue;
      const intFin = scanlineIntervals(fin.mp, "v", ring.y);
      // In ring's (u, v) = (x, -z), the fin's radial direction (ct, st) is (ct, -st)
      const intRing = rayIntervals2D(ring.mp, fin.ct, -fin.st);
      const overlaps = intersectIntervals(intFin, intRing);

      for (const [rLo, rHi] of overlaps) {
        if (rHi - rLo < minSlotLen) continue;
        const rMid = (rLo + rHi) * 0.5;
        fin.slots.push(
          makeRectPoly(rLo - 1.5, ring.y - halfSlot, rMid, ring.y + halfSlot)
        );
        ring.slots.push(
          makeRotatedRectPoly(0, 0, fin.ct, -fin.st, rMid, rHi + 1.5, halfSlot)
        );
      }
    }
  }

  const slices = [];
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  const radialSpread = Math.max(bounds.sizeX, bounds.sizeZ) * 0.55 + 30;

  for (const fin of fins) {
    const finalMp = safeDifference(fin.mp, fin.slots);
    const id = `R-${String(fin.idx + 1).padStart(2, "0")}`;
    const explodeDir = [fin.ct * radialSpread, 0, fin.st * radialSpread];
    slices.push(...splitIslands(id, "R", finalMp, fin.basis, explodeDir));
  }

  for (const ring of rings) {
    const finalMp = safeDifference(ring.mp, ring.slots);
    const id = `Y-${String(ring.idx + 1).padStart(2, "0")}`;
    const explodeDir = [0, (ring.y - cy) * 2.2, 0];
    slices.push(...splitIslands(id, "Y", finalMp, ring.basis, explodeDir));
  }

  return slices;
}
