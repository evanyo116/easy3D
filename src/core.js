import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import Module from 'manifold-3d/manifold.js';
import wasmB64 from 'manifold-3d/manifold.wasm';
import { MeshBVH } from 'three-mesh-bvh';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';

export { THREE };
export let manifold = null;
export async function initCSG() {
  try {
    const m = await Module({ wasmBinary: wasmB64 });
    m.setup(); manifold = m;
  } catch (e) { console.warn('manifold unavailable', e); }
}

/* Every stored geometry: non-indexed triangle soup with positions only, Z-up, centred. */
export function soup(geo) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  const src = g.attributes.position, out = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  for (let i = 0; i + 2 < src.count; i += 3) {
    a.fromBufferAttribute(src, i); b.fromBufferAttribute(src, i + 1); c.fromBufferAttribute(src, i + 2);
    if (![a, b, c].every(v => isFinite(v.x) && isFinite(v.y) && isFinite(v.z))) continue;
    if (ab.subVectors(b, a).cross(ac.subVectors(c, a)).lengthSq() < 1e-14) continue;
    out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
  const r = new THREE.BufferGeometry();
  r.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return r;
}
export function finish(g) { g.computeVertexNormals(); g.computeBoundingBox(); g.computeBoundingSphere(); return g; }
/* flat-ish shading with smooth curves */
export function shadeGeo(g) {
  const p = g.attributes.position, n = p.count, faceN = [], map = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const key = i => Math.round(p.getX(i) * 1e3) + ',' + Math.round(p.getY(i) * 1e3) + ',' + Math.round(p.getZ(i) * 1e3);
  const keys = new Array(n);
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    const f = new THREE.Vector3().subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b));
    const u = f.clone().normalize(); faceN.push([u, f]);
    for (let j = 0; j < 3; j++) { const k = keys[i + j] = key(i + j); let l = map.get(k); if (!l) map.set(k, l = []); l.push(i / 3); }
  }
  const nor = new Float32Array(n * 3), lim = Math.cos(35 * Math.PI / 180), s = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const own = faceN[(i / 3) | 0][0]; s.set(0, 0, 0);
    for (const f of map.get(keys[i])) if (faceN[f][0].dot(own) > lim) s.add(faceN[f][1]);
    s.normalize(); nor.set([s.x, s.y, s.z], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

function toManifold(g) {
  const pos = g.attributes.position, verts = [], tri = [], ids = new Map();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = Math.round(x * 1e4) + ',' + Math.round(y * 1e4) + ',' + Math.round(z * 1e4);
    let id = ids.get(k);
    if (id === undefined) { id = verts.length / 3; ids.set(k, id); verts.push(x, y, z); }
    tri.push(id);
  }
  const t = [];
  for (let i = 0; i < tri.length; i += 3) { const [a, b, c] = [tri[i], tri[i + 1], tri[i + 2]]; if (a !== b && b !== c && a !== c) t.push(a, b, c); }
  const mesh = new manifold.Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(t) });
  return new manifold.Manifold(mesh);
}
function fromManifold(m) {
  const mesh = m.getMesh(), out = new Float32Array(mesh.triVerts.length * 3), np = mesh.numProp;
  for (let i = 0; i < mesh.triVerts.length; i++) {
    const v = mesh.triVerts[i] * np;
    out.set([mesh.vertProperties[v], mesh.vertProperties[v + 1], mesh.vertProperties[v + 2]], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  return g;
}
/* solids/holes are world-space soups. mode: 'combine' | 'intersect'. Returns {geo, exact} */
export function boolean(solids, holes, mode) {
  if (manifold) {
    const made = [];
    try {
      const mk = g => { const m = toManifold(g); made.push(m); if (m.isEmpty()) throw new Error('not watertight'); return m; };
      const fold = (list, fn) => list.reduce((acc, m) => { if (!acc) return m; const r = fn(acc, m); made.push(r); return r; }, null);
      let res = fold(solids.map(mk), mode === 'intersect' ? (a, b) => a.intersect(b) : (a, b) => a.add(b));
      for (const h of holes) { res = res.subtract(mk(h)); made.push(res); }
      return { geo: fromManifold(res), exact: true };
    } catch (e) { console.warn('manifold failed, using fallback', e); }
    finally { for (const m of made) { try { m.delete(); } catch {} } }
  }
  const ev = new Evaluator(); ev.attributes = ['position', 'normal']; ev.useGroups = false;
  const br = g => { const c = g.clone(); c.computeVertexNormals(); const b = new Brush(c); b.updateMatrixWorld(); return b; };
  let res = br(solids[0]);
  for (const s of solids.slice(1)) res = ev.evaluate(res, br(s), mode === 'intersect' ? INTERSECTION : ADDITION);
  for (const h of holes) res = ev.evaluate(res, br(h), SUBTRACTION);
  return { geo: soup(res.geometry), exact: false };
}

/* ---------- shape builders (Z-up, millimetres) ---------- */
const up = g => g.rotateX(Math.PI / 2);
const extrude = (shape, depth, bevel = 0) => new THREE.ExtrudeGeometry(shape, {
  depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 4, curveSegments: 24 });
export function polyShape(pts) { return new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1]))); }
const ngon = (n, r, rot = Math.PI / 2) => Array.from({ length: n }, (_, i) => [r * Math.cos(rot + i * 2 * Math.PI / n), r * Math.sin(rot + i * 2 * Math.PI / n)]);
export function lathe(pts, seg) { // pts: [radius, height] closed outline
  const v = pts.map(p => new THREE.Vector2(Math.max(0, p[0]), p[1]));
  let area = 0; for (let i = 0; i < v.length; i++) { const a = v[i], b = v[(i + 1) % v.length]; area += a.x * b.y - b.x * a.y; }
  if (area < 0) v.reverse();
  v.push(v[0].clone());
  return up(new THREE.LatheGeometry(v, seg));
}
function sweepTurns(turns, R, r, h, seg = 32, side = 12) { // spring
  class Helix extends THREE.Curve { getPoint(t, o = new THREE.Vector3()) { const a = t * turns * Math.PI * 2; return o.set(R * Math.cos(a), R * Math.sin(a), (t - .5) * h); } }
  const c = new Helix(), tube = soup(new THREE.TubeGeometry(c, Math.ceil(turns * seg), r, side, false));
  const pos = Array.from(tube.attributes.position.array);
  const raw = new THREE.TubeGeometry(c, Math.ceil(turns * seg), r, side, false), p = raw.attributes.position, n = Math.ceil(turns * seg);
  for (const [ring, t, flip] of [[0, 0, false], [n, 1, true]]) {
    const o = c.getPoint(t);
    for (let j = 0; j < side; j++) {
      const a = new THREE.Vector3().fromBufferAttribute(p, ring * (side + 1) + j), b = new THREE.Vector3().fromBufferAttribute(p, ring * (side + 1) + j + 1);
      const [u, v] = flip ? [b, a] : [a, b];
      pos.push(o.x, o.y, o.z, u.x, u.y, u.z, v.x, v.y, v.z);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
}
function gear(teeth, r, bore, h) {
  const pts = [], ro = r, ri = r * (1 - Math.min(.3, 2.2 / teeth)), st = 2 * Math.PI / teeth;
  for (let i = 0; i < teeth; i++) for (const [f, rr] of [[0, ri], [.15, ri], [.32, ro], [.58, ro], [.75, ri]]) {
    const a = (i + f) * st; pts.push([rr * Math.cos(a), rr * Math.sin(a)]);
  }
  const s = polyShape(pts);
  if (bore > 0) { const hole = new THREE.Path(); hole.absarc(0, 0, Math.min(bore, ri * .8), 0, Math.PI * 2, true); s.holes.push(hole); }
  return extrude(s, h);
}
const N = (label, def, min, max, step = 1) => ({ label, def, min, max, step });
export const SHAPES = {
  box:      { name: 'Box', params: { r: N('Rounded edges', 0, 0, 9, .5) }, make: p => p.r > 0 ? roundBox(20, p.r) : new THREE.BoxGeometry(20, 20, 20) },
  cylinder: { name: 'Cylinder', params: { seg: N('Sides', 48, 3, 128), r: N('Rounded edges', 0, 0, 9, .5) }, make: p => p.r > 0 ? lathe(roundProfile(10, 20, p.r), p.seg) : up(new THREE.CylinderGeometry(10, 10, 20, p.seg)) },
  sphere:   { name: 'Sphere', params: { seg: N('Smoothness', 48, 6, 128) }, make: p => up(new THREE.SphereGeometry(10, p.seg, Math.ceil(p.seg / 2))) },
  cone:     { name: 'Cone', params: { top: N('Top radius', 0, 0, 20, .5), seg: N('Sides', 48, 3, 128) }, make: p => up(new THREE.CylinderGeometry(p.top, 10, 20, p.seg)) },
  pyramid:  { name: 'Pyramid', params: { seg: N('Sides', 4, 3, 12) }, make: p => up(new THREE.ConeGeometry(14.142, 20, p.seg, 1, false, Math.PI / p.seg)) },
  wedge:    { name: 'Wedge', params: {}, make: () => up(extrude(polyShape([[-10, -10], [10, -10], [-10, 10]]), 20)) },
  prism:    { name: 'Prism', params: { seg: N('Sides', 6, 3, 16) }, make: p => extrude(polyShape(ngon(p.seg, 11)), 20) },
  torus:    { name: 'Donut', params: { tube: N('Thickness', 3, .5, 9, .5), seg: N('Smoothness', 48, 6, 128) }, make: p => new THREE.TorusGeometry(10, p.tube, Math.max(8, p.seg / 2 | 0), p.seg) },
  tube:     { name: 'Tube', params: { wall: N('Wall', 3, .4, 9.6, .2), seg: N('Sides', 48, 3, 128) }, make: p => lathe([[10 - p.wall, -10], [10, -10], [10, 10], [10 - p.wall, 10]], p.seg) },
  capsule:  { name: 'Capsule', params: { seg: N('Smoothness', 32, 6, 64) }, make: p => up(new THREE.CapsuleGeometry(7, 14, p.seg / 2 | 0, p.seg)) },
  dome:     { name: 'Dome', params: { seg: N('Smoothness', 48, 8, 96) }, make: p => lathe([[0, 0], ...Array.from({ length: 17 }, (_, i) => { const a = i / 16 * Math.PI / 2; return [i == 16 ? 0 : 10 * Math.cos(a), 10 * Math.sin(a)]; })], p.seg) },
  star:     { name: 'Star', params: { points: N('Points', 5, 3, 20), inner: N('Inner radius', 5, 1, 11, .5) }, make: p => extrude(polyShape(Array.from({ length: p.points * 2 }, (_, i) => { const r = i % 2 ? p.inner : 12, a = Math.PI / 2 + i * Math.PI / p.points; return [r * Math.cos(a), r * Math.sin(a)]; })), 6) },
  heart:    { name: 'Heart', params: {}, make: () => extrude(polyShape(Array.from({ length: 72 }, (_, i) => { const t = i / 72 * Math.PI * 2; return [.7 * 16 * Math.sin(t) ** 3, .7 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]; })), 6) },
  gear:     { name: 'Gear', params: { teeth: N('Teeth', 16, 6, 60), bore: N('Hole radius', 3, 0, 10, .5) }, make: p => gear(p.teeth, 14, p.bore, 5) },
  spring:   { name: 'Spring', params: { turns: N('Turns', 5, 1, 15, .5), wire: N('Wire radius', 1.2, .4, 3, .2) }, make: p => sweepTurns(p.turns, 8, p.wire, 22) },
  gem:      { name: 'Gem ball', params: { detail: N('Detail', 0, 0, 4) }, make: p => new THREE.IcosahedronGeometry(11, p.detail) },
  knot:     { name: 'Knot', params: { p: N('Loops', 2, 1, 7), q: N('Twists', 3, 1, 9) }, make: p => new THREE.TorusKnotGeometry(8, 2, 160, 16, p.p, p.q) },
  plate:    { name: 'Plate', params: { c: N('Corner radius', 6, 0, 19, 1) }, make: p => extrude(roundRect(60, 40, p.c), 3) },
};
function roundRect(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  if (r <= 0) return polyShape([[x, y], [-x, y], [-x, -y], [x, -y]]);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5); s.absarc(-x - r, y + r, r, -Math.PI / 2, 0);
  s.absarc(-x - r, -y - r, r, 0, Math.PI / 2); s.absarc(x + r, -y - r, r, Math.PI / 2, Math.PI);
  return s;
}
function roundProfile(R, h, r) {
  const pts = [[0, -h / 2]];
  for (const [cx, cy, a0] of [[R - r, -h / 2 + r, -Math.PI / 2], [R - r, h / 2 - r, 0]]) for (let i = 0; i <= 8; i++) { const a = a0 + i / 8 * Math.PI / 2; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  pts.push([0, h / 2]); return pts;
}
function roundBox(size, r) { // project a subdivided cube onto a rounded cube
  const n = 16, g = new THREE.BoxGeometry(size, size, size, n, n, n), p = g.attributes.position, h = size / 2, v = new THREE.Vector3(), c = new THREE.Vector3();
  const remap = x => { const i = Math.round((x + h) / size * n); if (i <= 7) return -h + r * i / 7; if (i >= 9) return h - r * (16 - i) / 7; return 0; };
  for (let i = 0; i < p.count; i++) {
    v.set(remap(p.getX(i)), remap(p.getY(i)), remap(p.getZ(i)));
    c.copy(v).clampScalar(-h + r, h - r); v.sub(c);
    if (v.lengthSq() > 0) v.setLength(r);
    v.add(c); p.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}
export function buildShape(kind, params) {
  const def = SHAPES[kind], p = {};
  for (const k in def.params) p[k] = params?.[k] ?? def.params[k].def;
  return soup(def.make(p));
}

/* ---------- trace a black/transparent canvas into extrudable shapes ---------- */
export function traceMask(mask, w, h) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x];
  const edges = new Map(), add = (x0, y0, x1, y1) => { const k = x0 + ',' + y0; (edges.get(k) || edges.set(k, []).get(k)).push([x1, y1]); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (at(x, y)) {
    if (!at(x, y - 1)) add(x, y, x + 1, y);
    if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!at(x - 1, y)) add(x, y + 1, x, y);
  }
  const loops = [];
  for (const [k, list] of edges) while (list.length) {
    let [x, y] = k.split(',').map(Number); const sx = x, sy = y, loop = [];
    let dx = 0, dy = 0;
    do {
      const l = edges.get(x + ',' + y); if (!l || !l.length) break;
      let i = 0; if (l.length > 1) { i = l.findIndex(([nx, ny]) => (nx - x) === -dy && (ny - y) === dx); if (i < 0) i = 0; }
      const [nx, ny] = l.splice(i, 1)[0];
      loop.push([(x + nx) / 2, (y + ny) / 2]);
      dx = nx - x; dy = ny - y; x = nx; y = ny;
    } while (x !== sx || y !== sy);
    if (loop.length > 6) loops.push(loop);
  }
  const rdp = (pts, eps) => {
    if (pts.length < 3) return pts;
    const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1]; let m = 0, mi = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const L = Math.hypot(bx - ax, by - ay) || 1e-9, d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
      if (d > m) { m = d; mi = i; }
    }
    return m <= eps ? [pts[0], pts[pts.length - 1]] : rdp(pts.slice(0, mi + 1), eps).slice(0, -1).concat(rdp(pts.slice(mi), eps));
  };
  const polys = loops.map(l => { const mid = l.length >> 1; return rdp(l.slice(0, mid + 1), 1.1).slice(0, -1).concat(rdp(l.slice(mid).concat([l[0]]), 1.1).slice(0, -1)); })
    .filter(l => l.length > 2).map(l => l.map(([x, y]) => new THREE.Vector2(x, h - y)));
  const area = p => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i].x * q.y - q.x * p[i].y; } return a / 2; };
  const inside = (pt, p) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i].y > pt.y) !== (p[j].y > pt.y) && pt.x < (p[j].x - p[i].x) * (pt.y - p[i].y) / (p[j].y - p[i].y) + p[i].x) c = !c; return c; };
  const info = polys.map(p => ({ p, a: Math.abs(area(p)) })).filter(o => o.a > 8).sort((a, b) => b.a - a.a);
  info.forEach((o, i) => { o.depth = 0; for (let j = i - 1; j >= 0; j--) if (inside(o.p[0], info[j].p)) { o.parent = info[j]; o.depth = info[j].depth + 1; break; } });
  const shapes = [];
  for (const o of info) if (o.depth % 2 === 0) { o.shape = new THREE.Shape(o.p); shapes.push(o.shape); }
  for (const o of info) if (o.depth % 2 === 1) o.parent.shape.holes.push(new THREE.Path(o.p));
  return shapes;
}
export function textGeo(text, font, size, depth) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), px = 200, f = `bold ${px}px ${font}`;
  x.font = f; c.width = Math.min(4000, Math.ceil(x.measureText(text).width) + 40); c.height = Math.ceil(px * 1.5);
  x.font = f; x.textBaseline = 'middle'; x.fillText(text, 20, c.height / 2);
  const d = x.getImageData(0, 0, c.width, c.height).data, mask = new Uint8Array(c.width * c.height);
  for (let i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3] > 127 ? 1 : 0;
  const shapes = traceMask(mask, c.width, c.height);
  if (!shapes.length) return null;
  const s = size / (px * .72);
  return soup(new THREE.ExtrudeGeometry(shapes, { depth: depth / s, bevelEnabled: false }).scale(s, s, s));
}
/* image -> relief / lithophane, watertight */
export function reliefGeo(img, width, base, height, invert) {
  const res = 180, w = Math.max(2, Math.round(img.width >= img.height ? res : res * img.width / img.height)), h = Math.max(2, Math.round(w * img.height / img.width));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, cell = width / (w - 1), out = [];
  const z = (i, j) => { const k = (j * w + i) * 4; let l = (.299 * d[k] + .587 * d[k + 1] + .114 * d[k + 2]) / 255; if (invert) l = 1 - l; return base + l * height; };
  const T = (i, j) => [i * cell, (h - 1 - j) * cell, z(i, j)], B = (i, j) => [i * cell, (h - 1 - j) * cell, 0];
  const tri = (a, b, c) => out.push(...a, ...b, ...c), quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { quad(T(i, j), T(i, j + 1), T(i + 1, j + 1), T(i + 1, j)); quad(B(i, j), B(i + 1, j), B(i + 1, j + 1), B(i, j + 1)); }
  for (let i = 0; i < w - 1; i++) { quad(T(i, 0), T(i + 1, 0), B(i + 1, 0), B(i, 0)); quad(T(i + 1, h - 1), T(i, h - 1), B(i, h - 1), B(i + 1, h - 1)); }
  for (let j = 0; j < h - 1; j++) { quad(T(0, j + 1), T(0, j), B(0, j), B(0, j + 1)); quad(T(w - 1, j), T(w - 1, j + 1), B(w - 1, j + 1), B(w - 1, j)); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); return g;
}

/* ---------- hollowing ---------- */
export function isConvex(g) {
  const p = g.attributes.position.array; if (p.length / 9 > 6000) return null;
  const seen = new Map(), verts = new Map();
  for (let i = 0; i < p.length; i += 3) verts.set(Math.round(p[i] * 1e3) + ',' + Math.round(p[i + 1] * 1e3) + ',' + Math.round(p[i + 2] * 1e3), [p[i], p[i + 1], p[i + 2]]);
  const V = [...verts.values()];
  for (let i = 0; i < p.length; i += 9) {
    const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz); if (l < 1e-9) continue; nx /= l; ny /= l; nz /= l;
    const d = nx * p[i] + ny * p[i + 1] + nz * p[i + 2], k = [nx, ny, nz].map(v => Math.round(v * 500)).join() + ',' + Math.round(d * 50);
    if (seen.has(k)) continue;
    for (const v of V) if (nx * v[0] + ny * v[1] + nz * v[2] - d > .02) return null;
    seen.set(k, [nx, ny, nz, d]);
  }
  return [...seen.values()];
}
function insideTester(g) {
  const bvh = new MeshBVH(g.clone()), ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(.5773, .5112, .6367).normalize()), target = {}, v = new THREE.Vector3();
  return (p, wall) => {
    v.set(p[0], p[1], p[2]); const d = bvh.closestPointToPoint(v, target).distance;
    if (d <= wall) return d - wall;
    ray.origin.copy(v); const h = bvh.raycastFirst(ray, THREE.DoubleSide);
    return h && h.face.normal.dot(ray.direction) > 0 ? d - wall : -d - wall;
  };
}
/* returns the solid with an inner cavity, leaving `wall` millimetres. open: 'none' | 'top' | 'bottom' */
export function hollow(solid, wall, open) {
  if (!manifold) throw new Error('Hollowing is not available in this browser.');
  const made = [], keep = m => (made.push(m), m);
  try {
    const outer = keep(toManifold(solid)); if (outer.isEmpty()) throw new Error('This shape has gaps in its surface, so it cannot be hollowed.');
    solid.computeBoundingBox(); const b = solid.boundingBox, size = b.getSize(new THREE.Vector3());
    if (wall * 2 >= Math.min(size.x, size.y, size.z)) throw new Error('The wall is too thick for this shape. Try a smaller number.');
    let cav; const planes = isConvex(solid);
    if (planes) {
      cav = keep(manifold.Manifold.cube([size.x, size.y, size.z]).translate([b.min.x, b.min.y, b.min.z]));
      for (const [x, y, z, d] of planes) cav = keep(cav.trimByPlane([-x, -y, -z], -(d - wall)));
    } else {
      const sdf = insideTester(solid), diag = size.length(), edge = Math.max(diag / 130, Math.min(wall / 1.5, diag / 60));
      cav = keep(manifold.Manifold.levelSet(p => sdf(p, wall), { min: b.min.toArray(), max: b.max.toArray() }, edge, 0));
    }
    if (cav.isEmpty()) throw new Error('The wall is too thick for this shape. Try a smaller number.');
    if (open !== 'none') {
      const c = cav.boundingBox(), lift = Math.max(wall * .5, (c.max[2] - c.min[2]) * .12), len = size.z + wall * 2;
      const z = open === 'top' ? c.max[2] - lift : c.min[2] + lift, section = cav.slice(z); made.push(section);
      const mouth = keep(section.extrude(len).translate([0, 0, open === 'top' ? z : z - len]));
      cav = keep(cav.add(mouth));
    }
    const res = keep(outer.subtract(cav));
    return fromManifold(res);
  } finally { for (const m of made) { try { m.delete(); } catch {} } }
}
/* convex pieces (vertex lists) that approximate a shape, for physics */
export function hullPieces(g) {
  const verts = a => Float32Array.from(a);
  if (isConvex(g) || !manifold) return [verts(g.attributes.position.array)];
  const made = [];
  try {
    const m = toManifold(g); made.push(m); if (m.isEmpty()) return [verts(g.attributes.position.array)];
    g.computeBoundingBox(); const b = g.boundingBox, sz = b.getSize(new THREE.Vector3()), cell = Math.max(sz.x, sz.y, sz.z) / 6, n = [sz.x, sz.y, sz.z].map(v => Math.max(1, Math.min(6, Math.ceil(v / cell)))), out = [];
    const step = [sz.x / n[0], sz.y / n[1], sz.z / n[2]];
    for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
      const box = manifold.Manifold.cube(step).translate([b.min.x + i * step[0], b.min.y + j * step[1], b.min.z + k * step[2]]); made.push(box);
      const part = m.intersect(box); made.push(part); if (part.isEmpty()) continue;
      for (const piece of part.decompose()) { made.push(piece); const mesh = piece.getMesh(); out.push(Float32Array.from(mesh.vertProperties)); }
    }
    return out;
  } finally { for (const m of made) { try { m.delete(); } catch {} } }
}
export function overlapVolume(a, b) {
  if (!manifold) return 0; const made = [];
  try { const x = toManifold(a), y = toManifold(b); made.push(x, y); const z = x.intersect(y); made.push(z); return z.volume(); }
  catch { return 0; } finally { for (const m of made) { try { m.delete(); } catch {} } }
}
