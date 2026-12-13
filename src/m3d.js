'use strict';
/*
 * M3D core — headless parametric 3D modelling for scripts and AI agents.
 *
 * A scene is a list of named parts. Each part is a watertight triangulated
 * mesh generated from a parametric primitive (box, cylinder, sphere, torus,
 * tube, cone, pyramid, wedge, extruded polygon, lathe profile), then moved
 * by translate / rotate / scale. Parts merge into one scene for measuring,
 * validating and exporting (STL, OBJ, PLY, glTF, SVG preview).
 *
 * There is deliberately no CSG boolean engine: overlapping parts stay
 * separate shells and are reported as overlap warnings instead of being
 * silently fused. Every primitive below is manifold by construction, and
 * validateMesh() proves it edge by edge.
 */

const DEG = Math.PI / 180;

const COLORS = {
  red: '#d64545', orange: '#e08a3c', amber: '#d9a441', yellow: '#e3c84f',
  green: '#4da35f', teal: '#3aa79c', cyan: '#3f9fc4', blue: '#4a72c4',
  indigo: '#5b5fc7', violet: '#8a5fc0', pink: '#cf6fa5', brown: '#9a6b4f',
  grey: '#8b9299', gray: '#8b9299', white: '#e8eaed', black: '#2b2f36',
};

function fail(message) { throw new Error(message); }

function num(value, what) {
  const n = Number(value);
  if (!Number.isFinite(n)) fail(`${what} must be a number, got ${JSON.stringify(value)}`);
  return n;
}
function positive(value, what) {
  const n = num(value, what);
  if (n <= 0) fail(`${what} must be > 0, got ${n}`);
  return n;
}
function segments(value, what, min = 3) {
  const n = Math.round(num(value, what));
  if (n < min || n > 512) fail(`${what} must be between ${min} and 512, got ${value}`);
  return n;
}
function vec3(value, what, fallback) {
  if (value === undefined || value === null) {
    if (fallback) return fallback.slice();
    fail(`${what} is required`);
  }
  if (typeof value === 'number') return [value, value, value];
  if (!Array.isArray(value) || value.length !== 3) fail(`${what} must be [x, y, z]`);
  return value.map((v, i) => num(v, `${what}[${i}]`));
}
function colorOf(value) {
  if (!value) return '#4a72c4';
  const v = String(value).trim().toLowerCase();
  if (COLORS[v]) return COLORS[v];
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return '#' + v.slice(1).split('').map((c) => c + c).join('');
  fail(`unknown colour ${JSON.stringify(value)} (use a name like "teal" or #rrggbb)`);
}

/* ---------- small vector helpers ---------- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a) => Math.hypot(a[0], a[1], a[2]);
function unit(a) {
  const l = length(a);
  return l === 0 ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
}

/* ---------- mesh builder ---------- */
class Builder {
  constructor(name, color) {
    this.name = name;
    this.color = color;
    this.vertices = [];
    this.faces = [];
    this.index = new Map();
  }
  // Vertices are welded by exact position so shared corners share an index,
  // which is what makes the edge-manifold check meaningful.
  v(x, y, z) {
    const key = `${x.toFixed(9)},${y.toFixed(9)},${z.toFixed(9)}`;
    let i = this.index.get(key);
    if (i === undefined) {
      i = this.vertices.length;
      this.vertices.push([x, y, z]);
      this.index.set(key, i);
    }
    return i;
  }
  tri(a, b, c) {
    if (a === b || b === c || a === c) return;
    this.faces.push([a, b, c]);
  }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
  build() {
    return { name: this.name, color: this.color, vertices: this.vertices, faces: this.faces };
  }
}

function ring(builder, radius, z, n, phase = 0) {
  const ids = [];
  for (let i = 0; i < n; i++) {
    const t = phase + (i / n) * Math.PI * 2;
    ids.push(builder.v(radius * Math.cos(t), radius * Math.sin(t), z));
  }
  return ids;
}
// Side wall between two rings of equal size (lower first). Winding faces out.
function wall(builder, lower, upper) {
  const n = lower.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    builder.quad(lower[i], lower[j], upper[j], upper[i]);
  }
}
function capFan(builder, ids, z, up) {
  const centre = builder.v(0, 0, z);
  const n = ids.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (up) builder.tri(centre, ids[i], ids[j]);
    else builder.tri(centre, ids[j], ids[i]);
  }
}

/* ---------- primitives (centred on the origin, Z up) ---------- */

function primBox(b, p) {
  const [w, d, h] = vec3(p.size, 'box size').map((v, i) => positive(v, `box size[${i}]`));
  const x = w / 2, y = d / 2, z = h / 2;
  const c = [
    b.v(-x, -y, -z), b.v(x, -y, -z), b.v(x, y, -z), b.v(-x, y, -z),
    b.v(-x, -y, z), b.v(x, -y, z), b.v(x, y, z), b.v(-x, y, z),
  ];
  b.quad(c[0], c[3], c[2], c[1]); // bottom
  b.quad(c[4], c[5], c[6], c[7]); // top
  b.quad(c[0], c[1], c[5], c[4]); // front (-y)
  b.quad(c[1], c[2], c[6], c[5]); // right (+x)
  b.quad(c[2], c[3], c[7], c[6]); // back (+y)
  b.quad(c[3], c[0], c[4], c[7]); // left (-x)
}

function primCylinder(b, p) {
  const r = positive(p.radius, 'cylinder radius');
  const h = positive(p.height, 'cylinder height');
  const n = segments(p.segments ?? 48, 'cylinder segments');
  const lower = ring(b, r, -h / 2, n);
  const upper = ring(b, r, h / 2, n);
  wall(b, lower, upper);
  capFan(b, lower, -h / 2, false);
  capFan(b, upper, h / 2, true);
}

function primCone(b, p) {
  const r = positive(p.radius, 'cone radius');
  const h = positive(p.height, 'cone height');
  const n = segments(p.segments ?? 48, 'cone segments');
  const base = ring(b, r, -h / 2, n);
  const apex = b.v(0, 0, h / 2);
  for (let i = 0; i < n; i++) b.tri(base[i], base[(i + 1) % n], apex);
  capFan(b, base, -h / 2, false);
}

function primSphere(b, p) {
  const r = positive(p.radius, 'sphere radius');
  const w = segments(p.segments ?? 48, 'sphere segments', 4);
  const h = segments(p.rings ?? Math.max(4, Math.round(w / 2)), 'sphere rings', 2);
  const top = b.v(0, 0, r);
  const bottom = b.v(0, 0, -r);
  const rings = [];
  for (let j = 1; j < h; j++) {
    const phi = (j / h) * Math.PI; // from +z
    rings.push(ring(b, r * Math.sin(phi), r * Math.cos(phi), w));
  }
  const first = rings[0];
  for (let i = 0; i < w; i++) b.tri(top, first[i], first[(i + 1) % w]);
  for (let j = 0; j + 1 < rings.length; j++) wall(b, rings[j + 1], rings[j]);
  const last = rings[rings.length - 1];
  for (let i = 0; i < w; i++) b.tri(bottom, last[(i + 1) % w], last[i]);
}

function primTorus(b, p) {
  const R = positive(p.radius, 'torus radius (ring centre to tube centre)');
  const r = positive(p.tube, 'torus tube radius');
  if (r >= R) fail('torus tube radius must be smaller than the ring radius');
  const n = segments(p.segments ?? 64, 'torus segments', 4);
  const m = segments(p.tubeSegments ?? 24, 'torus tubeSegments', 3);
  const grid = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const row = [];
    for (let j = 0; j < m; j++) {
      const s = (j / m) * Math.PI * 2;
      const rad = R + r * Math.cos(s);
      row.push(b.v(rad * Math.cos(t), rad * Math.sin(t), r * Math.sin(s)));
    }
    grid.push(row);
  }
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    for (let j = 0; j < m; j++) {
      const j2 = (j + 1) % m;
      b.quad(grid[i][j], grid[i2][j], grid[i2][j2], grid[i][j2]);
    }
  }
}

function primTube(b, p) {
  const outer = positive(p.outer, 'tube outer radius');
  const inner = positive(p.inner, 'tube inner radius');
  if (inner >= outer) fail('tube inner radius must be smaller than the outer radius');
  const h = positive(p.height, 'tube height');
  const n = segments(p.segments ?? 48, 'tube segments');
  const oLow = ring(b, outer, -h / 2, n), oUp = ring(b, outer, h / 2, n);
  const iLow = ring(b, inner, -h / 2, n), iUp = ring(b, inner, h / 2, n);
  wall(b, oLow, oUp); // outside
  for (let i = 0; i < n; i++) { // inside, facing the bore
    const j = (i + 1) % n;
    b.quad(iLow[j], iLow[i], iUp[i], iUp[j]);
    b.quad(oUp[i], oUp[j], iUp[j], iUp[i]); // top annulus
    b.quad(oLow[j], oLow[i], iLow[i], iLow[j]); // bottom annulus
  }
}

function primPyramid(b, p) {
  const [w, d, h] = vec3(p.size, 'pyramid size').map((v, i) => positive(v, `pyramid size[${i}]`));
  const x = w / 2, y = d / 2, z = h / 2;
  const c = [b.v(-x, -y, -z), b.v(x, -y, -z), b.v(x, y, -z), b.v(-x, y, -z)];
  const apex = b.v(0, 0, z);
  b.quad(c[0], c[3], c[2], c[1]);
  for (let i = 0; i < 4; i++) b.tri(c[i], c[(i + 1) % 4], apex);
}

function primWedge(b, p) {
  // Ramp: full height at the back (+y), sloping down to the front edge (-y).
  const [w, d, h] = vec3(p.size, 'wedge size').map((v, i) => positive(v, `wedge size[${i}]`));
  const x = w / 2, y = d / 2, z = h / 2;
  const a = b.v(-x, -y, -z), c = b.v(x, -y, -z);       // front bottom edge
  const e = b.v(x, y, -z), f = b.v(-x, y, -z);         // back bottom
  const g = b.v(x, y, z), k = b.v(-x, y, z);           // back top
  b.quad(a, f, e, c);        // bottom
  b.quad(f, k, g, e);        // back
  b.tri(c, e, g);             // right side
  b.tri(a, k, f);             // left side
  b.quad(a, c, g, k);        // slope
}

/* ---------- polygon triangulation (ear clipping) ---------- */

function signedArea2(points) {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function segmentsCross(p1, p2, p3, p4) {
  const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
         ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function checkSimplePolygon(points, what) {
  const n = points.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const adjacent = j === i + 1 || (i === 0 && j === n - 1);
      if (adjacent) continue;
      if (segmentsCross(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) {
        fail(`${what} outline crosses itself between edges ${i} and ${j}; use a simple (non-self-intersecting) polygon`);
      }
    }
  }
}

function triangulate(points) {
  // points: CCW simple polygon. Returns index triples, CCW.
  const idx = points.map((_, i) => i);
  const tris = [];
  const cross2 = (a, b, c) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p, a, b, c) =>
    cross2(a, b, p) > 1e-12 && cross2(b, c, p) > 1e-12 && cross2(c, a, p) > 1e-12;
  let guard = points.length * points.length + 10;
  while (idx.length > 3) {
    if (guard-- <= 0) fail('could not triangulate the polygon outline');
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const prev = idx[(i + idx.length - 1) % idx.length];
      const cur = idx[i];
      const next = idx[(i + 1) % idx.length];
      const a = points[prev], c = points[cur], d = points[next];
      if (cross2(a, c, d) <= 1e-12) continue; // reflex or collinear
      let ear = true;
      for (const k of idx) {
        if (k === prev || k === cur || k === next) continue;
        if (inTri(points[k], a, c, d)) { ear = false; break; }
      }
      if (!ear) continue;
      tris.push([prev, cur, next]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) fail('could not triangulate the polygon outline (is it simple and non-degenerate?)');
  }
  tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

function primExtrude(b, p) {
  if (!Array.isArray(p.points) || p.points.length < 3) {
    fail('extrude points must be a list of at least 3 [x, y] pairs');
  }
  let points = p.points.map((pt, i) => {
    if (!Array.isArray(pt) || pt.length !== 2) fail(`extrude points[${i}] must be [x, y]`);
    return [num(pt[0], `extrude points[${i}][0]`), num(pt[1], `extrude points[${i}][1]`)];
  });
  // Drop a repeated closing point.
  const first = points[0], last = points[points.length - 1];
  if (points.length > 3 && first[0] === last[0] && first[1] === last[1]) points = points.slice(0, -1);
  for (let i = 0; i < points.length; i++) {
    const q = points[(i + 1) % points.length];
    if (points[i][0] === q[0] && points[i][1] === q[1]) fail(`extrude points ${i} is duplicated`);
  }
  checkSimplePolygon(points, 'extrude');
  if (signedArea2(points) < 0) points = points.slice().reverse();
  if (Math.abs(signedArea2(points)) < 1e-12) fail('extrude outline has zero area');
  const depth = positive(p.depth, 'extrude depth');
  const lower = points.map(([x, y]) => b.v(x, y, -depth / 2));
  const upper = points.map(([x, y]) => b.v(x, y, depth / 2));
  wall(b, lower, upper);
  for (const [i, j, k] of triangulate(points)) {
    b.tri(upper[i], upper[j], upper[k]);
    b.tri(lower[i], lower[k], lower[j]);
  }
}

function primLathe(b, p) {
  if (!Array.isArray(p.profile) || p.profile.length < 2) {
    fail('lathe profile must be a list of at least 2 [radius, z] pairs, bottom to top');
  }
  const profile = p.profile.map((pt, i) => {
    if (!Array.isArray(pt) || pt.length !== 2) fail(`lathe profile[${i}] must be [radius, z]`);
    const r = num(pt[0], `lathe profile[${i}][0]`);
    if (r < 0) fail(`lathe profile[${i}] radius must be >= 0`);
    return [r, num(pt[1], `lathe profile[${i}][1]`)];
  });
  for (let i = 1; i < profile.length; i++) {
    if (profile[i][1] < profile[i - 1][1]) {
      fail('lathe profile z must not decrease (list it bottom to top)');
    }
    if (profile[i][0] === 0 && profile[i - 1][0] === 0) {
      fail('lathe profile has two axis points in a row');
    }
  }
  const n = segments(p.segments ?? 64, 'lathe segments');
  const levels = profile.map(([r, z]) => (r === 0 ? b.v(0, 0, z) : ring(b, r, z, n)));
  for (let i = 0; i + 1 < levels.length; i++) {
    const lo = levels[i], hi = levels[i + 1];
    if (Array.isArray(lo) && Array.isArray(hi)) wall(b, lo, hi);
    else if (!Array.isArray(lo) && Array.isArray(hi)) {
      for (let k = 0; k < n; k++) b.tri(lo, hi[(k + 1) % n], hi[k]);
    } else if (Array.isArray(lo) && !Array.isArray(hi)) {
      for (let k = 0; k < n; k++) b.tri(lo[k], lo[(k + 1) % n], hi);
    }
  }
  const firstLevel = levels[0];
  const lastLevel = levels[levels.length - 1];
  if (Array.isArray(firstLevel)) capFan(b, firstLevel, profile[0][1], false);
  if (Array.isArray(lastLevel)) capFan(b, lastLevel, profile[profile.length - 1][1], true);
}

const PRIMITIVES = {
  box: primBox, cylinder: primCylinder, cone: primCone, sphere: primSphere,
  torus: primTorus, tube: primTube, pyramid: primPyramid, wedge: primWedge,
  extrude: primExtrude, lathe: primLathe,
};

/* ---------- transforms ---------- */

function rotatePoint([x, y, z], [rx, ry, rz]) {
  // Intrinsic X then Y then Z, degrees.
  let c = Math.cos(rx * DEG), s = Math.sin(rx * DEG);
  [y, z] = [y * c - z * s, y * s + z * c];
  c = Math.cos(ry * DEG); s = Math.sin(ry * DEG);
  [x, z] = [x * c + z * s, -x * s + z * c];
  c = Math.cos(rz * DEG); s = Math.sin(rz * DEG);
  [x, y] = [x * c - y * s, x * s + y * c];
  return [x, y, z];
}

function transformMesh(mesh, part) {
  const at = vec3(part.at, 'at', [0, 0, 0]);
  const rot = vec3(part.rot, 'rot', [0, 0, 0]);
  const scale = vec3(part.scale, 'scale', [1, 1, 1]);
  if (scale.some((s) => s === 0)) fail(`part "${mesh.name}" scale must not contain 0`);
  const flip = scale[0] * scale[1] * scale[2] < 0;
  const vertices = mesh.vertices.map((v) => {
    const scaled = [v[0] * scale[0], v[1] * scale[1], v[2] * scale[2]];
    const rotated = rotatePoint(scaled, rot);
    return [rotated[0] + at[0], rotated[1] + at[1], rotated[2] + at[2]];
  });
  const faces = flip
    ? mesh.faces.map(([a, b, c]) => [a, c, b])
    : mesh.faces.map((f) => f.slice());
  return { name: mesh.name, color: mesh.color, vertices, faces };
}

function buildPart(part, index) {
  if (!part || typeof part !== 'object') fail(`part ${index} must be an object`);
  const type = String(part.type || '').toLowerCase();
  const make = PRIMITIVES[type];
  if (!make) {
    fail(`unknown part type ${JSON.stringify(part.type)} — use one of: ${Object.keys(PRIMITIVES).join(', ')}`);
  }
  const name = String(part.name || `${type}-${index + 1}`);
  const builder = new Builder(name, colorOf(part.color));
  make(builder, part);
  return transformMesh(builder.build(), part);
}

function buildScene(scene) {
  const parts = Array.isArray(scene) ? scene : scene && scene.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    fail('a scene needs a non-empty "parts" list');
  }
  const names = new Set();
  const meshes = parts.map((part, i) => {
    const mesh = buildPart(part, i);
    if (names.has(mesh.name)) fail(`duplicate part name "${mesh.name}"`);
    names.add(mesh.name);
    return mesh;
  });
  return { name: (scene && scene.name) || 'm3d-scene', parts: meshes };
}

/* ---------- measurements & validation ---------- */

function faceNormal(mesh, face) {
  const [a, b, c] = face.map((i) => mesh.vertices[i]);
  return unit(cross(sub(b, a), sub(c, a)));
}

function meshStats(mesh) {
  let volume = 0;
  let area = 0;
  const centroid = [0, 0, 0];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const v of mesh.vertices) {
    for (let i = 0; i < 3; i++) {
      if (v[i] < min[i]) min[i] = v[i];
      if (v[i] > max[i]) max[i] = v[i];
    }
  }
  for (const face of mesh.faces) {
    const [a, b, c] = face.map((i) => mesh.vertices[i]);
    const tet = dot(a, cross(b, c)) / 6;
    volume += tet;
    area += length(cross(sub(b, a), sub(c, a))) / 2;
    for (let i = 0; i < 3; i++) centroid[i] += ((a[i] + b[i] + c[i]) / 4) * tet;
  }
  if (Math.abs(volume) > 1e-12) {
    for (let i = 0; i < 3; i++) centroid[i] /= volume;
  } else {
    for (let i = 0; i < 3; i++) centroid[i] = (min[i] + max[i]) / 2;
  }
  return {
    name: mesh.name,
    vertices: mesh.vertices.length,
    triangles: mesh.faces.length,
    volume,
    area,
    centroid,
    bounds: { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] },
  };
}

function validateMesh(mesh) {
  const directed = new Map();
  let degenerate = 0;
  for (const face of mesh.faces) {
    const [a, b, c] = face.map((i) => mesh.vertices[i]);
    if (length(cross(sub(b, a), sub(c, a))) < 1e-14) degenerate++;
    for (let i = 0; i < 3; i++) {
      const key = `${face[i]}>${face[(i + 1) % 3]}`;
      directed.set(key, (directed.get(key) || 0) + 1);
    }
  }
  let openEdges = 0;
  let flippedEdges = 0;
  const seen = new Set();
  for (const [key, count] of directed) {
    const [a, b] = key.split('>').map(Number);
    const pair = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const forward = directed.get(`${a}>${b}`) || 0;
    const backward = directed.get(`${b}>${a}`) || 0;
    if (forward + backward !== 2) openEdges++;
    else if (forward !== 1 || backward !== 1) flippedEdges++;
  }
  const stats = meshStats(mesh);
  const euler = mesh.vertices.length - seen.size + mesh.faces.length;
  const problems = [];
  if (openEdges) problems.push(`${openEdges} open edge(s) — the shell is not watertight`);
  if (flippedEdges) problems.push(`${flippedEdges} edge(s) shared by two faces wound the same way`);
  if (degenerate) problems.push(`${degenerate} degenerate (zero-area) triangle(s)`);
  if (stats.volume <= 0) problems.push('signed volume is not positive — faces point inward');
  return {
    name: mesh.name,
    watertight: openEdges === 0 && flippedEdges === 0,
    openEdges, flippedEdges, degenerate,
    eulerCharacteristic: euler,
    volume: stats.volume,
    ok: problems.length === 0,
    problems,
  };
}

function pointInMesh(mesh, point) {
  // Ray cast roughly in +x, tilted so it does not run exactly along face
  // diagonals or edges of axis-aligned parts; count crossings
  // (Möller–Trumbore).
  let crossings = 0;
  const dir = unit([1, 0.1234567, 0.0456789]);
  for (const face of mesh.faces) {
    const [a, b, c] = face.map((i) => mesh.vertices[i]);
    const e1 = sub(b, a), e2 = sub(c, a);
    const p = cross(dir, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det;
    const t = sub(point, a);
    const u = dot(t, p) * inv;
    if (u < 0 || u > 1) continue;
    const q = cross(t, e1);
    const v = dot(dir, q) * inv;
    if (v < 0 || u + v > 1) continue;
    if (dot(e2, q) * inv > 1e-9) crossings++;
  }
  return crossings % 2 === 1;
}

function boundsOverlap(a, b) {
  return a.min[0] < b.max[0] && b.min[0] < a.max[0] &&
         a.min[1] < b.max[1] && b.min[1] < a.max[1] &&
         a.min[2] < b.max[2] && b.min[2] < a.max[2];
}

function inspectScene(built) {
  const parts = built.parts.map((mesh) => ({
    ...meshStats(mesh),
    validation: validateMesh(mesh),
  }));
  const min = [0, 1, 2].map((i) => Math.min(...parts.map((p) => p.bounds.min[i])));
  const max = [0, 1, 2].map((i) => Math.max(...parts.map((p) => p.bounds.max[i])));
  const overlaps = [];
  for (let i = 0; i < built.parts.length; i++) {
    for (let j = i + 1; j < built.parts.length; j++) {
      if (!boundsOverlap(parts[i].bounds, parts[j].bounds)) continue;
      const aInB = built.parts[i].vertices.some((v) => pointInMesh(built.parts[j], v));
      const bInA = built.parts[j].vertices.some((v) => pointInMesh(built.parts[i], v));
      overlaps.push({
        a: parts[i].name, b: parts[j].name,
        interpenetrating: aInB || bInA,
        note: (aInB || bInA)
          ? 'shells interpenetrate — M3D keeps them as separate shells (no CSG fusion); slicers usually union them, other tools may not'
          : 'bounding boxes overlap but no vertex lies inside the other shell',
      });
    }
  }
  return {
    name: built.name,
    partCount: built.parts.length,
    vertices: parts.reduce((s, p) => s + p.vertices, 0),
    triangles: parts.reduce((s, p) => s + p.triangles, 0),
    volume: parts.reduce((s, p) => s + p.volume, 0),
    area: parts.reduce((s, p) => s + p.area, 0),
    bounds: { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] },
    watertight: parts.every((p) => p.validation.watertight),
    ok: parts.every((p) => p.validation.ok),
    parts,
    overlaps,
  };
}

/* ---------- exporters ---------- */

const fmt = (n) => {
  const s = Number(n.toFixed(6)).toString();
  return s === '-0' ? '0' : s;
};

function vertexNormals(mesh) {
  const normals = mesh.vertices.map(() => [0, 0, 0]);
  for (const face of mesh.faces) {
    const [a, b, c] = face.map((i) => mesh.vertices[i]);
    const n = cross(sub(b, a), sub(c, a));
    for (const i of face) {
      normals[i][0] += n[0]; normals[i][1] += n[1]; normals[i][2] += n[2];
    }
  }
  return normals.map(unit);
}

function toOBJ(built) {
  const lines = [`# M3D scene: ${built.name}`, '# units are whatever the scene used (mm by convention)'];
  let offset = 0;
  for (const mesh of built.parts) {
    const normals = vertexNormals(mesh);
    lines.push(`o ${mesh.name}`);
    for (const v of mesh.vertices) lines.push(`v ${fmt(v[0])} ${fmt(v[1])} ${fmt(v[2])}`);
    for (const n of normals) lines.push(`vn ${fmt(n[0])} ${fmt(n[1])} ${fmt(n[2])}`);
    for (const f of mesh.faces) {
      lines.push(`f ${f.map((i) => `${i + 1 + offset}//${i + 1 + offset}`).join(' ')}`);
    }
    offset += mesh.vertices.length;
  }
  return lines.join('\n') + '\n';
}

function toPLY(built) {
  const totalV = built.parts.reduce((s, m) => s + m.vertices.length, 0);
  const totalF = built.parts.reduce((s, m) => s + m.faces.length, 0);
  const lines = [
    'ply', 'format ascii 1.0', `comment M3D scene: ${built.name}`,
    `element vertex ${totalV}`,
    'property float x', 'property float y', 'property float z',
    'property uchar red', 'property uchar green', 'property uchar blue',
    `element face ${totalF}`,
    'property list uchar int vertex_indices', 'end_header',
  ];
  for (const mesh of built.parts) {
    const [r, g, b] = hexToRgb(mesh.color);
    for (const v of mesh.vertices) lines.push(`${fmt(v[0])} ${fmt(v[1])} ${fmt(v[2])} ${r} ${g} ${b}`);
  }
  let offset = 0;
  for (const mesh of built.parts) {
    for (const f of mesh.faces) lines.push(`3 ${f.map((i) => i + offset).join(' ')}`);
    offset += mesh.vertices.length;
  }
  return lines.join('\n') + '\n';
}

function hexToRgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function toSTLAscii(built) {
  const lines = [`solid ${built.name}`];
  for (const mesh of built.parts) {
    for (const face of mesh.faces) {
      const n = faceNormal(mesh, face);
      lines.push(`  facet normal ${fmt(n[0])} ${fmt(n[1])} ${fmt(n[2])}`);
      lines.push('    outer loop');
      for (const i of face) {
        const v = mesh.vertices[i];
        lines.push(`      vertex ${fmt(v[0])} ${fmt(v[1])} ${fmt(v[2])}`);
      }
      lines.push('    endloop', '  endfacet');
    }
  }
  lines.push(`endsolid ${built.name}`);
  return lines.join('\n') + '\n';
}

function toSTLBinary(built) {
  const totalF = built.parts.reduce((s, m) => s + m.faces.length, 0);
  const bytes = new Uint8Array(84 + totalF * 50);
  const view = new DataView(bytes.buffer);
  const header = `M3D scene: ${built.name}`.slice(0, 80);
  for (let i = 0; i < header.length; i++) bytes[i] = header.charCodeAt(i) & 0x7f;
  view.setUint32(80, totalF, true);
  let at = 84;
  for (const mesh of built.parts) {
    for (const face of mesh.faces) {
      const n = faceNormal(mesh, face);
      for (const value of [...n, ...face.flatMap((i) => mesh.vertices[i])]) {
        view.setFloat32(at, value, true);
        at += 4;
      }
      view.setUint16(at, 0, true);
      at += 2;
    }
  }
  return bytes;
}

function base64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function toGLTF(built) {
  // One primitive per part, positions + normals + indices in a single
  // embedded buffer. glTF is Y-up; M3D scenes are Z-up, so a root node
  // rotates -90 degrees about X to stand the model upright in viewers.
  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const meshes = [];
  let byteOffset = 0;
  const push = (typed, target) => {
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    chunks.push(padded);
    bufferViews.push({ buffer: 0, byteOffset, byteLength: bytes.length, target });
    byteOffset += padded.length;
    return bufferViews.length - 1;
  };
  built.parts.forEach((mesh, partIndex) => {
    const normals = vertexNormals(mesh);
    const positions = new Float32Array(mesh.vertices.flat());
    const normalData = new Float32Array(normals.flat());
    const indices = new Uint32Array(mesh.faces.flat());
    const min = [0, 1, 2].map((i) => Math.min(...mesh.vertices.map((v) => v[i])));
    const max = [0, 1, 2].map((i) => Math.max(...mesh.vertices.map((v) => v[i])));
    const posView = push(positions, 34962);
    const normView = push(normalData, 34962);
    const idxView = push(indices, 34963);
    accessors.push(
      { bufferView: posView, componentType: 5126, count: mesh.vertices.length, type: 'VEC3', min, max },
      { bufferView: normView, componentType: 5126, count: mesh.vertices.length, type: 'VEC3' },
      { bufferView: idxView, componentType: 5125, count: indices.length, type: 'SCALAR' },
    );
    const [r, g, b] = hexToRgb(mesh.color).map((v) => v / 255);
    materials.push({
      name: mesh.name,
      pbrMetallicRoughness: { baseColorFactor: [r, g, b, 1], metallicFactor: 0, roughnessFactor: 0.8 },
    });
    meshes.push({
      name: mesh.name,
      primitives: [{
        attributes: { POSITION: partIndex * 3, NORMAL: partIndex * 3 + 1 },
        indices: partIndex * 3 + 2,
        material: partIndex,
      }],
    });
  });
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const buffer = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { buffer.set(chunk, at); at += chunk.length; }
  const s = Math.SQRT1_2;
  return {
    asset: { version: '2.0', generator: 'M3D' },
    scene: 0,
    scenes: [{ name: built.name, nodes: [0] }],
    nodes: [{
      name: built.name,
      rotation: [-s, 0, 0, s],
      children: built.parts.map((_, i) => i + 1),
    }, ...built.parts.map((mesh, i) => ({ name: mesh.name, mesh: i }))],
    meshes, materials, accessors, bufferViews,
    buffers: [{ byteLength: total, uri: `data:application/octet-stream;base64,${base64(buffer)}` }],
  };
}

/* ---------- SVG preview (isometric, painter's algorithm) ---------- */

function shade(hex, factor) {
  const rgb = hexToRgb(hex).map((v) => Math.max(0, Math.min(255, Math.round(v * factor))));
  return `rgb(${rgb.join(',')})`;
}

function toSVG(built, options = {}) {
  const width = options.width || 720;
  const height = options.height || 540;
  const yaw = (options.yaw ?? -35) * DEG;
  const pitch = (options.pitch ?? 28) * DEG;
  const project = ([x, y, z]) => {
    const cx = x * Math.cos(yaw) - y * Math.sin(yaw);
    const cy = x * Math.sin(yaw) + y * Math.cos(yaw);
    return [cx, z * Math.cos(pitch) - cy * Math.sin(pitch), z * Math.sin(pitch) + cy * Math.cos(pitch)];
  };
  const light = unit([-0.5, -0.6, 0.9]);
  const tris = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const mesh of built.parts) {
    for (const face of mesh.faces) {
      const pts = face.map((i) => project(mesh.vertices[i]));
      for (const [px, py] of pts) {
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
      }
      const n = faceNormal(mesh, face);
      const rotated = rotatePoint(n, [0, 0, (options.yaw ?? -35)]);
      const brightness = 0.45 + 0.55 * Math.max(0, dot(rotated, light));
      tris.push({ pts, depth: (pts[0][2] + pts[1][2] + pts[2][2]) / 3, fill: shade(mesh.color, brightness) });
    }
  }
  const pad = 24;
  const scale = Math.min((width - pad * 2) / Math.max(1e-9, maxX - minX),
                         (height - pad * 2) / Math.max(1e-9, maxY - minY));
  const ox = width / 2 - ((minX + maxX) / 2) * scale;
  const oy = height / 2 + ((minY + maxY) / 2) * scale;
  tris.sort((a, b) => a.depth - b.depth);
  const polygons = tris.map((t) => {
    const points = t.pts.map(([px, py]) => `${fmt(px * scale + ox)},${fmt(oy - py * scale)}`).join(' ');
    return `<polygon points="${points}" fill="${t.fill}" stroke="rgba(0,0,0,0.12)" stroke-width="0.5"/>`;
  });
  const title = String(built.name).replace(/[<>&"]/g, '');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<title>${title}</title>`,
    `<rect width="${width}" height="${height}" fill="#101418"/>`,
    ...polygons,
    '</svg>',
    '',
  ].join('\n');
}

/* ---------- text DSL ----------
 *
 * One part per line. `#` starts a comment.
 *
 *   box      name size=30,20,10        at=0,0,5      color=teal
 *   cylinder name radius=6 height=24   segments=64   rot=90,0,0
 *   sphere   name radius=10
 *   torus    name radius=16 tube=4
 *   tube     name outer=14 inner=11 height=30
 *   cone     name radius=8 height=20
 *   pyramid  name size=24,24,18
 *   wedge    name size=30,20,12
 *   extrude  name depth=6 points=0,0;30,0;30,12;10,12;10,24;0,24
 *   lathe    name profile=0,0;14,0;16,4;16,26;13,30;0,30
 *
 * Common keys: at=x,y,z  rot=x,y,z (degrees)  scale=s or sx,sy,sz  color=name|#rrggbb
 */

const DSL_KEYS = {
  box: ['size'], cylinder: ['radius', 'height', 'segments'],
  cone: ['radius', 'height', 'segments'], sphere: ['radius', 'segments', 'rings'],
  torus: ['radius', 'tube', 'segments', 'tubeSegments'],
  tube: ['outer', 'inner', 'height', 'segments'],
  pyramid: ['size'], wedge: ['size'],
  extrude: ['depth', 'points'], lathe: ['profile', 'segments'],
};
const COMMON_KEYS = ['at', 'rot', 'scale', 'color'];

function parseList(value, what, lineNo) {
  return value.split(',').map((piece) => {
    const n = Number(piece);
    if (piece.trim() === '' || !Number.isFinite(n)) {
      fail(`line ${lineNo}: ${what} has a non-numeric value ${JSON.stringify(piece)}`);
    }
    return n;
  });
}

function parseDSL(text) {
  const parts = [];
  const lines = String(text).split(/\r?\n/);
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    const line = raw.replace(/(^|\s)#.*$/, '$1').trim();
    if (!line) return;
    const tokens = line.split(/\s+/);
    const type = tokens[0].toLowerCase();
    if (!PRIMITIVES[type]) {
      fail(`line ${lineNo}: unknown part type "${tokens[0]}" — use one of: ${Object.keys(PRIMITIVES).join(', ')}`);
    }
    if (!tokens[1] || tokens[1].includes('=')) fail(`line ${lineNo}: ${type} needs a name, e.g. "${type} base ..."`);
    const part = { type, name: tokens[1] };
    const allowed = new Set([...DSL_KEYS[type], ...COMMON_KEYS]);
    for (const token of tokens.slice(2)) {
      const eq = token.indexOf('=');
      if (eq < 1) fail(`line ${lineNo}: expected key=value, got "${token}"`);
      const key = token.slice(0, eq);
      const value = token.slice(eq + 1);
      if (!allowed.has(key)) {
        fail(`line ${lineNo}: ${type} has no "${key}" key (allowed: ${[...allowed].join(', ')})`);
      }
      if (key === 'color') part.color = value;
      else if (key === 'points' || key === 'profile') {
        part[key] = value.split(';').map((pair) => {
          const nums = parseList(pair, key, lineNo);
          if (nums.length !== 2) fail(`line ${lineNo}: ${key} entries must be x,y pairs separated by ";"`);
          return nums;
        });
      } else if (['size', 'at', 'rot'].includes(key)) {
        const nums = parseList(value, key, lineNo);
        if (nums.length !== 3) fail(`line ${lineNo}: ${key} must be x,y,z`);
        part[key] = nums;
      } else if (key === 'scale') {
        const nums = parseList(value, key, lineNo);
        if (nums.length !== 1 && nums.length !== 3) fail(`line ${lineNo}: scale must be s or sx,sy,sz`);
        part.scale = nums.length === 1 ? nums[0] : nums;
      } else {
        const n = Number(value);
        if (!Number.isFinite(n)) fail(`line ${lineNo}: ${key} must be a number, got "${value}"`);
        part[key] = n;
      }
    }
    parts.push(part);
  });
  if (parts.length === 0) fail('the scene script is empty — add at least one part line');
  return { name: 'm3d-scene', parts };
}

function parseSceneInput(text, name) {
  const trimmed = String(text).trim();
  if (!trimmed) fail('empty scene input');
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let scene;
    try { scene = JSON.parse(trimmed); } catch (err) { fail(`invalid JSON scene: ${err.message}`); }
    if (Array.isArray(scene)) scene = { parts: scene };
    if (name) scene.name = name;
    return scene;
  }
  const scene = parseDSL(trimmed);
  if (name) scene.name = name;
  return scene;
}

const EXAMPLES = {
  bracket: [
    '# L-bracket with a boss and a rib (units: mm)',
    'box      base  size=60,40,6   at=0,0,3    color=grey',
    'box      wall  size=60,6,44   at=0,17,25   color=grey',
    'cylinder boss  radius=9 height=14 at=0,-6,13 color=teal',
    'wedge    rib   size=6,30,34   at=0,2,23    color=orange',
  ].join('\n'),
  mug: [
    '# Mug from a lathe profile plus a torus handle',
    'lathe body   profile=0,0;30,0;34,6;36,60;33,64;0,64 segments=72 color=indigo',
    'torus handle radius=18 tube=4.5 at=38,0,34 rot=0,90,0 color=indigo',
  ].join('\n'),
  rocket: [
    '# Toy rocket: body, nose cone, fins, window',
    'cylinder body   radius=14 height=70 at=0,0,45  color=white',
    'cone     nose   radius=14 height=30 at=0,0,95  color=red',
    'sphere   window radius=6 at=0,-12.5,62 color=cyan',
    'box      fin-a  size=3,20,26 at=0,20,16  color=red',
    'box      fin-b  size=20,3,26 at=20,0,16  color=red',
    'box      fin-c  size=20,3,26 at=-20,0,16 color=red',
    'cylinder nozzle radius=8 height=12 at=0,0,6 color=grey',
  ].join('\n'),
};

const api = {
  buildScene, buildPart, inspectScene, validateMesh, meshStats, pointInMesh,
  parseDSL, parseSceneInput, toOBJ, toPLY, toSTLAscii, toSTLBinary, toGLTF, toSVG,
  EXAMPLES, PRIMITIVE_TYPES: Object.keys(PRIMITIVES),
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.M3D = api;
