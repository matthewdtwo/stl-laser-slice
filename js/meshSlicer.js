import polygonClipping from "polygon-clipping";

/**
 * Slices a triangle mesh by an arbitrary plane and returns a MultiPolygon
 * in the plane's local 2D (u, v) coordinates.
 */
export function sliceMeshByPlane(positions, origin, uAxis, vAxis, normal) {
  const segments = [];
  const ox = origin[0], oy = origin[1], oz = origin[2];
  const nx = normal[0], ny = normal[1], nz = normal[2];
  const ux = uAxis[0], uy = uAxis[1], uz = uAxis[2];
  const vx = vAxis[0], vy = vAxis[1], vz = vAxis[2];

  const eps = 1e-5;
  const nudge = (d) => (Math.abs(d) < eps ? (d >= 0 ? eps : -eps) : d);

  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
    const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5];
    const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8];

    const da = nudge((ax - ox) * nx + (ay - oy) * ny + (az - oz) * nz);
    const db = nudge((bx - ox) * nx + (by - oy) * ny + (bz - oz) * nz);
    const dc = nudge((cx - ox) * nx + (cy - oy) * ny + (cz - oz) * nz);

    const sa = da > 0, sb = db > 0, sc = dc > 0;
    if (sa === sb && sb === sc) continue;

    const pts = [];
    const interp = (x1, y1, z1, d1, x2, y2, z2, d2) => {
      const t = d1 / (d1 - d2);
      const px = x1 + t * (x2 - x1) - ox;
      const py = y1 + t * (y2 - y1) - oy;
      const pz = z1 + t * (z2 - z1) - oz;
      pts.push([px * ux + py * uy + pz * uz, px * vx + py * vy + pz * vz]);
    };

    if (sa !== sb) interp(ax, ay, az, da, bx, by, bz, db);
    if (sb !== sc) interp(bx, by, bz, db, cx, cy, cz, dc);
    if (sc !== sa) interp(cx, cy, cz, dc, ax, ay, az, da);

    if (pts.length === 2) {
      const dx = pts[1][0] - pts[0][0];
      const dy = pts[1][1] - pts[0][1];
      if (dx * dx + dy * dy > 1e-8) {
        segments.push(pts[0], pts[1]);
      }
    }
  }

  return chainSegmentsToMultiPolygon(segments);
}

function chainSegmentsToMultiPolygon(segments) {
  if (segments.length < 6) return [];

  const q = (v) => Math.round(v * 1000); // 1e-3 mm grid
  const keyOf = (p) => `${q(p[0])},${q(p[1])}`;

  const adj = new Map();
  const segCount = segments.length / 2;
  const used = new Uint8Array(segCount);

  for (let i = 0; i < segCount; i++) {
    const a = segments[i * 2];
    const b = segments[i * 2 + 1];
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (ka === kb) {
      used[i] = 1;
      continue;
    }
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka).push({ seg: i, end: 0 });
    adj.get(kb).push({ seg: i, end: 1 });
  }

  const rings = [];

  for (let i = 0; i < segCount; i++) {
    if (used[i]) continue;
    used[i] = 1;

    const ring = [segments[i * 2], segments[i * 2 + 1]];
    const startKey = keyOf(ring[0]);
    let curKey = keyOf(ring[ring.length - 1]);

    let guard = 0;
    while (curKey !== startKey && guard++ < segCount + 2) {
      const list = adj.get(curKey);
      if (!list) break;
      let nextEdge = null;
      for (let j = 0; j < list.length; j++) {
        if (!used[list[j].seg]) {
          nextEdge = list[j];
          break;
        }
      }
      if (!nextEdge) break;
      used[nextEdge.seg] = 1;
      const nextPt = segments[nextEdge.seg * 2 + (1 - nextEdge.end)];
      ring.push(nextPt);
      curKey = keyOf(nextPt);
    }

    if (ring.length >= 4) {
      const first = ring[0];
      const last = ring[ring.length - 1];
      const distSq = (first[0] - last[0]) ** 2 + (first[1] - last[1]) ** 2;
      if (distSq < 0.04) {
        ring[ring.length - 1] = [first[0], first[1]];
        const area = Math.abs(ringSignedArea(ring));
        if (area >= 0.25) {
          rings.push(simplifyCollinear(ring));
        }
      }
    }
  }

  if (rings.length === 0) return [];
  if (rings.length === 1) return [[ensureCCW(rings[0])]];

  // Even-odd parity via polygon-clipping.xor resolves outer boundaries & holes
  try {
    let mp = [[ensureCCW(rings[0])]];
    for (let i = 1; i < rings.length; i++) {
      mp = polygonClipping.xor(mp, [[ensureCCW(rings[i])]]);
    }
    return mp;
  } catch {
    return rings.map((r) => [ensureCCW(r)]);
  }
}

export function ringSignedArea(ring) {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return area * 0.5;
}

function ensureCCW(ring) {
  return ringSignedArea(ring) < 0 ? [...ring].reverse() : ring;
}

function simplifyCollinear(ring) {
  if (ring.length <= 4) return ring;
  const out = [ring[0]];
  for (let i = 1; i < ring.length - 1; i++) {
    const a = out[out.length - 1];
    const b = ring[i];
    const c = ring[i + 1];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) > 1e-5) {
      out.push(b);
    }
  }
  out.push(ring[ring.length - 1]);
  return out.length >= 4 ? out : ring;
}

/**
 * Finds sorted [lo, hi] intervals along a scanline axis ('u' or 'v') at `coord`.
 */
export function scanlineIntervals(multiPoly, axis, coord) {
  const c = coord + 1.37e-5; // Avoid exact vertex hits
  const hits = [];
  const idx = axis === "u" ? 0 : 1;
  const other = 1 - idx;

  for (const poly of multiPoly) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const p1 = ring[i];
        const p2 = ring[i + 1];
        const a1 = p1[idx], a2 = p2[idx];
        if ((a1 < c && a2 > c) || (a2 < c && a1 > c)) {
          const t = (c - a1) / (a2 - a1);
          hits.push(p1[other] + t * (p2[other] - p1[other]));
        }
      }
    }
  }

  hits.sort((a, b) => a - b);
  const intervals = [];
  for (let i = 0; i + 1 < hits.length; i += 2) {
    if (hits[i + 1] - hits[i] > 0.1) {
      intervals.push([hits[i], hits[i + 1]]);
    }
  }
  return intervals;
}

/**
 * Intersects two sorted lists of [lo, hi] intervals.
 */
export function intersectIntervals(listA, listB) {
  const out = [];
  for (const [a0, a1] of listA) {
    for (const [b0, b1] of listB) {
      const lo = Math.max(a0, b0);
      const hi = Math.min(a1, b1);
      if (hi > lo) out.push([lo, hi]);
    }
  }
  return out;
}

/**
 * Computes bounding box of a MultiPolygon: { minU, minV, maxU, maxV }.
 */
export function multiPolyBounds(multiPoly) {
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const poly of multiPoly) {
    for (const ring of poly) {
      for (const [u, v] of ring) {
        if (u < minU) minU = u;
        if (v < minV) minV = v;
        if (u > maxU) maxU = u;
        if (v > maxV) maxV = v;
      }
    }
  }
  return { minU, minV, maxU, maxV };
}

/**
 * Creates a hollow rim from a MultiPolygon by insetting outer rings by `wallThickness`.
 */
export function hollowMultiPolygon(multiPoly, wallThickness) {
  if (wallThickness <= 0 || multiPoly.length === 0) return multiPoly;
  const cutouts = [];

  for (const poly of multiPoly) {
    const outer = poly[0];
    if (!outer || outer.length < 4) continue;
    const inset = insetRing(ensureCCW(outer), wallThickness);
    if (inset && Math.abs(ringSignedArea(inset)) > 4) {
      cutouts.push([inset]);
    }
  }

  if (cutouts.length === 0) return multiPoly;
  try {
    return polygonClipping.difference(multiPoly, ...cutouts);
  } catch {
    return multiPoly;
  }
}

function insetRing(ccwRing, dist) {
  const n = ccwRing.length - 1; // last == first
  if (n < 3) return null;
  const out = [];

  for (let i = 0; i < n; i++) {
    const prev = ccwRing[(i - 1 + n) % n];
    const curr = ccwRing[i];
    const next = ccwRing[(i + 1) % n];

    const dx1 = curr[0] - prev[0], dy1 = curr[1] - prev[1];
    const l1 = Math.hypot(dx1, dy1);
    const dx2 = next[0] - curr[0], dy2 = next[1] - curr[1];
    const l2 = Math.hypot(dx2, dy2);
    if (l1 < 1e-6 || l2 < 1e-6) continue;

    // Inward normals for CCW ring: (-dy, dx)
    const n1x = -dy1 / l1, n1y = dx1 / l1;
    const n2x = -dy2 / l2, n2y = dx2 / l2;

    let bx = n1x + n2x, by = n1y + n2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-5) {
      out.push([curr[0] + n1x * dist, curr[1] + n1y * dist]);
    } else {
      bx /= bl;
      by /= bl;
      const cosHalf = Math.max(0.35, bx * n1x + by * n1y); // miter clamp
      const miter = dist / cosHalf;
      out.push([curr[0] + bx * miter, curr[1] + by * miter]);
    }
  }

  if (out.length < 3) return null;
  out.push([out[0][0], out[0][1]]);
  return out;
}
