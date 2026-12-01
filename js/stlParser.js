/**
 * Binary & ASCII STL parser, mesh transform helpers, and watertight procedural samples.
 */

export function parseSTL(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  const isBinary = checkBinarySTL(arrayBuffer, dv);
  const positions = isBinary ? parseBinarySTL(dv) : parseAsciiSTL(arrayBuffer);
  return {
    positions,
    triCount: positions.length / 9
  };
}

function checkBinarySTL(buffer, dv) {
  if (buffer.byteLength < 84) return false;
  const triCount = dv.getUint32(80, true);
  return 84 + triCount * 50 === buffer.byteLength;
}

function parseBinarySTL(dv) {
  const triCount = dv.getUint32(80, true);
  const positions = new Float32Array(triCount * 9);
  let offset = 84;
  let out = 0;

  for (let i = 0; i < triCount; i++) {
    // Skip normal (12 bytes)
    offset += 12;
    for (let v = 0; v < 3; v++) {
      // STL files are typically Z-up; map (x, y, z) -> (x, z, -y) for Y-up Three.js
      const x = dv.getFloat32(offset, true);
      const y = dv.getFloat32(offset + 4, true);
      const z = dv.getFloat32(offset + 8, true);
      positions[out++] = x;
      positions[out++] = z;
      positions[out++] = -y;
      offset += 12;
    }
    offset += 2; // attribute byte count
  }
  return positions;
}

function parseAsciiSTL(buffer) {
  const text = new TextDecoder().decode(buffer);
  const coords = [];
  const regex = /vertex\s+([-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?)\s+([-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?)\s+([-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?)/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const x = parseFloat(match[1]);
    const y = parseFloat(match[2]);
    const z = parseFloat(match[3]);
    coords.push(x, z, -y);
  }
  return new Float32Array(coords);
}

export function computeBounds(positions) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    minX, minY, minZ, maxX, maxY, maxZ,
    sizeX: maxX - minX,
    sizeY: maxY - minY,
    sizeZ: maxZ - minZ
  };
}

/**
 * Centers X/Z at 0, rests minY on 0, and scales uniformly to targetHeight (mm).
 */
export function normalizeAndScale(rawPositions, targetHeight) {
  const b = computeBounds(rawPositions);
  const h = b.sizeY > 1e-6 ? b.sizeY : 1;
  const scale = targetHeight / h;
  const cx = (b.minX + b.maxX) * 0.5;
  const cz = (b.minZ + b.maxZ) * 0.5;

  const out = new Float32Array(rawPositions.length);
  for (let i = 0; i < rawPositions.length; i += 3) {
    out[i] = (rawPositions[i] - cx) * scale;
    out[i + 1] = (rawPositions[i + 1] - b.minY) * scale;
    out[i + 2] = (rawPositions[i + 2] - cz) * scale;
  }
  return out;
}

/**
 * Rotates rawPositions in-place by +90 degrees around 'x', 'y', or 'z'.
 */
export function rotate90(positions, axis) {
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (axis === "x") {
      positions[i + 1] = -z;
      positions[i + 2] = y;
    } else if (axis === "y") {
      positions[i] = z;
      positions[i + 2] = -x;
    } else if (axis === "z") {
      positions[i] = -y;
      positions[i + 1] = x;
    }
  }
}

/* ---------------- Procedural Watertight Sample Models ---------------- */

export function generateSampleModel(name) {
  switch (name) {
    case "sphere":
      return createUVSphere(60, 28, 20);
    case "vase":
      return createTwistedVase(140, 32, 24);
    case "star":
      return create3DStar(70, 30, 32);
    case "torus":
    default:
      return createTorus(50, 22, 36, 20);
  }
}

function pushTri(arr, a, b, c) {
  arr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

function createTorus(R, r, segU, segV) {
  const arr = [];
  const pt = (u, v) => {
    const cu = Math.cos(u), su = Math.sin(u);
    const cv = Math.cos(v), sv = Math.sin(v);
    // Lay torus horizontally on XZ build plate so vertical sliceform ribs form clean cross-sections
    const x = (R + r * cv) * cu;
    const y = r * sv + r;
    const z = (R + r * cv) * su;
    return [x, y, z];
  };

  for (let i = 0; i < segU; i++) {
    const u0 = (i / segU) * Math.PI * 2;
    const u1 = ((i + 1) / segU) * Math.PI * 2;
    for (let j = 0; j < segV; j++) {
      const v0 = (j / segV) * Math.PI * 2;
      const v1 = ((j + 1) / segV) * Math.PI * 2;
      const p00 = pt(u0, v0), p10 = pt(u1, v0);
      const p11 = pt(u1, v1), p01 = pt(u0, v1);
      pushTri(arr, p00, p10, p11);
      pushTri(arr, p00, p11, p01);
    }
  }
  const positions = new Float32Array(arr);
  return { positions, triCount: positions.length / 9 };
}

function createUVSphere(radius, segU, segV) {
  const arr = [];
  const pt = (i, j) => {
    const theta = (i / segU) * Math.PI * 2;
    const phi = (j / segV) * Math.PI;
    return [
      radius * Math.sin(phi) * Math.cos(theta),
      radius * Math.cos(phi) + radius,
      radius * Math.sin(phi) * Math.sin(theta)
    ];
  };
  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const p00 = pt(i, j), p10 = pt(i + 1, j);
      const p11 = pt(i + 1, j + 1), p01 = pt(i, j + 1);
      if (j > 0) pushTri(arr, p00, p10, p11);
      if (j < segV - 1) pushTri(arr, p00, p11, p01);
    }
  }
  const positions = new Float32Array(arr);
  return { positions, triCount: positions.length / 9 };
}

function createTwistedVase(height, segU, segV) {
  const arr = [];
  const radiusAt = (t, theta) => {
    const profile = 34 + 16 * Math.sin(t * Math.PI * 1.65 - 0.3);
    const flute = 4.5 * Math.cos(6 * theta + t * Math.PI * 1.5);
    return profile + flute;
  };

  const ring = (j) => {
    const t = j / segV;
    const y = t * height;
    const pts = [];
    for (let i = 0; i < segU; i++) {
      const theta = (i / segU) * Math.PI * 2;
      const r = radiusAt(t, theta);
      pts.push([r * Math.cos(theta), y, r * Math.sin(theta)]);
    }
    return pts;
  };

  const rings = [];
  for (let j = 0; j <= segV; j++) rings.push(ring(j));

  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const iNext = (i + 1) % segU;
      pushTri(arr, rings[j][i], rings[j][iNext], rings[j + 1][iNext]);
      pushTri(arr, rings[j][i], rings[j + 1][iNext], rings[j + 1][i]);
    }
  }

  // Cap bottom and top
  const botCenter = [0, 0, 0];
  const topCenter = [0, height, 0];
  for (let i = 0; i < segU; i++) {
    const iNext = (i + 1) % segU;
    pushTri(arr, botCenter, rings[0][iNext], rings[0][i]);
    pushTri(arr, topCenter, rings[segV][i], rings[segV][iNext]);
  }

  const positions = new Float32Array(arr);
  return { positions, triCount: positions.length / 9 };
}

function create3DStar(outerR, innerR, depth) {
  const arr = [];
  const points = 5;
  const contour = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    contour.push([r * Math.cos(a), -r * Math.sin(a) + outerR]);
  }
  const frontApex = [0, outerR, depth];
  const backApex = [0, outerR, -depth];
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    pushTri(arr, [a[0], a[1], 0], [b[0], b[1], 0], frontApex);
    pushTri(arr, [b[0], b[1], 0], [a[0], a[1], 0], backApex);
  }
  const positions = new Float32Array(arr);
  return { positions, triCount: positions.length / 9 };
}
