import { THREE, SHAPES, buildShape, soup, shadeGeo, boolean, initCSG, lathe, polyShape, textGeo, reliefGeo, hollow, hullPieces, overlapVolume } from './core.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { FORMATS, exportAs, importFile, IMPORT_EXT, flip } from './io.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';

const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k.startsWith('on') ? e[k] = v : k === 'class' ? e.className = v : k in e ? e[k] = v : e.setAttribute(k, v); e.append(...kids.filter(x => x != null && x !== false)); return e; };
const uid = () => Math.random().toString(36).slice(2, 10);
const round = n => Math.round(n * 100) / 100 + 0;
const PALETTE = ['#4f8ff7', '#ef5b5b', '#f79a3e', '#f7ce46', '#4cc38a', '#35c2c9', '#9b72e8', '#ec6fb0', '#f4f4f4', '#8a94a6', '#3b414d', '#9a6b4b'];

/* ================= scene ================= */
const view = $('#view');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); view.prepend(renderer.domElement);
const canvas = renderer.domElement;
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const scene = new THREE.Scene();
const persp = new THREE.PerspectiveCamera(40, 1, 1, 100000), ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -100000, 100000);
persp.up.set(0, 0, 1); ortho.up.set(0, 0, 1);
let camera = persp; persp.position.set(120, -170, 140);
const orbit = new OrbitControls(camera, canvas); orbit.target.set(0, 0, 5);
scene.add(new THREE.HemisphereLight(0xffffff, 0x666677, 1.7));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(80, -120, 200); scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, .5); fill.position.set(-100, 80, 40); scene.add(fill);
const content = new THREE.Group(); scene.add(content);
const helpers = new THREE.Group(); scene.add(helpers);

let settings = { hover: true, grid: 200, snap: 1, dark: matchMedia('(prefers-color-scheme: dark)').matches, wire: false, edges: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem('e3d-settings') || '{}')); } catch {}
const saveSettings = () => { try { localStorage.setItem('e3d-settings', JSON.stringify(settings)); } catch {} };

function buildGrid() {
  for (const c of [...helpers.children]) { helpers.remove(c); c.geometry?.dispose(); }
  const s = settings.grid, d = settings.dark;
  const minor = new THREE.GridHelper(s, s / 5, d ? 0x303746 : 0xd3d9e4, d ? 0x303746 : 0xd3d9e4);
  const major = new THREE.GridHelper(s, s / 20, d ? 0x4a5468 : 0xaab3c4, d ? 0x4a5468 : 0xaab3c4);
  for (const g of [minor, major]) { g.rotateX(Math.PI / 2); helpers.add(g); }
  minor.position.z = -.03; major.position.z = -.02;
  const axis = (to, col) => helpers.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), to]), new THREE.LineBasicMaterial({ color: col })));
  axis(new THREE.Vector3(s / 2, 0, 0), 0xe0525a); axis(new THREE.Vector3(0, s / 2, 0), 0x3fae6a); axis(new THREE.Vector3(0, 0, 40), 0x4f7ff0);
}
function applyTheme() { document.documentElement.dataset.theme = settings.dark ? 'dark' : 'light'; scene.background = new THREE.Color(settings.dark ? 0x1a1e27 : 0xeef1f6); buildGrid(); }

/* ================= document ================= */
const geos = new Map(); // id -> {geo(shaded), pos}
function addGeo(g, id = uid()) { geos.set(id, shadeGeo(g)); return id; }
let selection = [], projectName = 'My model', multiPick = false;
const objects = () => content.children;

function material(u) {
  const m = new THREE.MeshStandardMaterial({ color: u.color, metalness: u.metal, roughness: u.rough, side: THREE.DoubleSide });
  styleMat(m, u); return m;
}
function styleMat(m, u) {
  m.color.set(u.hole ? '#aab0bd' : u.color); m.metalness = u.metal; m.roughness = u.rough;
  const op = u.hole ? .42 : u.opacity; m.transparent = op < 1; m.opacity = op; m.depthWrite = op >= 1; m.wireframe = settings.wire; m.needsUpdate = true;
}
function makeObj(rec) {
  const u = { id: uid(), name: 'Object', geo: null, color: PALETTE[0], opacity: 1, metal: .05, rough: .6, hole: false, hidden: false, locked: false, group: null, kind: null, params: null, parts: null, origin: null, base: null, cuts: null, cutScale: null, hollow: null, folder: null, anim: null, ...rec.u };
  const m = new THREE.Mesh(geos.get(u.geo), material(u)); m.userData = u;
  if (rec.p) m.position.fromArray(rec.p); if (rec.q) m.quaternion.fromArray(rec.q); if (rec.s) m.scale.fromArray(rec.s);
  m.visible = !u.hidden; decorate(m); return m;
}
function decorate(m) {
  for (const c of [...m.children]) { m.remove(c); c.geometry.dispose(); }
  if (!settings.edges || m.geometry.attributes.position.count > 60000) return;
  const l = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 35), new THREE.LineBasicMaterial());
  l.raycast = () => {}; m.add(l); paintEdges(m);
}
function paintEdges(m) { const l = m.children[0]; if (!l) return; const on = selection.includes(m); l.material.color.set(on ? (settings.dark ? '#ffffff' : '#0b2a6f') : '#000000'); l.material.transparent = true; l.material.opacity = on ? 1 : .18; }
const record = m => { const r = anim.on && anim.rest.get(m.userData.id); const u = structuredClone(m.userData); if (r) { u.color = r.color; u.opacity = r.opacity; } return { u, p: (r ? r.p : m.position).toArray(), q: (r ? r.q : m.quaternion).toArray(), s: (r ? r.s : m.scale).toArray() }; };
let folders = [], duration = 4;
const anim = { on: false, t: 0, playing: false, loop: true, rest: new Map(), shown: new Map(), rec: null };
const modded = u => !!(u.cuts?.length || u.hollow);

/* ---- history ---- */
let past = [], future = [], current = '';
const snapshot = () => JSON.stringify({ o: objects().map(record), f: folders, d: duration });
function commit() {
  for (const o of objects()) if (modded(o.userData) && o.userData.cutScale !== scaleKey(o)) recut(o);
  if (anim.on) recordKeys();
  const s = snapshot(); if (s === current) return;
  past.push(current); if (past.length > 100) past.shift(); current = s; future = []; changed();
}
function restore(s) {
  const holeId = holeObj?.userData.id;
  const ids = selection.map(o => o.userData.id);
  tc.detach(); for (const c of [...content.children]) { content.remove(c); c.material.dispose(); }
  const data = JSON.parse(s); folders = data.f; duration = data.d;
  for (const r of data.o) content.add(makeObj(r));
  if (anim.on) { captureRest(); applyAnim(); renderTimeline(); }
  select(objects().filter(o => ids.includes(o.userData.id)));
  if (mode === 'hole') { holeObj = objects().find(o => o.userData.id === holeId) || null; if (holeIndex >= (holeObj?.userData.cuts?.length || 0)) holeIndex = -1; renderProps(); }
}
function undo() { if (!past.length) return; future.push(current); current = past.pop(); restore(current); changed(); }
function redo() { if (!future.length) return; past.push(current); current = future.pop(); restore(current); changed(); }
let saveTimer;
function changed() { renderList(); renderProps(); $('#undo').disabled = !past.length; $('#redo').disabled = !future.length; $('#empty').hidden = objects().length > 0; clearTimeout(saveTimer); $('#status').textContent = 'Saving…'; saveTimer = setTimeout(autosave, 500); }

/* ---- project serialisation ---- */
const b64 = f32 => { const u = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new Float32Array(u.buffer); };
function usedGeos(recs, set = new Set()) { for (const r of recs) { set.add(r.u.geo); if (r.u.base) set.add(r.u.base); if (r.u.parts) usedGeos(r.u.parts, set); } return set; }
function serialise() {
  const recs = objects().map(record), g = {};
  for (const id of usedGeos(recs)) g[id] = b64(geos.get(id).attributes.position.array);
  return { app: 'easy3d', version: 2, name: projectName, objects: recs, geometries: g, folders: structuredClone(folders), duration };
}
function loadProject(data, merge) {
  if (data?.app !== 'easy3d') throw new Error('That is not an Easy3D project file.');
  for (const [id, s] of Object.entries(data.geometries)) if (!geos.has(id)) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(unb64(s), 3)); addGeo(g, id); }
  if (!merge) { select([]); for (const c of [...content.children]) content.remove(c); setName(data.name || 'My model'); folders = structuredClone(data.folders || []); duration = data.duration || 4; }
  const map = {}; if (merge) for (const f of data.folders || []) { map[f.id] = uid(); folders.push({ ...f, id: map[f.id] }); }
  const added = data.objects.map(r => { r = structuredClone(r); if (merge) { r.u.id = uid(); r.u.folder = map[r.u.folder] || null; } const o = makeObj(r); content.add(o); return o; });
  if (merge) select(added);
}
function setName(n) { projectName = n; $('#name').value = n; }

/* ---- browser storage ---- */
let dbp;
const db = () => dbp ||= new Promise((ok, no) => { const r = indexedDB.open('easy3d', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = async (mode, fn) => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction('p', mode), r = fn(t.objectStore('p')); t.oncomplete = () => ok(r.result); t.onerror = () => no(t.error); }); };
let pid = null;
function thumbnail() {
  const vis = [helpers.visible, tc.getHelper().visible, measure.group.visible, holeLine.visible];
  helpers.visible = false; tc.getHelper().visible = measure.group.visible = holeLine.visible = false;
  const bg = scene.background; scene.background = new THREE.Color(0xe9edf4);
  const cam = new THREE.PerspectiveCamera(35, 1.5, 1, 100000); cam.up.set(0, 0, 1);
  const list = objects().filter(o => !o.userData.hidden);
  if (list.length) { const sp = boxOf(list).getBoundingSphere(new THREE.Sphere()); cam.position.copy(sp.center).addScaledVector(new THREE.Vector3(.7, -1, .8).normalize(), Math.max(sp.radius, 5) * 3.6); cam.lookAt(sp.center); }
  const size = renderer.getSize(new THREE.Vector2()), ratio = renderer.getPixelRatio();
  renderer.setPixelRatio(1); renderer.setSize(300, 200, false); renderer.render(scene, cam);
  const url = list.length ? renderer.domElement.toDataURL('image/jpeg', .8) : '';
  renderer.setPixelRatio(ratio); renderer.setSize(size.x, size.y, false); scene.background = bg;
  [helpers.visible, tc.getHelper().visible, measure.group.visible, holeLine.visible] = vis; renderer.render(scene, camera);
  return url;
}
let thumbCache = '';
async function autosave() {
  clearTimeout(saveTimer);
  if (!pid) return;
  try {
    if (!sim && !anim.on && !holeDrag && !document.hidden) thumbCache = thumbnail();
    await store('readwrite', s => s.put({ ...serialise(), id: pid, updated: Date.now(), thumb: thumbCache }, 'proj:' + pid)); $('#status').textContent = 'Autosaved';
  } catch (e) { console.warn(e); $('#status').textContent = 'Autosave unavailable: use Save'; }
}

/* ================= selection & transform ================= */
const tc = new TransformControls(camera, canvas); scene.add(tc.getHelper()); tc.setSize(.85);
const pivot = new THREE.Object3D(); scene.add(pivot);
let mode = 'translate', starts = null;
function select(list) {
  selection = list.filter(o => o.parent === content);
  if (mode === 'hole' && selection[0] !== holeObj) { holeObj = selection.length === 1 ? selection[0] : null; holeIndex = -1; }
  objects().forEach(paintEdges); attach(); renderList(); renderProps(); if (anim.on && !anim.playing) renderTimeline();
}
function expand(o) { return o.userData.group ? objects().filter(x => x.userData.group === o.userData.group) : [o]; }
function attach() {
  tc.detach();
  const free = selection.filter(o => !o.userData.locked && !o.userData.hidden);
  if (!free.length || mode === 'drag' || mode === 'hole' || mode === 'scale' || measure.on || sim || anim.playing) return;
  if (free.length === 1) { tc.attach(free[0]); }
  else { boxOf(free).getCenter(pivot.position); pivot.rotation.set(0, 0, 0); pivot.scale.set(1, 1, 1); tc.attach(pivot); }
  tc.setMode(mode);
}
function setMode(m) {
  if (m === 'hole' && measure.on) toggleMeasure();
  const was = mode; mode = m; if (m !== 'hole') { pasting = false; holeLine.visible = false; holeHover = false; holeIndex = -1; }
  if (was === 'hole' || m === 'hole') queueMicrotask(() => renderProps()); document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m)); attach(); applySnap();
  hint({ drag: 'Drag a shape to slide it across the floor.', translate: 'Pull an arrow to move. You can also drag the shape itself.', rotate: 'Drag a ring to rotate.', scale: 'Drag a dot: only that side moves. Shift keeps proportions, Alt resizes both sides.', hole: 'Click a surface to make a hole. Drag the dots to move or resize it.' }[m]);
}
function applySnap() { const s = settings.snap; tc.setTranslationSnap(s || null); tc.setRotationSnap(s ? Math.PI / 36 : null); tc.setScaleSnap(s ? .05 : null); }
tc.addEventListener('dragging-changed', e => {
  orbit.enabled = !e.value;
  if (e.value) { if (tc.object === pivot) { pivot.updateMatrix(); starts = { inv: pivot.matrix.clone().invert(), list: selection.filter(o => !o.userData.locked).map(o => (o.updateMatrix(), [o, o.matrix.clone()])) }; } }
  else { starts = null; attach(); commit(); }
});
tc.addEventListener('objectChange', () => {
  if (tc.object === pivot && starts) { pivot.updateMatrix(); const d = pivot.matrix.clone().multiply(starts.inv); for (const [o, m] of starts.list) d.clone().multiply(m).decompose(o.position, o.quaternion, o.scale); }
  renderProps(true);
});
function boxOf(list) { const b = new THREE.Box3(); for (const o of list) { o.updateMatrixWorld(true); b.union(new THREE.Box3().setFromObject(o, true)); } return b; }

/* world-space soup of an object */
function worldGeo(o) {
  o.updateMatrixWorld(true);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', o.geometry.attributes.position.clone()); g.applyMatrix4(o.matrixWorld);
  if (o.matrixWorld.determinant() < 0) flip(g);
  return g;
}
/* store a world-space soup as a new centred object */
function objFromWorld(g, u) {
  g.computeBoundingBox(); const c = g.boundingBox.getCenter(new THREE.Vector3()); g.translate(-c.x, -c.y, -c.z);
  const o = makeObj({ u: { ...u, geo: addGeo(g) }, p: c.toArray() }); content.add(o); return o;
}
function uniqueName(base) { const names = new Set(objects().map(o => o.userData.name)); let n = base, i = 2; while (names.has(n)) n = base + ' ' + i++; return n; }
function place(g, u, at) {
  g.computeBoundingBox(); const b = g.boundingBox, c = b.getCenter(new THREE.Vector3()), size = b.getSize(new THREE.Vector3());
  g.translate(-c.x, -c.y, -c.z);
  let x = 0, y = 0;
  if (at) { x = at.x; y = at.y; }
  else { // first free spot
    const boxes = objects().filter(o => !o.userData.hidden).map(o => boxOf([o]));
    search: for (let ring = 0; ring < 8; ring++) for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
      const tx = i * (size.x + 5), ty = j * (size.y + 5), t = new THREE.Box3(new THREE.Vector3(tx - size.x / 2, ty - size.y / 2, -1e5), new THREE.Vector3(tx + size.x / 2, ty + size.y / 2, 1e5));
      if (!boxes.some(b => b.intersectsBox(t))) { x = tx; y = ty; break search; }
    }
  }
  const o = makeObj({ u: { ...u, name: uniqueName(u.name), geo: addGeo(g) }, p: [snapV(x), snapV(y), size.z / 2] });
  content.add(o); return o;
}
const snapV = v => settings.snap ? Math.round(v / settings.snap) * settings.snap : v;
function addShape(kind, at) {
  const o = place(buildShape(kind), { kind, name: SHAPES[kind].name, color: PALETTE[Object.keys(SHAPES).indexOf(kind) % 8], params: Object.fromEntries(Object.entries(SHAPES[kind].params).map(([k, p]) => [k, p.def])) }, at);
  select([o]); commit(); closeDrawers();
}

/* ================= actions ================= */
const need = (n = 1) => { if (selection.length >= n) return true; toast(n > 1 ? `Select ${n} or more shapes first (use Multi-select).` : 'Select a shape first.'); return false; };
function remove() { if (!need()) return; const gone = selection; select([]); gone.forEach(o => content.remove(o)); commit(); }
let clipboard = [];
function cloneRecs(recs, off) {
  const groups = {};
  const made = recs.map(r => { r = structuredClone(r); r.u.id = uid(); r.u.name = uniqueName(r.u.name.replace(/ \d+$/, '')); r.u.locked = false; if (r.u.group) r.u.group = groups[r.u.group] ||= uid(); r.p = r.p.map((v, i) => v + off[i]); r.u.anim?.forEach(k => k.p = k.p.map((v, i) => v + off[i])); const o = makeObj(r); content.add(o); return o; });
  return made;
}
function duplicate() { if (!need()) return; const b = boxOf(selection); select(cloneRecs(selection.map(record), [b.max.x - b.min.x + 5, 0, 0])); commit(); }
function copy() { if (need()) { clipboard = selection.map(record); toast('Copied'); } }
function paste() { if (!clipboard.length) return; select(cloneRecs(clipboard, [5, 5, 0])); clipboard = selection.map(record); commit(); }
function group() { if (!need(2)) return; const g = uid(); selection.forEach(o => o.userData.group = g); renderList(); renderProps(); commit(); toast('Grouped. They now move together.'); }
function ungroup() { if (!need()) return; selection.forEach(o => o.userData.group = null); commit(); renderProps(); }
function combine(kind) {
  if (!need()) return;
  const solids = selection.filter(o => !o.userData.hole), holes = selection.filter(o => o.userData.hole);
  if (!solids.length) return toast('Include at least one solid shape along with the holes.');
  if (solids.length + holes.length < 2) return toast('Select 2 or more shapes to combine.');
  if (kind === 'intersect' && solids.length < 2) return toast('Overlap needs 2 or more solid shapes.');
  busy(() => {
    const r = boolean(solids.map(worldGeo), holes.map(worldGeo), kind);
    if (!r.geo.attributes.position.count) return toast('Nothing would be left. Check that the shapes overlap.');
    const parts = selection.map(record), first = solids[0].userData;
    const gone = selection; select([]); gone.forEach(o => content.remove(o));
    const o = objFromWorld(r.geo, { name: uniqueName(kind === 'intersect' ? 'Overlap' : 'Combined'), color: first.color, opacity: first.opacity, metal: first.metal, rough: first.rough, parts });
    o.userData.origin = record(o).p; select([o]); commit();
    if (!r.exact) toast('Combined, but one mesh has gaps, so check the result before printing.');
  });
}
function splitApart() {
  const list = selection.filter(o => o.userData.parts); if (!list.length) return toast('Only combined shapes can be split apart.');
  const made = [];
  for (const o of list) {
    o.updateMatrix(); const orig = new THREE.Matrix4().makeTranslation(...o.userData.origin), d = o.matrix.clone().multiply(orig.invert());
    for (const r of o.userData.parts) {
      const p = makeObj(structuredClone(r)); p.updateMatrix(); const m = d.clone().multiply(p.matrix);
      m.decompose(p.position, p.quaternion, p.scale); p.updateMatrix();
      if (m.elements.some((v, i) => Math.abs(v - p.matrix.elements[i]) > 1e-4)) { // skewed: bake it in
        const g = new THREE.BufferGeometry(); g.setAttribute('position', p.geometry.attributes.position.clone()); g.applyMatrix4(m); if (m.determinant() < 0) flip(g);
        g.computeBoundingBox(); const c = g.boundingBox.getCenter(new THREE.Vector3()); g.translate(-c.x, -c.y, -c.z);
        p.userData.geo = addGeo(g); p.userData.kind = null; p.userData.base = p.userData.cuts = p.userData.hollow = null; p.geometry = geos.get(p.userData.geo); p.position.copy(c); p.quaternion.identity(); p.scale.set(1, 1, 1); decorate(p);
      }
      p.userData.id = uid(); content.add(p); made.push(p);
    }
  }
  const gone = list; select([]); gone.forEach(o => content.remove(o)); select(made); commit();
}
function mirror(axis) {
  if (!need()) return; const c = boxOf(selection).getCenter(new THREE.Vector3());
  for (const o of selection) {
    const g = worldGeo(o); const s = [1, 1, 1]; s[axis] = -1;
    g.translate(-c.x, -c.y, -c.z).scale(...s).translate(c.x, c.y, c.z); flip(g);
    g.computeBoundingBox(); const at = g.boundingBox.getCenter(new THREE.Vector3()); g.translate(-at.x, -at.y, -at.z);
    Object.assign(o.userData, { geo: addGeo(g), kind: null, params: null, parts: null, base: null, cuts: null, hollow: null });
    o.geometry = geos.get(o.userData.geo); o.position.copy(at); o.quaternion.identity(); o.scale.set(1, 1, 1); decorate(o);
  }
  attach(); renderProps(); commit();
}
/* move selection units (groups stay together) */
function units() { const seen = new Map(); for (const o of selection) { if (o.userData.locked) continue; const k = o.userData.group || o.userData.id; (seen.get(k) || seen.set(k, []).get(k)).push(o); } return [...seen.values()]; }
function align(axis, where) {
  const us = units(); if (us.length < 2) return toast('Select 2 or more shapes to line up.');
  const all = boxOf(selection), ref = b => where === 'min' ? b.min[axis] : where === 'max' ? b.max[axis] : (b.min[axis] + b.max[axis]) / 2, t = ref(all);
  for (const u of us) { const d = t - ref(boxOf(u)); u.forEach(o => o.position[axis] += d); }
  attach(); renderProps(); commit();
}
function dropToFloor() { if (!need()) return; for (const u of units()) { const z = boxOf(u).min.z; u.forEach(o => o.position.z -= z); } attach(); renderProps(); commit(); }
function center() { if (!need()) return; const c = boxOf(selection).getCenter(new THREE.Vector3()); selection.forEach(o => { if (!o.userData.locked) { o.position.x -= c.x; o.position.y -= c.y; } }); attach(); renderProps(); commit(); }
function makeArray(type, n, a, b) {
  if (!need()) return; n = Math.max(2, Math.min(100, n | 0));
  const recs = selection.map(record), all = [...selection], c = boxOf(selection).getCenter(new THREE.Vector3());
  for (let i = 1; i < n; i++) {
    if (type === 'line') all.push(...cloneRecs(recs, [a * i, b * i, 0]));
    else { // circle about the origin (a = radius)
      const ang = i / n * Math.PI * 2, q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), ang);
      for (const o of cloneRecs(recs, [0, 0, 0])) { o.position.sub(new THREE.Vector3(c.x, c.y, 0)).add(new THREE.Vector3(a, 0, 0)).applyQuaternion(q); o.quaternion.premultiply(q); all.push(o); }
    }
  }
  if (type === 'circle') selection.forEach(o => o.position.sub(new THREE.Vector3(c.x - a, c.y, 0)));
  select(all); commit();
}
function selectAll() { select(objects().filter(o => !o.userData.hidden && !o.userData.locked)); }
function newProject() { createProject(); }

/* pick several shapes without a keyboard */
function toggleMulti() {
  multiPick = !multiPick;
  if (multiPick && (mode === 'hole' || measure.on)) { if (measure.on) toggleMeasure(); setMode('translate'); }
  $('#multi').setAttribute('aria-pressed', multiPick); $('#pickall').hidden = $('#picknone').hidden = !multiPick;
  hint(multiPick ? 'Tap shapes to add or remove them. Press Multi-select again when you are done.' : ''); renderProps();
}

/* ================= UI: panels ================= */
function hint(t) { $('#hint').textContent = t; }
let toastTimer;
function toast(t) { const n = $('#toast'); n.textContent = t; n.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => n.classList.remove('show'), 3500); }
function busy(fn) { document.body.classList.add('busy'); setTimeout(async () => { try { await fn(); } catch (e) { console.error(e); toast(e.message || 'Something went wrong.'); } finally { document.body.classList.remove('busy'); } }, 30); }

let renaming = null;
const sizeOf = o => { const b = o.geometry.boundingBox.getSize(new THREE.Vector3()); return { w: round(b.x * Math.abs(o.scale.x)), d: round(b.y * Math.abs(o.scale.y)), h: round(b.z * Math.abs(o.scale.z)) }; };
const sizeText = o => { const z = sizeOf(o); return `Width ${z.w} × Depth ${z.d} × Height ${z.h} mm`; };
function nameBox(value, done) {
  const i = el('input', { class: 'rename', value }); let finished = false;
  const end = save => { if (finished) return; finished = true; renaming = null; if (save && i.value.trim()) done(i.value.trim()); renderList(); renderProps(); };
  i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); };
  i.onblur = () => end(true); i.onclick = e => e.stopPropagation(); setTimeout(() => { i.focus(); i.select(); }); return i;
}
function clickRow(o, e) {
  const set = expand(o), add = multiPick || e.shiftKey || e.ctrlKey || e.metaKey;
  select(add ? (selection.includes(o) ? selection.filter(x => !set.includes(x)) : [...selection, ...set]) : set);
}
function shapeRow(o) {
  const u = o.userData;
  const row = el('div', { class: 'row' + (selection.includes(o) ? ' on' : '') + (u.folder ? ' in' : ''), title: sizeText(o), draggable: true,
    onclick: e => { if (e.detail === 2 && !multiPick) { renaming = u.id; renderList(); } else clickRow(o, e); },
    oncontextmenu: e => { e.preventDefault(); e.stopPropagation(); if (!selection.includes(o)) select(expand(o)); shapeMenu(e.clientX, e.clientY, o); },
    ondragstart: e => { e.dataTransfer.setData('text/row', u.id); if (!selection.includes(o)) selection = expand(o); } },
    el('i', { style: `background:${u.hole ? 'repeating-linear-gradient(45deg,#999 0 3px,#ddd 3px 6px)' : u.color}` }),
    renaming === u.id ? nameBox(u.name, v => { u.name = v; commit(); }) : el('span', {}, u.name + (u.group ? ' (grouped)' : '')),
    el('button', { class: 'mini' + (u.hidden ? ' on' : ''), onclick: e => { e.stopPropagation(); u.hidden = !u.hidden; o.visible = !u.hidden; select(selection); commit(); } }, u.hidden ? 'Show' : 'Hide'),
    el('button', { class: 'mini' + (u.locked ? ' on' : ''), onclick: e => { e.stopPropagation(); u.locked = !u.locked; select(selection); commit(); } }, u.locked ? 'Unlock' : 'Lock'));
  return row;
}
function moveToFolder(list, id) { list.forEach(o => o.userData.folder = id); renderList(); commit(); }
function newFolder(withSelection) {
  const f = { id: uid(), name: 'Folder ' + (folders.length + 1), closed: false }; folders.push(f);
  if (withSelection) selection.forEach(o => o.userData.folder = f.id);
  renaming = f.id; commit(); renderList();
}
function renderList() {
  const box = $('#list'); box.textContent = '';
  if (!objects().length && !folders.length) box.append(el('p', { class: 'muted' }, 'No shapes yet. Right-click here for options.'));
  for (const f of folders) {
    const inside = objects().filter(o => o.userData.folder === f.id), allHidden = inside.length && inside.every(o => o.userData.hidden);
    const toggle = () => { f.closed = !f.closed; current = snapshot(); renderList(); changed(); };
    box.append(el('div', { class: 'row folder', onclick: e => { if (e.detail === 2) { renaming = f.id; renderList(); } else toggle(); },
      oncontextmenu: e => { e.preventDefault(); e.stopPropagation(); folderMenu(e.clientX, e.clientY, f); },
      ondragover: e => e.preventDefault(), ondrop: e => { e.preventDefault(); e.stopPropagation(); moveToFolder(selection, f.id); } },
      el('b', {}, f.closed ? '▸' : '▾'),
      renaming === f.id ? nameBox(f.name, v => { f.name = v; commit(); }) : el('span', {}, `${f.name} (${inside.length})`),
      el('button', { class: 'mini' + (allHidden ? ' on' : ''), onclick: e => { e.stopPropagation(); inside.forEach(o => { o.userData.hidden = !allHidden; o.visible = !!allHidden; }); select(selection); commit(); } }, allHidden ? 'Show' : 'Hide')));
    if (!f.closed) inside.forEach(o => box.append(shapeRow(o)));
  }
  for (const o of objects()) if (!folders.some(f => f.id === o.userData.folder)) box.append(shapeRow(o));
  $('#count').textContent = objects().length || '';
}

/* ---- right-click menu ---- */
const menu = el('div', { id: 'menu', hidden: true }); document.body.append(menu);
function showMenu(x, y, items) {
  menu.textContent = '';
  for (const it of items) menu.append(it ? el('button', { disabled: !!it[2], onclick: e => { e.stopPropagation(); menu.hidden = true; it[1](); } }, it[0]) : el('hr'));
  menu.hidden = false; const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px'; menu.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
}
addEventListener('pointerdown', e => { if (!menu.contains(e.target)) menu.hidden = true; }, true);
addEventListener('blur', () => menu.hidden = true);
function cut() { if (!need()) return; clipboard = selection.map(record); remove(); toast('Cut'); }
function shapeMenu(x, y, o) {
  const u = o.userData, many = selection.length > 1;
  showMenu(x, y, [
    ['Rename', () => { if (window.innerWidth <= 860) document.body.classList.add('show-right'); renaming = u.id; const f = folders.find(f => f.id === u.folder); if (f) f.closed = false; renderList(); }],
    ['Duplicate', duplicate], ['Cut', cut], ['Copy', copy], ['Paste', paste, !clipboard.length], ['Delete', remove], null,
    [u.hidden ? 'Show' : 'Hide', () => { const v = !u.hidden; selection.forEach(s => { s.userData.hidden = v; s.visible = !v; }); select(selection); commit(); }],
    [u.locked ? 'Unlock' : 'Lock in place', () => { const v = !u.locked; selection.forEach(s => s.userData.locked = v); select(selection); commit(); }],
    ['Group', group, !many], ['Ungroup', ungroup, !u.group], ['Combine into one', () => combine('combine'), !many], null,
    ['Move to folder…', () => showMenu(x, y, [['New folder', () => newFolder(true)], ...folders.map(f => [f.name, () => moveToFolder(selection, f.id)]), ['No folder', () => moveToFolder(selection, null)]])],
    ['Save to My models', saveModel],
    ['Copy its holes', () => copyAllHoles(o), !u.cuts?.length], ['Paste holes onto it', () => pasteAllHoles(o), !holeClip],
  ]);
}
function folderMenu(x, y, f) {
  const inside = () => objects().filter(o => o.userData.folder === f.id);
  showMenu(x, y, [
    ['Rename folder', () => { renaming = f.id; renderList(); }],
    ['Select everything in it', () => select(inside().filter(o => !o.userData.hidden && !o.userData.locked))],
    ['Paste into folder', () => { paste(); moveToFolder(selection, f.id); }, !clipboard.length],
    ['Save folder to My models', () => { select(inside()); saveModel(f.name); }, !inside().length], null,
    ['Remove folder, keep shapes', () => { inside().forEach(o => o.userData.folder = null); folders = folders.filter(q => q !== f); renderList(); commit(); }],
    ['Delete folder and shapes', () => { const gone = inside(); select([]); gone.forEach(o => content.remove(o)); folders = folders.filter(q => q !== f); renderList(); commit(); }],
  ]);
}
const generalMenu = (x, y) => showMenu(x, y, [['Paste', paste, !clipboard.length], ['New folder', () => newFolder(false)], ['Select all', selectAll, !objects().length], ['Save scene to My models', () => { selectAll(); saveModel(); }, !objects().length]]);
$('#listwrap').oncontextmenu = e => { e.preventDefault(); generalMenu(e.clientX, e.clientY); };
$('#list').ondragover = e => e.preventDefault();
$('#list').ondrop = e => { e.preventDefault(); if (e.dataTransfer.getData('text/row')) moveToFolder(selection, null); };

/* ---- My models: reusable pieces ---- */
function saveModel(suggest) {
  if (!need()) return;
  const recs = selection.map(record);
  formBox('Save to My models', [['n', 'Name', typeof suggest === 'string' ? suggest : selection[0].userData.name, 'text']], 'Save model', async v => {
    const g = {}; for (const id of usedGeos(recs)) g[id] = b64(geos.get(id).attributes.position.array);
    const id = uid(); try { await store('readwrite', s => s.put({ id, name: v.n.trim() || 'Model', records: recs, geometries: g }, 'model:' + id)); toast('Saved. Find it under My models on the left.'); renderModels(); } catch { toast('This browser is blocking storage.'); }
  });
}
function insertModel(m) {
  for (const [id, data] of Object.entries(m.geometries)) if (!geos.has(id)) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(unb64(data), 3)); addGeo(g, id); }
  const made = cloneRecs(m.records.map(r => ({ ...r, u: { ...r.u, folder: null, hidden: false } })), [0, 0, 0]);
  const g = made.length > 1 ? uid() : null; if (g) made.forEach(o => o.userData.group = g);
  const b = boxOf(made), c = b.getCenter(new THREE.Vector3());
  const others = objects().filter(o => !made.includes(o)), dx = others.length ? boxOf(others).max.x + 10 + (b.max.x - b.min.x) / 2 : 0;
  made.forEach(o => { o.position.x += dx - c.x; o.position.y -= c.y; o.position.z -= b.min.z; o.userData.anim = null; });
  select(made); commit(); fit(); closeDrawers();
}
async function renderModels() {
  const box = $('#models'); let list = [];
  try { list = (await store('readonly', s => s.getAll(IDBKeyRange.bound('model:', 'model:￿')))); } catch {}
  box.textContent = '';
  if (!list.length) box.append(el('p', { class: 'muted' }, 'Right-click a shape and choose "Save to My models".'));
  for (const m of list) box.append(el('button', { class: 'model', title: 'Click to add. Right-click for options.', onclick: () => insertModel(m),
    oncontextmenu: e => { e.preventDefault(); showMenu(e.clientX, e.clientY, [['Add to scene', () => insertModel(m)],
      ['Rename', () => formBox('Rename model', [['n', 'Name', m.name, 'text']], 'Rename', async v => { m.name = v.n.trim() || m.name; await store('readwrite', s => s.put(m, 'model:' + m.id)); renderModels(); })],
      ['Delete', () => confirmBox('Delete model?', `"${m.name}" will be removed from My models.`, 'Delete', async () => { await store('readwrite', s => s.delete('model:' + m.id)); renderModels(); })]]); } }, m.name));
}

function numberField(label, value, onset, opts = {}) {
  const i = el('input', { type: 'number', value: round(value), step: opts.step || 1, ...('min' in opts ? { min: opts.min } : {}), ...('max' in opts ? { max: opts.max } : {}) });
  i.onchange = () => { let v = parseFloat(i.value); if (!isFinite(v)) return renderProps(); if ('min' in opts) v = Math.max(opts.min, v); if ('max' in opts) v = Math.min(opts.max, v); onset(v); };
  return el('label', { class: 'num' }, el('span', {}, label), i);
}
const section = (title, ...kids) => el('section', {}, title ? el('h3', {}, title) : null, ...kids);
const btn = (label, fn, cls = '', title = '') => el('button', { class: cls, onclick: fn, title }, label);
function renderProps(live) {
  const box = $('#props');
  if (live && box.contains(document.activeElement)) return;
  box.textContent = '';
  if (sim) return physicsPanel(box);
  if (mode === 'hole') return holePanel(box);
  if (!selection.length) {
    box.append(section('Workspace',
      numberField('Grid size (mm)', settings.grid, v => { settings.grid = Math.round(v / 20) * 20; buildGrid(); saveSettings(); renderProps(); }, { min: 40, max: 2000, step: 20 }),
      numberField('Snap (mm, 0 = off)', settings.snap, v => { settings.snap = v; applySnap(); saveSettings(); }, { min: 0, max: 50, step: .5 }),
      ...['hover:Show sizes when pointing at shapes', 'edges:Show edges', 'wire:Wireframe'].map(s => { const [k, t] = s.split(':'); const c = el('input', { type: 'checkbox', checked: settings[k], onchange: () => { settings[k] = c.checked; saveSettings(); objects().forEach(o => { styleMat(o.material, o.userData); decorate(o); }); } }); return el('label', { class: 'check' }, c, t); })),
      el('p', { class: 'muted' }, 'Click a shape to edit it. To select several, use Multi-select or Shift+click.'));
    return;
  }
  const one = selection.length === 1 ? selection[0] : null, u = selection[0].userData;
  const style = (k, v, done = true) => { selection.forEach(o => { o.userData[k] = v; if (k === 'color') o.userData.hole = false; styleMat(o.material, o.userData); }); if (done) { commit(); renderProps(); renderList(); } };
  if (one) box.append(el('input', { class: 'title', value: u.name, 'aria-label': 'Shape name', onchange: e => { u.name = e.target.value || 'Object'; commit(); renderList(); } }));
  else box.append(el('h2', {}, selection.length + ' shapes selected'));

  box.append(section(null,
    el('div', { class: 'seg' }, btn('Solid', () => style('hole', false), u.hole ? '' : 'on'), btn('Hole', () => style('hole', true), u.hole ? 'on' : '', 'Cuts away material when combined')),
    el('div', { class: 'swatches' }, ...PALETTE.map(c => el('button', { class: 'sw' + (!u.hole && u.color === c ? ' on' : ''), style: `background:${c}`, title: c, 'aria-label': 'Colour ' + c, onclick: () => style('color', c) })),
      el('input', { type: 'color', value: u.color, title: 'Any colour', oninput: e => style('color', e.target.value, false), onchange: e => style('color', e.target.value) }))));

  if (one) box.append(section('Holes', btn(u.cuts?.length ? `Edit holes (${u.cuts.length})` : 'Put a hole in it', startHoles, '', 'H')));
  if (one && !u.hole) box.append(hollowSection(one));
  if (selection.length > 1 || u.parts || u.hole) box.append(section('Combine',
    el('div', { class: 'grid2' }, btn('Combine', () => combine('combine'), 'primary', 'Merge solids and cut out holes (Ctrl+E)'), btn('Keep overlap', () => combine('intersect')), btn('Split apart', splitApart), btn('Group', group, '', 'Ctrl+G'), btn('Ungroup', ungroup))));

  if (one) {
    const o = one, b = o.geometry.boundingBox.getSize(new THREE.Vector3()), ax = ['x', 'y', 'z'];
    const set = fn => { fn(); attach(); commit(); renderProps(); };
    const uniform = el('input', { type: 'checkbox', checked: settings.uniform || false, onchange: e => { settings.uniform = e.target.checked; saveSettings(); } });
    box.append(
      section('Size (mm)', el('div', { class: 'grid3' }, ...ax.map((a, i) => numberField(['Width', 'Depth', 'Height'][i], Math.abs(o.scale[a]) * b[a], v => set(() => {
        const k = v / (Math.abs(o.scale[a]) * b[a] || 1), bb = o.geometry.boundingBox, anchor = bb.getCenter(new THREE.Vector3()); anchor[a] = bb.min[a];
        if (settings.uniform) anchor.copy(bb.min);
        resizeKeeping(o, anchor, () => { if (settings.uniform) o.scale.multiplyScalar(k); else o.scale[a] *= k; });
      }), { min: .1 }))), el('label', { class: 'check' }, uniform, 'Keep proportions')),
      section('Position (mm)', el('div', { class: 'grid3' }, ...ax.map((a, i) => numberField(['X', 'Y', 'Height'][i], i === 2 ? boxOf([o]).min.z : o.position[a], v => set(() => { if (i === 2) o.position.z += v - boxOf([o]).min.z; else o.position[a] = v; }))))),
      section('Rotation (degrees)', el('div', { class: 'grid3' }, ...ax.map(a => numberField(a.toUpperCase(), THREE.MathUtils.radToDeg(o.rotation[a]), v => set(() => { o.rotation[a] = THREE.MathUtils.degToRad(v); }), { step: 15 })))));
    if (u.kind && SHAPES[u.kind] && Object.keys(SHAPES[u.kind].params).length) box.append(section('Shape settings', ...Object.entries(SHAPES[u.kind].params).map(([k, p]) => {
      const out = el('b', {}, u.params[k]);
      const range = el('input', { type: 'range', min: p.min, max: p.max, step: p.step, value: u.params[k] });
      const apply = () => { u.params[k] = +range.value; out.textContent = range.value; const floor = boxOf([o]).min.z; const made = addGeo(buildShape(u.kind, u.params)); if (modded(u)) { u.base = made; recut(o, true); } else { u.geo = made; o.geometry = geos.get(made); } o.position.z += floor - boxOf([o]).min.z; decorate(o); };
      range.oninput = apply; range.onchange = () => { apply(); if (modded(u)) recut(o); commit(); renderProps(); };
      return el('label', { class: 'range' }, el('span', {}, p.label, out), range);
    })));
  }

  box.append(section('Actions', el('div', { class: 'grid2' }, btn('Duplicate', duplicate, '', 'Ctrl+D'), btn('Delete', remove, 'danger', 'Del'), btn('Drop to floor', dropToFloor, '', 'F'), btn('Centre on grid', center)),
    el('div', { class: 'label' }, 'Mirror'), el('div', { class: 'grid3' }, btn('Left–right', () => mirror(0)), btn('Front–back', () => mirror(1)), btn('Up–down', () => mirror(2)))));

  if (selection.length > 1) box.append(section('Line up', ...[['x', 'Left', 'Middle', 'Right'], ['y', 'Front', 'Middle', 'Back'], ['z', 'Bottom', 'Middle', 'Top']].map(([a, ...n]) => el('div', { class: 'grid3' }, ...['min', 'mid', 'max'].map((w, i) => btn(n[i], () => align(a, w)))))));

  box.append(section('Make copies', el('div', { class: 'grid2' }, btn('In a row…', () => formBox('Copies in a row', [['n', 'Total number', 5], ['a', 'Step across (mm)', 25], ['b', 'Step back (mm)', 0]], 'Make copies', v => makeArray('line', v.n, v.a, v.b))), btn('In a circle…', () => formBox('Copies in a circle', [['n', 'Total number', 8], ['a', 'Circle radius (mm)', 40]], 'Make copies', v => makeArray('circle', v.n, v.a))))));

  const slider = (label, k, min) => { const r = el('input', { type: 'range', min, max: 1, step: .01, value: u[k] }); r.oninput = () => style(k, +r.value, false); r.onchange = () => commit(); return el('label', { class: 'range' }, el('span', {}, label), r); };
  if (!u.hole) box.append(section('Material', slider('Opacity', 'opacity', .1), slider('Metallic', 'metal', 0), slider('Roughness', 'rough', 0)));
  if (one) { const g = worldGeo(one); box.append(el('p', { class: 'muted' }, stats([g]))); }
}
function stats(list) {
  let vol = 0, area = 0, tris = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), t = new THREE.Vector3(), t2 = new THREE.Vector3();
  for (const g of list) { const p = g.attributes.position; for (let i = 0; i < p.count; i += 3) { a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2); vol += a.dot(t.crossVectors(b, c)) / 6; area += t.subVectors(b, a).cross(t2.subVectors(c, a)).length() / 2; tris++; } }
  return `Volume ${round(Math.abs(vol) / 1000)} cm³ · Surface ${round(area / 100)} cm² · ${tris.toLocaleString()} triangles`;
}

/* ================= dialogs ================= */
function dialog(title, ...body) {
  const d = $('#dialog'); d.textContent = '';
  d.append(el('header', {}, el('h2', {}, title), btn('Close', () => d.close(), 'mini')), ...body);
  if (!d.open) d.showModal(); return d;
}
function confirmBox(title, text, ok, fn) { const d = dialog(title, el('p', {}, text), el('div', { class: 'foot' }, btn(ok, () => { d.close(); fn(); }, 'primary'))); }
function formBox(title, fields, ok, fn, extra) {
  const inputs = fields.map(([k, label, val, type = 'number', opts]) => {
    const i = type === 'select' ? el('select', {}, ...opts.map(o => el('option', { value: o[0] }, o[1]))) : el('input', { type, value: val });
    if (type === 'checkbox') i.checked = val; return [k, label, i, type];
  });
  const form = el('form', { onsubmit: e => { e.preventDefault(); const v = {}; for (const [k, , i, type] of inputs) v[k] = type === 'number' ? parseFloat(i.value) || 0 : type === 'checkbox' ? i.checked : i.value; $('#dialog').close(); fn(v); } },
    extra || null, ...inputs.map(([, label, i]) => el('label', { class: 'field' }, el('span', {}, label), i)), el('div', { class: 'foot' }, el('button', { class: 'primary', type: 'submit' }, ok)));
  dialog(title, form);
}
function download(blob, name) { const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); }
const fileName = () => projectName.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'model';

function exportItems(onlySel, merge) {
  const src = (onlySel && selection.length ? selection : objects()).filter(o => !o.userData.hidden);
  const solids = src.filter(o => !o.userData.hole), holes = src.filter(o => o.userData.hole);
  if (!solids.length) throw new Error('There are no visible solid shapes to export.');
  const item = (o, geo) => ({ name: o.userData.name, color: o.userData.color, opacity: o.userData.opacity, metal: o.userData.metal, rough: o.userData.rough, geo });
  if (merge && src.length > 1) return [item(solids[0], boolean(solids.map(worldGeo), holes.map(worldGeo), 'combine').geo)];
  return solids.map(o => item(o, holes.length ? boolean([worldGeo(o)], holes.map(worldGeo), 'combine').geo : worldGeo(o))).filter(i => i.geo.attributes.position.count);
}
function exportDialog() {
  let fmt = 'stl';
  const sel = el('input', { type: 'checkbox', checked: false, disabled: !selection.length });
  const merge = el('input', { type: 'checkbox' });
  const scale = el('select', {}, ...[[1, 'Millimetres (actual size)'], [.1, 'Centimetres'], [1 / 25.4, 'Inches'], [.001, 'Metres'], [2, '2× bigger'], [.5, 'Half size']].map(([v, t]) => el('option', { value: v }, t)));
  const list = el('div', { class: 'formats' }, ...FORMATS.map(([id, name, desc]) => el('label', {}, el('input', { type: 'radio', name: 'fmt', checked: id === fmt, onchange: () => fmt = id }), el('span', {}, el('b', {}, name), el('small', {}, desc)))));
  const d = dialog('Export', list,
    el('label', { class: 'field' }, el('span', {}, 'Units or scale'), scale),
    el('label', { class: 'check' }, sel, 'Only the selected shapes'),
    el('label', { class: 'check' }, merge, 'Merge everything into one solid (good for printing)'),
    el('p', { class: 'muted' }, 'Holes are cut out automatically. Hidden shapes are skipped. GLB, glTF and USDZ are written in metres, as those formats expect.'),
    el('div', { class: 'foot' }, btn('Picture (PNG)', () => { d.close(); screenshot(); }), btn('Download', () => { d.close(); busy(async () => { const r = await exportAs(fmt, exportItems(sel.checked, merge.checked), { scale: +scale.value }); download(r.blob, fileName() + '.' + r.ext); toast('Exported ' + fileName() + '.' + r.ext); }); }, 'primary')));
}
function screenshot() {
  const h = tc.getHelper().visible; tc.getHelper().visible = false; renderer.render(scene, camera);
  canvas.toBlob(b => { download(b, fileName() + '.png'); tc.getHelper().visible = h; });
}
function downloadProject() { download(new Blob([JSON.stringify(serialise())], { type: 'application/json' }), fileName() + '.e3d'); toast('Project file downloaded'); }
function saveDialog() {
  dialog('Save and open',
    el('p', {}, 'Your work saves by itself as you go.'),
    el('div', { class: 'grid2' }, btn('Save now', async () => { await autosave(); toast(`Saved "${projectName}"`); $('#dialog').close(); }, 'primary'), btn('All my projects', () => { $('#dialog').close(); showHome(); }),
      btn('Save a copy as…', () => formBox('Save a copy', [['n', 'Name', projectName + ' copy', 'text']], 'Save copy', async v => { await autosave(); pid = uid(); setName(v.n.trim() || projectName); await autosave(); toast('Now working on the copy'); })),
      btn('Download project file (.e3d)', downloadProject), btn('Add a file to this project…', () => { $('#dialog').close(); $('#file').click(); })),
    el('p', { class: 'muted' }, 'Projects are stored in this browser and disappear if you clear site data. Download the .e3d file for anything you want to keep safe.'));
}

/* ================= home screen ================= */
const home = $('#home');
const allProjects = async () => (await store('readonly', s => s.getAll(IDBKeyRange.bound('proj:', 'proj:￿')))).sort((a, b) => b.updated - a.updated);
function leaveModes() { if (sim) stopPhysics(); if (anim.on) exitAnim(); if (measure.on) toggleMeasure(); if (mode === 'hole') setMode('translate'); }
function openData(data) {
  leaveModes(); select([]); for (const c of [...content.children]) content.remove(c); folders = []; duration = 4;
  if (data) loadProject(data, false); else setName('My model');
  pid = data?.id || uid(); thumbCache = data?.thumb || ''; past = []; future = []; current = snapshot(); select([]);
  home.hidden = true; renderList(); renderProps(); $('#undo').disabled = $('#redo').disabled = true; $('#empty').hidden = objects().length > 0; $('#status').textContent = '';
  resize(); fit(objects().length ? undefined : [.6, -.85, .7]); try { localStorage.setItem('e3d-last', pid); } catch {}
}
async function createProject(name) {
  await autosave();
  let names = []; try { names = (await allProjects()).map(p => p.name); } catch {}
  let n = name || 'My model', i = 2; while (names.includes(n)) n = (name || 'My model') + ' ' + i++;
  openData(null); setName(n); await autosave();
}
async function showHome() {
  leaveModes(); await autosave(); closeDrawers(); menu.hidden = true;
  let list = [], failed = false; try { list = await allProjects(); } catch { failed = true; }
  const put = p => store('readwrite', s => s.put(p, 'proj:' + p.id));
  const card = p => {
    const options = (x, y) => showMenu(x, y, [['Open', () => openData(p)],
      ['Rename', () => formBox('Rename project', [['n', 'Name', p.name, 'text']], 'Rename', async v => { p.name = v.n.trim() || p.name; await put(p); if (p.id === pid) setName(p.name); showHomeList(); })],
      ['Duplicate', async () => { await put({ ...p, id: uid(), name: p.name + ' copy', updated: Date.now() }); showHomeList(); }],
      ['Download file', () => download(new Blob([JSON.stringify(p)], { type: 'application/json' }), p.name.replace(/[\\/:*?"<>|]+/g, '_') + '.e3d')], null,
      ['Delete', () => confirmBox('Delete project?', `"${p.name}" will be gone for good.`, 'Delete', async () => { await store('readwrite', s => s.delete('proj:' + p.id)); if (p.id === pid) { pid = null; openData(null); pid = null; home.hidden = false; } showHomeList(); })]]);
    return el('div', { class: 'card', oncontextmenu: e => { e.preventDefault(); options(e.clientX, e.clientY); } },
      el('button', { class: 'thumb', onclick: () => openData(p), 'aria-label': 'Open ' + p.name }, p.thumb ? el('img', { src: p.thumb, alt: '' }) : el('span', {}, 'Empty')),
      el('b', {}, p.name), el('small', {}, `${p.objects.length} shape${p.objects.length === 1 ? '' : 's'} · ${new Date(p.updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`),
      el('div', { class: 'grid3' }, btn('Open', () => openData(p), 'primary'), btn('More…', e => { const r = e.target.getBoundingClientRect(); options(r.left, r.bottom); }), btn('Delete', () => confirmBox('Delete project?', `"${p.name}" will be gone for good.`, 'Delete', async () => { await store('readwrite', s => s.delete('proj:' + p.id)); if (p.id === pid) pid = null; showHomeList(); }), 'danger')));
  };
  home.textContent = '';
  home.append(el('div', { class: 'homein' },
    el('header', {}, el('h1', {}, 'Easy3D'), btn('New project', () => createProject(), 'primary'), btn('Open a file', () => $('#homefile').click()), btn('Light / Dark', () => actions.theme())),
    el('h2', {}, 'My projects'),
    failed ? el('p', {}, 'This browser is blocking storage, so projects cannot be listed. Use "Download project file" to keep your work.') : null,
    list.length ? el('div', { class: 'cards' }, ...list.map(card)) : el('p', { class: 'muted' }, 'No projects yet. Press "New project" to start.')));
  home.hidden = false;
}
const showHomeList = () => showHome();
/* bring saves from the earlier version across, once */
async function migrate() {
  if (await store('readonly', s => s.get('migrated'))) return;
  const keys = await store('readonly', s => s.getAllKeys()), seen = new Set();
  const found = [];
  for (const k of keys.filter(k => typeof k === 'string' && (k.startsWith('slot:') || k === 'autosave')).sort().reverse()) {
    const d = await store('readonly', s => s.get(k)); if (!d?.objects?.length) continue;
    const sig = JSON.stringify([d.name, d.objects]); if (seen.has(sig)) continue; seen.add(sig); found.push(d);
  }
  for (const d of found) {
    const id = uid(); let thumb = '';
    try { select([]); for (const c of [...content.children]) content.remove(c); loadProject(d, false); thumb = thumbnail(); } catch (e) { console.warn(e); }
    await store('readwrite', s => s.put({ ...d, id, updated: Date.now(), thumb }, 'proj:' + id));
  }
  select([]); for (const c of [...content.children]) content.remove(c); setName('My model');
  await store('readwrite', s => s.put(true, 'migrated'));
}

/* ================= import ================= */
async function openFiles(files) {
  files = [...files]; if (!files.length) return;
  const siblings = new Map(files.map(f => [f.name.toLowerCase(), f]));
  const hasMain = files.some(f => /\.(obj|gltf)$/i.test(f.name));
  busy(async () => {
    let added = [];
    for (const f of files) {
      const ext = f.name.split('.').pop().toLowerCase();
      if (hasMain && /^(mtl|bin|png|jpe?g|webp)$/.test(ext)) continue;
      try {
        if (ext === 'e3d' || ext === 'json') { const data = JSON.parse(await f.text()); loadProject(data, objects().length > 0); added.push(...selection); if (objects().length === data.objects.length) setName(data.name); }
        else if (/^(png|jpe?g|webp|gif|bmp)$/.test(ext)) { await imageDialog(f); }
        else {
          const items = await importFile(f, siblings); if (!items.length) throw new Error('No solid surfaces found in ' + f.name);
          const all = new THREE.Box3(); items.forEach(i => { i.geo.computeBoundingBox(); all.union(i.geo.boundingBox); });
          const c = all.getCenter(new THREE.Vector3()), dx = objects().length ? boxOf(objects()).max.x + 10 + (all.max.x - all.min.x) / 2 : 0, g = items.length > 1 ? uid() : null;
          for (const it of items) { it.geo.translate(dx - c.x, -c.y, -all.min.z); added.push(objFromWorld(it.geo, { name: uniqueName(it.name), color: it.color || PALETTE[0], opacity: it.opacity, group: g })); }
          toast(`Imported ${f.name}`);
        }
      } catch (e) { console.error(e); toast(`Couldn't open ${f.name}: ${e.message}`); }
    }
    if (added.length) { select(added); commit(); fit(); const s = boxOf(added).getSize(new THREE.Vector3()); if (Math.max(s.x, s.y, s.z) < 2 || Math.max(s.x, s.y, s.z) > 1000) toast('That model is a very unusual size. Use Width / Depth / Height with "Keep proportions" to resize it.'); }
  });
}
async function imageDialog(file) {
  const img = new Image(), url = URL.createObjectURL(file);
  await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('not a readable image')); img.src = url; });
  formBox('Turn picture into 3D', [['w', 'Width (mm)', 80], ['base', 'Base thickness (mm)', 1], ['h', 'Relief height (mm)', 3], ['inv', 'Dark areas stand taller (lithophane)', true, 'checkbox']], 'Make 3D', v => busy(() => {
    const o = place(reliefGeo(img, Math.max(5, v.w), Math.max(.2, v.base), Math.max(.1, v.h), v.inv), { name: 'Picture', color: '#f4f4f4' }); select([o]); commit(); fit(); URL.revokeObjectURL(url);
  }));
}

/* ================= creators ================= */
function textDialog() {
  formBox('3D text', [['t', 'Words', 'Hello', 'text'], ['f', 'Font', '', 'select', [['Arial, sans-serif', 'Sans'], ['Georgia, serif', 'Serif'], ['"Courier New", monospace', 'Typewriter'], ['Impact, sans-serif', 'Impact'], ['"Comic Sans MS", cursive', 'Comic'], ['cursive', 'Handwriting']]], ['s', 'Letter height (mm)', 14], ['d', 'Thickness (mm)', 4]], 'Add text', v => busy(() => {
    const g = v.t.trim() && textGeo(v.t, v.f, Math.max(2, v.s), Math.max(.2, v.d)); if (!g) return toast('Type some words first.');
    select([place(g, { name: v.t.slice(0, 20), color: PALETTE[2] })]); commit(); closeDrawers();
  }));
}
function drawDialog(spin) {
  const pts = [], c = el('canvas', { width: 400, height: 400, class: 'pad' }), x = c.getContext('2d'); let down = false;
  const seg = el('input', { type: 'number', value: spin ? 64 : 8 });
  const paint = () => {
    x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 400); x.strokeStyle = '#dde2ec'; x.lineWidth = 1;
    for (let i = 0; i <= 400; i += 20) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 400); x.moveTo(0, i); x.lineTo(400, i); x.stroke(); }
    if (spin) { x.strokeStyle = '#e0525a'; x.lineWidth = 3; x.setLineDash([8, 6]); x.beginPath(); x.moveTo(40, 0); x.lineTo(40, 400); x.stroke(); x.setLineDash([]); }
    if (pts.length) { x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); x.closePath(); x.fillStyle = '#4f8ff744'; x.fill(); x.strokeStyle = '#2f6fe0'; x.lineWidth = 2; x.stroke(); x.fillStyle = '#2f6fe0'; if (pts.length < 40) for (const p of pts) x.fillRect(p[0] - 3, p[1] - 3, 6, 6); }
  };
  const pos = e => { const r = c.getBoundingClientRect(); let px = (e.clientX - r.left) * 400 / r.width, py = (e.clientY - r.top) * 400 / r.height; px = Math.max(0, Math.min(400, Math.round(px / 10) * 10)); py = Math.max(0, Math.min(400, Math.round(py / 10) * 10)); if (spin) px = Math.max(40, px); return [px, py]; };
  const push = p => { const l = pts.at(-1); if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) >= 10) pts.push(p); paint(); };
  c.onpointerdown = e => { down = true; c.setPointerCapture(e.pointerId); push(pos(e)); };
  c.onpointermove = e => { if (down) push(pos(e)); }; c.onpointerup = () => down = false;
  const d = dialog(spin ? 'Spin a profile (vases, bowls, knobs)' : 'Draw a shape',
    el('p', {}, spin ? 'Draw half the outline to the right of the red line. It gets spun all the way around.' : 'Click to place corners, or drag to draw freehand. The outline closes itself. Don\'t let lines cross. Each square is 2 mm.'), c,
    el('label', { class: 'field' }, el('span', {}, spin ? 'Smoothness (sides)' : 'Height (mm)'), seg),
    el('div', { class: 'foot' }, btn('Undo point', () => { pts.pop(); paint(); }), btn('Clear', () => { pts.length = 0; paint(); }), btn('Example', () => { pts.length = 0; pts.push(...(spin ? [[40, 340], [130, 340], [170, 270], [160, 200], [100, 130], [120, 70], [100, 70], [80, 130], [140, 210], [140, 270], [110, 320], [40, 320]] : [[80, 120], [200, 60], [320, 120], [280, 320], [200, 240], [120, 320]])); paint(); }),
      btn('Make it', () => {
        if (pts.length < 3) return toast('Add at least 3 points.');
        const mm = pts.map(([px, py]) => [(px - (spin ? 40 : 200)) / 10, (400 - py) / 10 - 20]);
        const g = soup(spin ? lathe(mm, Math.max(3, Math.min(160, +seg.value | 0))) : new THREE.ExtrudeGeometry(polyShape(mm), { depth: Math.max(.2, +seg.value || 8), bevelEnabled: false }));
        d.close(); select([place(g, { name: spin ? 'Spun shape' : 'Drawing', color: PALETTE[spin ? 5 : 6] })]); commit(); closeDrawers();
      }, 'primary')));
  paint();
}
function helpDialog() {
  const rows = [['Look around', 'Drag empty space to turn · right-drag to pan · scroll to zoom'], ['Select', 'Click · Multi-select button or Shift+click for more · Ctrl+A all · Esc none'], ['Move / Rotate / Resize', 'V drag · M move · R rotate · S resize'], ['Make a hole', 'Press Hole (H), click a surface, drag the dots to move or resize'], ['Holes', 'In Hole mode: Ctrl+C copy, Ctrl+V paste under the mouse, Ctrl+D duplicate. Choose a pattern in the side panel'], ['Zoom', 'Scroll wheel, or the + and − buttons'], ['Copy', 'Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+D duplicate'], ['Right-click', 'Menu with rename, folders, copy, My models and more (F2 renames)'], ['Physics', 'Press Physics to drop and test your model. Stop puts it all back'], ['Animate', 'Press Animate, slide to a time, move a shape. Space plays'], ['History', 'Ctrl+Z undo · Ctrl+Y redo'], ['Arrange', 'Ctrl+G group · Ctrl+E combine · F drop to floor · Arrows nudge · PgUp/PgDn lift'], ['Views', '1 front · 2 right · 3 top · 0 angled · Home zoom to fit'], ['Save', 'Ctrl+S']];
  dialog('How to use it', el('dl', {}, ...rows.flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])));
}

/* ================= camera ================= */
function fit(dir) {
  const list = (selection.length ? selection : objects()).filter(o => !o.userData.hidden);
  const b = list.length ? boxOf(list) : new THREE.Box3(new THREE.Vector3(-40, -40, 0), new THREE.Vector3(40, 40, 20));
  const s = b.getBoundingSphere(new THREE.Sphere()), r = Math.max(s.radius, 25);
  const d = dir ? new THREE.Vector3(...dir).normalize() : camera.position.clone().sub(orbit.target).normalize();
  const fov = THREE.MathUtils.degToRad(persp.fov / 2), dist = r / Math.sin(Math.atan(Math.tan(fov) * Math.min(1, persp.aspect))) * 1.15;
  orbit.target.copy(s.center); camera.position.copy(s.center).addScaledVector(d, dist);
  if (camera === ortho) { ortho.zoom = 1; frustum = r * 1.4; resize(); }
  orbit.update();
}
let frustum = 100;
function zoomBy(k) {
  if (camera === ortho) { ortho.zoom = Math.max(.02, Math.min(50, ortho.zoom / k)); ortho.updateProjectionMatrix(); }
  else { const d = camera.position.clone().sub(orbit.target); d.setLength(Math.max(5, Math.min(20000, d.length() * k))); camera.position.copy(orbit.target).add(d); }
  orbit.update();
}
/* handled here so the wheel always works, even over the on-screen buttons */
view.addEventListener('wheel', e => {
  e.preventDefault(); e.stopPropagation();
  let d = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1) * (e.ctrlKey ? 8 : 1);
  zoomBy(Math.exp(Math.max(-240, Math.min(240, d)) * .0015));
}, { capture: true, passive: false });
/* iPad Safari: stop a downward swipe on the page itself from pulling to refresh. Scrollable panels still scroll. */
addEventListener('touchmove', e => {
  if (e.touches.length > 1 || e.target.closest?.('aside,#home,dialog,#menu,input[type=range]')) { if (e.touches.length > 1) e.preventDefault(); return; }
  if (!e.target.closest?.('#top')) e.preventDefault();
}, { passive: false });
for (const t of ['gesturestart', 'gesturechange']) addEventListener(t, e => e.preventDefault());
for (const t of ['selectstart', 'dragstart']) view.addEventListener(t, e => e.preventDefault());
canvas.addEventListener('mousedown', e => e.preventDefault());
function toggleOrtho() {
  const next = camera === persp ? ortho : persp;
  next.position.copy(camera.position); frustum = camera.position.distanceTo(orbit.target) * Math.tan(THREE.MathUtils.degToRad(persp.fov / 2));
  if (next === persp) { const d = camera.position.clone().sub(orbit.target).normalize(); next.position.copy(orbit.target).addScaledVector(d, frustum / ortho.zoom / Math.tan(THREE.MathUtils.degToRad(persp.fov / 2))); }
  ortho.zoom = 1; camera = next; orbit.object = camera; tc.camera = camera; resize(); orbit.update();
  $('#ortho').setAttribute('aria-pressed', camera === ortho);
}
function resize() {
  const w = view.clientWidth, h = view.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h); persp.aspect = w / h; persp.updateProjectionMatrix();
  const hh = frustum * Math.max(1, h / w); ortho.left = -hh * w / h; ortho.right = hh * w / h; ortho.top = hh; ortho.bottom = -hh; ortho.updateProjectionMatrix();
}

/* ================= hole tool ================= */
const HOLES = { circle: 'Round', square: 'Square', rect: 'Rectangle', hexagon: 'Hexagon', triangle: 'Triangle', slot: 'Slot', star: 'Star', heart: 'Heart' };
const holeDefaults = { shape: 'circle', w: 6, h: 10, through: true, depth: 5, angle: 0 };
let holeObj = null, holeIndex = -1, holeDrag = null;
const scaleKey = o => o.scale.toArray().map(v => v.toFixed(4)).join();
const absScale = o => new THREE.Vector3(Math.abs(o.scale.x) || 1e-6, Math.abs(o.scale.y) || 1e-6, Math.abs(o.scale.z) || 1e-6);
const twoSizes = c => c.shape === 'rect' || c.shape === 'slot';
function outline(c) {
  const r = c.w / 2, hh = (twoSizes(c) ? c.h : c.w) / 2;
  const poly = (n, rad, rot) => Array.from({ length: n }, (_, i) => [rad * Math.cos(rot + i * 2 * Math.PI / n), rad * Math.sin(rot + i * 2 * Math.PI / n)]);
  switch (c.shape) {
    case 'square': case 'rect': return [[-r, -hh], [r, -hh], [r, hh], [-r, hh]];
    case 'hexagon': return poly(6, r, 0);
    case 'triangle': return poly(3, r, Math.PI / 2);
    case 'star': return Array.from({ length: 10 }, (_, i) => { const a = Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * .45 : r; return [q * Math.cos(a), q * Math.sin(a)]; });
    case 'heart': return Array.from({ length: 48 }, (_, i) => { const t = i / 48 * Math.PI * 2; return [r / 16 * 16 * Math.sin(t) ** 3, r / 16 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]; });
    case 'slot': {
      const long = Math.max(r, hh), short = Math.min(r, hh), flat = long - short, pts = [];
      for (let i = 0; i <= 32; i++) { const a = -Math.PI / 2 + i / 32 * Math.PI; pts.push([flat + short * Math.cos(a), short * Math.sin(a)]); }
      for (let i = 0; i <= 32; i++) { const a = Math.PI / 2 + i / 32 * Math.PI; pts.push([-flat + short * Math.cos(a), short * Math.sin(a)]); }
      const clean = flat < 1e-6 ? pts.filter((_, i) => i !== 32 && i !== 65) : pts;
      return r >= hh ? clean : clean.map(([x, y]) => [-y, x]);
    }
    default: return poly(64, r, 0);
  }
}
/* hole placement in the object's space after scaling (so sizes stay true millimetres) */
function holeFrame(o, c) {
  const s = absScale(o), p = new THREE.Vector3(...c.p).multiply(s), n = new THREE.Vector3(...c.n).divide(s).normalize();
  const up = Math.abs(n.z) > .99 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  const y = up.addScaledVector(n, -up.dot(n)).normalize(), x = new THREE.Vector3().crossVectors(y, n);
  const a = THREE.MathUtils.degToRad(c.angle), m = new THREE.Matrix4().makeBasis(x, y, n).multiply(new THREE.Matrix4().makeRotationZ(a)).setPosition(p);
  return { p, n, m };
}
/* every place a hole (or its pattern) cuts, as frames in scaled object space */
const PATTERNS = { none: 'Single', row: 'Row', grid: 'Grid', circle: 'Circle', around: 'Around shape' };
const clampN = (v, a, b) => Math.max(a, Math.min(b, Math.round(v) || a));
function frames(o, c) {
  const m = holeFrame(o, c).m, t = c.pattern, at = (x, y) => m.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, 0));
  if (!t) return [m];
  // row and grid follow the surface, so turning the hole does not tilt the pattern
  const flat = holeFrame(o, { ...c, angle: 0 }).m, spin = new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(c.angle));
  const cell = (x, y) => flat.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, 0)).multiply(spin), out = [];
  if (t.type === 'row') for (let i = 0; i < t.n; i++) { const d = (i - (t.n - 1) / 2) * t.dx; out.push(t.upright ? cell(0, d) : cell(d, 0)); }
  if (t.type === 'grid') for (let j = 0; j < t.ny; j++) for (let i = 0; i < t.nx; i++) out.push(cell((i - (t.nx - 1) / 2) * t.dx, (j - (t.ny - 1) / 2) * t.dy));
  if (t.type === 'circle') { for (let i = 0; i < t.n; i++) { const a = Math.PI / 2 + i * 2 * Math.PI / t.n; out.push(cell(t.radius * Math.cos(a), t.radius * Math.sin(a))); } if (t.centre) out.push(m); }
  if (t.type === 'around') for (let i = 0; i < t.n; i++) out.push(new THREE.Matrix4().makeRotationZ(i * 2 * Math.PI / t.n).multiply(m));
  return out;
}
function newPattern(type, c) {
  const size = Math.max(c.w, twoSizes(c) ? c.h : 0), gap = Math.round(size * 1.6 * 2) / 2;
  return { none: null, row: { type, n: 3, dx: gap, upright: false }, grid: { type, nx: 3, ny: 3, dx: gap, dy: gap }, circle: { type, n: 6, radius: gap * 1.25, centre: false }, around: { type, n: 6 } }[type];
}
function cutter(o, c, frame, reach) {
  const margin = Math.max(c.w, twoSizes(c) ? c.h : 0) / 2 + .5, depth = c.through ? reach : c.depth;
  const g = soup(new THREE.ExtrudeGeometry(polyShape(outline(c)), { depth: depth + margin, bevelEnabled: false }));
  g.translate(0, 0, -depth); g.applyMatrix4(frame); return g;
}
/* the shape at its current size, hollowed if asked, before any holes. In scaled-local space. */
const bodyCache = new Map();
function bodyOf(o) {
  const u = o.userData, s = absScale(o), key = [u.base || u.geo, scaleKey(o), u.hollow?.wall, u.hollow?.open].join();
  let g = bodyCache.get(key);
  if (!g) {
    g = new THREE.BufferGeometry(); g.setAttribute('position', geos.get(u.base || u.geo).attributes.position.clone()); g.scale(s.x, s.y, s.z);
    if (u.hollow) g = hollow(g, u.hollow.wall, u.hollow.open);
    if (bodyCache.size > 12) bodyCache.delete(bodyCache.keys().next().value);
    bodyCache.set(key, g);
  }
  return g.clone();
}
/* rebuild the visible mesh from the uncut shape minus its holes. temp = live preview, not stored */
function recut(o, temp) {
  const u = o.userData; if (!u.base) return true;
  const base = geos.get(u.base);
  if (!modded(u)) { u.geo = u.base; u.base = u.cuts = null; o.geometry = base; decorate(o); return true; }
  const s = absScale(o);
  let solid;
  try { solid = bodyOf(o); } catch (e) { toast(e.message || 'That shape could not be hollowed.'); return false; }
  solid.computeBoundingBox();
  const reach = solid.boundingBox.getSize(new THREE.Vector3()).length() + 1;
  let r;
  try { r = u.cuts?.length ? boolean([solid], u.cuts.flatMap(c => frames(o, c).map(f => cutter(o, c, f, reach))), 'combine') : { geo: solid.clone() }; } catch (e) { console.error(e); toast('That hole could not be cut here.'); return false; }
  if (!r.geo.attributes.position.count) { toast('That hole would remove the whole shape. Make it smaller.'); return false; }
  r.geo.scale(1 / s.x, 1 / s.y, 1 / s.z);
  const old = o.geometry, wasTemp = old.userData.temp;
  if (temp) { o.geometry = shadeGeo(r.geo); o.geometry.userData.temp = true; }
  else { u.geo = addGeo(r.geo); o.geometry = geos.get(u.geo); u.cutScale = scaleKey(o); }
  if (wasTemp) old.dispose();
  decorate(o); return true;
}
/* ray test against the uncut shape, so a hole can be dragged over itself */
function hitBase(o) {
  o.updateMatrixWorld(true);
  let g = geos.get(o.userData.base || o.userData.geo);
  if (o.userData.hollow) { const s = absScale(o); g = bodyOf(o).scale(1 / s.x, 1 / s.y, 1 / s.z); g.computeBoundingSphere(); g.computeBoundingBox(); }
  const m = new THREE.Mesh(g, o.material); m.matrixAutoUpdate = false; m.matrixWorld.copy(o.matrixWorld);
  return ray.intersectObject(m, false)[0];
}
function surfacePoint(o, h) {
  const p = o.worldToLocal(h.point.clone()), n = h.face.normal.clone();
  const wn = n.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(o.matrixWorld)).normalize();
  if (wn.dot(ray.ray.direction) > 0) n.negate();
  return { p: p.toArray(), n: n.toArray() };
}
const rigid = o => new THREE.Matrix4().compose(o.position, o.quaternion, new THREE.Vector3(1, 1, 1));
const holeLine = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff2d6f, depthTest: false }));
holeLine.renderOrder = 10; holeLine.visible = false; holeLine.frustumCulled = false; scene.add(holeLine);
function showOutline(o, c) {
  const base = rigid(o), ring = outline(c), pts = [];
  for (const f of frames(o, c)) { const m = base.clone().multiply(f), v = ring.map(([x, y]) => new THREE.Vector3(x, y, .05).applyMatrix4(m)); v.forEach((p, i) => pts.push(p, v[(i + 1) % v.length])); }
  holeLine.geometry.dispose(); holeLine.geometry = new THREE.BufferGeometry().setFromPoints(pts); holeLine.visible = true;
}
/* point on the hole itself (centre) or on the first hole of its pattern (edges) */
function handlePoint(o, c, x, y, first) { return new THREE.Vector3(x, y, .05).applyMatrix4(rigid(o).multiply(first ? frames(o, c)[0] : holeFrame(o, c).m)); }
/* draggable dots drawn over the view */
const handleBox = el('div', { id: 'handles' }); view.append(handleBox);
function updateHandles() {
  const want = [];
  if (mode === 'hole' && holeObj?.parent === content && !holeObj.userData.hidden) {
    const cuts = holeObj.userData.cuts || [];
    cuts.forEach((c, i) => want.push({ kind: 'move', i, at: handlePoint(holeObj, c, 0, 0) }));
    const c = cuts[holeIndex];
    if (c) { showOutline(holeObj, c); want.push({ kind: 'w', i: holeIndex, at: handlePoint(holeObj, c, c.w / 2, 0, true) }); if (twoSizes(c)) want.push({ kind: 'h', i: holeIndex, at: handlePoint(holeObj, c, 0, c.h / 2, true) }); }
    else if (!holeDrag && !holeHover) holeLine.visible = false;
  } else if (!holeHover) holeLine.visible = false;
  while (handleBox.children.length < want.length) { const d = el('button', {}); d.onpointerdown = startHandle; d.onpointermove = moveHole; d.onpointerup = d.onpointercancel = endHole; d.oncontextmenu = e => { e.preventDefault(); holeIndex = +d.dataset.i; renderProps(); holeMenu(e.clientX, e.clientY); }; handleBox.append(d); }
  [...handleBox.children].forEach((d, k) => {
    const h = want[k]; d.hidden = !h && !d.hasPointerCapture?.(holeDrag?.pointer); if (!h) return;
    const v = h.at.clone().project(camera);
    d.className = h.kind === 'move' ? 'h-move' + (h.i === holeIndex ? ' on' : '') : 'h-size';
    d.title = h.kind === 'move' ? 'Drag to move this hole' : 'Drag to resize'; d.dataset.kind = h.kind; d.dataset.i = h.i;
    d.style.left = (v.x + 1) / 2 * view.clientWidth + 'px'; d.style.top = (1 - v.y) / 2 * view.clientHeight + 'px';
  });
}
function startHandle(e) {
  if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
  holeIndex = +e.currentTarget.dataset.i; orbit.enabled = false; e.currentTarget.setPointerCapture(e.pointerId);
  holeDrag = { kind: e.currentTarget.dataset.kind, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  renderProps();
}
function applyDrag() {
  const d = holeDrag; if (!d?.event) return; const e = d.event; d.event = null;
  const c = holeObj?.userData.cuts?.[holeIndex]; if (!c) return;
  pointerRay(e);
  if (d.kind === 'move') { const h = hitBase(holeObj); if (!h) return; Object.assign(c, surfacePoint(holeObj, h)); }
  else {
    const m = rigid(holeObj).multiply(d.kind === 'new' ? holeFrame(holeObj, c).m : frames(holeObj, c)[0]), inv = m.clone().invert();
    const local = ray.ray.clone().applyMatrix4(inv), t = local.direction.z ? -local.origin.z / local.direction.z : -1; if (t < 0) return;
    const p = local.at(t, new THREE.Vector3());
    const len = d.kind === 'w' ? Math.abs(p.x) * 2 : d.kind === 'h' ? Math.abs(p.y) * 2 : Math.hypot(p.x, p.y) * 2;
    const v = Math.max(.5, Math.min(1000, Math.round(len * 2) / 2));
    if (d.kind === 'h') c.h = holeDefaults.h = v; else c.w = holeDefaults.w = v;
    if (d.kind === 'new' && twoSizes(c)) c.h = holeDefaults.h = Math.max(.5, Math.round(Math.abs(p.y) * 4) / 2);
  }
  recut(holeObj, true); renderProps(true);
}
function moveHole(e) {
  if (!holeDrag) return;
  if (!holeDrag.moved && Math.hypot(e.clientX - holeDrag.x, e.clientY - holeDrag.y) < 5) return;
  holeDrag.moved = true; const pending = holeDrag.event; holeDrag.event = { clientX: e.clientX, clientY: e.clientY };
  if (!pending) requestAnimationFrame(applyDrag);
}
function endHole() {
  if (!holeDrag) return; applyDrag(); const d = holeDrag; holeDrag = null; orbit.enabled = true;
  if (d.moved || d.kind === 'new') { recut(holeObj); commit(); } renderProps();
}
let holeHover = false;
let holeClip = null, pasting = false, lastPointer = null;
const copyCut = c => { const q = structuredClone(c); if (!q.pattern) delete q.pattern; return q; };
const curCut = () => holeObj?.userData.cuts?.[holeIndex];
function copyHole() {
  const c = curCut(); if (!c) return toast('Pick a hole first: click its dot.');
  holeClip = [{ ...copyCut(c), mm: null }]; renderProps(); toast('Hole copied. Point at a surface and press Ctrl+V.');
}
/* every hole on a shape, with positions remembered in millimetres so another size of shape works too */
function copyAllHoles(o) {
  if (!o?.userData.cuts?.length) return toast('That shape has no holes to copy.');
  const s = absScale(o); holeClip = o.userData.cuts.map(c => ({ ...copyCut(c), mm: new THREE.Vector3(...c.p).multiply(s).toArray(), mn: new THREE.Vector3(...c.n).divide(s).normalize().toArray() }));
  renderProps(); toast(`${holeClip.length} hole${holeClip.length > 1 ? 's' : ''} copied`);
}
function addCuts(o, list) {
  const u = o.userData; if (u.locked) return toast('That shape is locked. Unlock it first.');
  const hadBase = !!u.base, before = u.cuts ? u.cuts.length : 0;
  u.base ||= u.geo; (u.cuts ||= []).push(...list.map(({ mm, mn, ...c }) => structuredClone(c)));
  if (!recut(o)) { u.cuts.length = before; if (!hadBase) { u.base = u.cuts = null; } else recut(o); return false; }
  holeObj = o; holeIndex = u.cuts.length - 1; if (selection[0] !== o || selection.length !== 1) select([o]);
  commit(); renderProps(); return true;
}
/* paste the same layout onto a shape: each hole is dropped onto the matching face */
function pasteAllHoles(o) {
  if (!holeClip) return toast('Copy some holes first.');
  o.updateMatrixWorld(true); const s = absScale(o), far = boxOf([o]).getSize(new THREE.Vector3()).length() + 1000, list = [];
  for (const c of holeClip) {
    if (!c.mm) { list.push(c); continue; }
    const p = new THREE.Vector3(...c.mm).divide(s), n = new THREE.Vector3(...c.mn).multiply(s).normalize();
    const wp = p.clone().applyMatrix4(o.matrixWorld), wn = n.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(o.matrixWorld)).normalize();
    ray.set(wp.clone().addScaledVector(wn, far), wn.clone().negate());
    const h = hitBase(o); if (h) list.push({ ...c, ...surfacePoint(o, h) });
  }
  if (!list.length) return toast('Those holes do not line up with this shape. Paste them one at a time.');
  if (addCuts(o, list)) toast(`Pasted ${list.length} of ${holeClip.length}`);
}
/* paste onto the surface under the pointer; returns false if there isn't one */
function pasteAt(e) {
  if (!holeClip || !e) return false;
  pointerRay(e); const h = ray.intersectObjects(objects().filter(o => o.visible && !o.userData.locked), false)[0];
  let o = h?.object;
  if (holeObj?.parent === content && holeObj.userData.base) { const b = hitBase(holeObj); if (b && (!h || b.distance <= h.distance + .01)) o = holeObj; }
  if (!o) return false; const b = hitBase(o); if (!b) return false;
  const { mm, mn, p, n, ...c } = holeClip[holeClip.length - 1];
  holeHover = false; if (addCuts(o, [{ ...c, ...surfacePoint(o, b) }])) { pasting = false; hint('Click a surface to make a hole. Drag the dots to move or resize it.'); renderProps(); }
  return true;
}
function pasteHole() {
  if (!holeClip) return toast('Copy a hole first.');
  if (lastPointer && pasteAt(lastPointer)) return;
  pasting = true; holeIndex = -1; renderProps(); hint('Click a surface to drop the copied hole there.');
}
function duplicateHole() {
  const c = curCut(); if (!c) return toast('Pick a hole first: click its dot.');
  const q = copyCut(c), m = holeFrame(holeObj, c).m, s = absScale(holeObj), x = new THREE.Vector3().setFromMatrixColumn(m, 0);
  q.p = new THREE.Vector3(...c.p).multiply(s).addScaledVector(x, Math.max(c.w, 3) * 1.4).divide(s).toArray();
  addCuts(holeObj, [q]);
}
/* turn a pattern into separate holes that can be edited one by one */
function breakPattern() {
  const c = curCut(); if (!c?.pattern) return;
  const s = absScale(holeObj), list = frames(holeObj, c).map(f => {
    const n = new THREE.Vector3().setFromMatrixColumn(f, 2), p = new THREE.Vector3().setFromMatrixPosition(f);
    const q = { ...copyCut(c), p: p.divide(s).toArray(), n: n.multiply(s).normalize().toArray(), angle: 0 }; delete q.pattern;
    const zero = holeFrame(holeObj, q).m, x = new THREE.Vector3().setFromMatrixColumn(f, 0);
    q.angle = Math.round(THREE.MathUtils.radToDeg(Math.atan2(x.dot(new THREE.Vector3().setFromMatrixColumn(zero, 1)), x.dot(new THREE.Vector3().setFromMatrixColumn(zero, 0)))) * 100) / 100;
    return q;
  });
  holeObj.userData.cuts.splice(holeIndex, 1, ...list); recut(holeObj); commit(); renderProps();
}
function holeMenu(x, y) {
  const c = curCut();
  showMenu(x, y, [['Copy hole', copyHole, !c], ['Paste hole here', () => pasteAt({ clientX: x, clientY: y }) || pasteHole(), !holeClip], ['Duplicate hole', duplicateHole, !c], ['Delete hole', () => removeHole(), !c], null,
    ['Copy all holes on this shape', () => copyAllHoles(holeObj), !holeObj?.userData.cuts?.length], ['Paste holes in same layout', () => pasteAllHoles(holeObj), !holeClip || !holeObj]]);
}
addEventListener('pointermove', e => lastPointer = e.target === canvas ? { clientX: e.clientX, clientY: e.clientY } : null);
function patternSection(c) {
  const t = c.pattern, count = () => frames(holeObj, c).length;
  const apply = fn => {
    const before = structuredClone(c.pattern || null); fn();
    if (c.pattern && count() > 200) { c.pattern = before; toast('That is more than 200 holes. Try smaller numbers.'); return renderProps(); }
    busy(() => { if (!recut(holeObj)) { c.pattern = before; recut(holeObj); } commit(); renderProps(); });
  };
  const num = (label, k, opts) => numberField(label, t[k], v => apply(() => c.pattern[k] = opts.step >= 1 ? clampN(v, opts.min, opts.max) : v), opts);
  const COUNT = { min: 1, max: 100, step: 1 }, GAP = { min: .5, max: 1000, step: .5 };
  const check = (label, k) => { const i = el('input', { type: 'checkbox', checked: t[k], onchange: () => apply(() => c.pattern[k] = i.checked) }); return el('label', { class: 'check' }, i, label); };
  const fields = !t ? [] : {
    row: () => [el('div', { class: 'grid2' }, num('How many', 'n', COUNT), num('Spacing (mm)', 'dx', GAP)), check('Run up and down instead', 'upright')],
    grid: () => [el('div', { class: 'grid2' }, num('Across', 'nx', COUNT), num('Down', 'ny', COUNT), num('Spacing across', 'dx', GAP), num('Spacing down', 'dy', GAP))],
    circle: () => [el('div', { class: 'grid2' }, num('How many', 'n', COUNT), num('Circle radius', 'radius', GAP)), check('Add a hole in the middle', 'centre')],
    around: () => [num('How many', 'n', COUNT), el('p', { class: 'muted' }, 'Repeats the hole around the shape\'s own up axis. Good for tubes and vases. Untick "All the way through" to cut one wall only.')],
  }[t.type]();
  return section('Pattern', el('div', { class: 'grid2' }, ...Object.entries(PATTERNS).map(([k, name]) => btn(name, () => apply(() => c.pattern = newPattern(k, c)), (t?.type || 'none') === k ? 'on' : ''))),
    ...fields, t ? btn('Split into separate holes', breakPattern) : null);
}
function addHole(o, at) {
  const u = o.userData; if (u.locked) return toast('That shape is locked. Unlock it first.');
  u.base ||= u.geo; (u.cuts ||= []).push({ ...holeDefaults, ...at }); holeObj = o; holeIndex = u.cuts.length - 1;
  if (selection[0] !== o || selection.length !== 1) select([o]);
  if (!recut(o, true)) { u.cuts.pop(); holeIndex = -1; recut(o); return false; }
  return true;
}
function removeHole(i = holeIndex) {
  const u = holeObj?.userData; if (!u?.cuts?.[i]) return;
  u.cuts.splice(i, 1); holeIndex = -1; recut(holeObj); commit(); renderProps();
}
function holePointerDown(e) {
  if (pasting) { pasteAt(e); return; }
  pointerRay(e); const h = ray.intersectObjects(objects().filter(o => o.visible), false)[0];
  let o = h?.object, at = null;
  // clicking down an existing hole: still aim at the selected shape's surface
  if (holeObj?.parent === content && holeObj.userData.base) { const b = hitBase(holeObj); if (b && (!h || b.distance < h.distance - .01)) return; }
  if (!o) return;
  const b = hitBase(o); if (!b) return; at = surfacePoint(o, b);
  orbit.enabled = false; canvas.setPointerCapture(e.pointerId); holeHover = false;
  if (addHole(o, at)) holeDrag = { kind: 'new', pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  else orbit.enabled = true;
  renderProps();
}
function holeHoverMove(e) {
  if (holeDrag) return moveHole(e);
  if (mode !== 'hole' || e.buttons) return;
  pointerRay(e); const h = ray.intersectObjects(objects().filter(o => o.visible && !o.userData.locked), false)[0];
  holeHover = false;
  if (h && (pasting || !(holeObj === h.object && holeIndex >= 0))) { const b = hitBase(h.object); if (b) { holeHover = true; const { mm, mn, ...pend } = pasting ? holeClip[holeClip.length - 1] : holeDefaults; showOutline(h.object, { ...pend, ...surfacePoint(h.object, b) }); } }
}
function holePanel(box) {
  const c = holeObj?.userData.cuts?.[holeIndex], t = c || holeDefaults;
  const change = (k, v) => { holeDefaults[k] = v; if (c) { const before = c[k]; c[k] = v; if (!recut(holeObj)) { c[k] = before; recut(holeObj); } commit(); } renderProps(); };
  const through = el('input', { type: 'checkbox', checked: t.through, onchange: () => change('through', through.checked) });
  box.append(el('h2', {}, c ? `Editing hole ${holeIndex + 1}` : 'Make a hole'),
    el('p', { class: 'muted' }, c ? 'Drag the pink dot to move it. Drag a white dot to resize it.' : 'Click on any surface. Press and drag to draw the size as you go.'),
    section('Hole shape', el('div', { class: 'grid2' }, ...Object.entries(HOLES).map(([k, name]) => btn(name, () => change('shape', k), t.shape === k ? 'on' : '')))),
    section('Size (mm)', el('div', { class: 'grid2' },
      numberField(t.shape === 'circle' ? 'Diameter' : 'Width', t.w, v => change('w', v), { min: .5, max: 1000, step: .5 }),
      twoSizes(t) ? numberField('Height', t.h, v => change('h', v), { min: .5, max: 1000, step: .5 }) : null),
      el('label', { class: 'check' }, through, 'All the way through'),
      t.through ? null : numberField('Depth (mm)', t.depth, v => change('depth', v), { min: .2, max: 1000, step: .5 }),
      numberField('Turn (degrees)', t.angle, v => change('angle', v), { step: 15 })));
  if (c) box.append(patternSection(c));
  const cuts = holeObj?.userData.cuts;
  box.append(section('Copy and paste',
    el('div', { class: 'grid2' }, btn('Copy hole', copyHole, '', 'Ctrl+C'), btn(pasting ? 'Click a surface…' : 'Paste hole', () => { lastPointer = null; pasteHole(); }, pasting ? 'on' : '', 'Ctrl+V'),
      btn('Duplicate', duplicateHole, '', 'Ctrl+D'), btn('Copy all holes', () => copyAllHoles(holeObj))),
    holeClip && holeObj ? btn('Paste holes in the same layout', () => pasteAllHoles(holeObj)) : null));
  if (cuts?.length) box.append(section(`Holes in ${holeObj.userData.name}`, ...cuts.map((q, i) => el('div', { class: 'row' + (i === holeIndex ? ' on' : ''), onclick: () => { holeIndex = i; renderProps(); } }, el('span', {}, `${i + 1}. ${HOLES[q.shape]} ${round(q.w)} mm${q.pattern ? ' · ' + PATTERNS[q.pattern.type] + ' ×' + frames(holeObj, q).length : ''}`), btn('Delete', e => { e.stopPropagation(); removeHole(i); }, 'mini danger')))));
  box.append(section(null, c ? btn('Make another hole', () => { holeIndex = -1; renderProps(); }) : null, btn('Done', () => setMode('translate'), 'primary')));
}
function startHoles() {
  holeObj = selection.length === 1 ? selection[0] : null; holeIndex = holeObj?.userData.cuts?.length ? 0 : -1;
  setMode('hole'); if (matchMedia('(max-width:860px)').matches) closeDrawers();
}

/* ================= one-sided resize ================= */
function resizeKeeping(o, anchorLocal, change) {
  o.updateMatrixWorld(true); const at = o.localToWorld(anchorLocal.clone()); change();
  o.position.copy(at).sub(anchorLocal.clone().multiply(o.scale).applyQuaternion(o.quaternion));
}
const sizeBox = el('div', { id: 'sizehandles' }); view.append(sizeBox);
let sizing = null;
const resizable = () => mode === 'scale' && !sim && !anim.playing && !measure.on ? selection.filter(o => !o.userData.locked && !o.userData.hidden) : [];
function faces(list) {
  const out = [], single = list.length === 1 ? list[0] : null;
  if (single) single.updateMatrixWorld(true);
  const bb = single ? single.geometry.boundingBox : list.length ? boxOf(list) : null; if (!bb) return out;
  for (const axis of ['x', 'y', 'z']) for (const dir of [1, -1]) {
    const h = bb.getCenter(new THREE.Vector3()), a = h.clone(); h[axis] = dir > 0 ? bb.max[axis] : bb.min[axis]; a[axis] = dir > 0 ? bb.min[axis] : bb.max[axis];
    out.push({ axis, dir, handle: single ? single.localToWorld(h.clone()) : h, anchor: single ? single.localToWorld(a.clone()) : a, anchorLocal: a, mid: bb.getCenter(new THREE.Vector3()) });
  }
  return out;
}
function updateSizeHandles() {
  const list = resizable(), F = list.length ? faces(list) : [];
  while (sizeBox.children.length < F.length) { const d = el('button', { title: 'Drag to resize this side' }); d.onpointerdown = startSize; d.onpointermove = moveSize; d.onpointerup = d.onpointercancel = endSize; sizeBox.append(d); }
  [...sizeBox.children].forEach((d, i) => {
    const f = F[i]; d.hidden = !f; if (!f) return; const v = f.handle.clone().project(camera);
    d.dataset.i = i; d.className = 'ax-' + f.axis; d.style.left = (v.x + 1) / 2 * view.clientWidth + 'px'; d.style.top = (1 - v.y) / 2 * view.clientHeight + 'px';
  });
}
function along(e, origin, dir) { // distance along a line closest to the pointer
  pointerRay(e); const v = ray.ray.direction, w = origin.clone().sub(ray.ray.origin), b = dir.dot(v), den = 1 - b * b;
  return den < 1e-4 ? null : (b * v.dot(w) - dir.dot(w)) / den;
}
function startSize(e) {
  if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
  const list = resizable(), f = faces(list)[+e.currentTarget.dataset.i]; if (!f) return;
  const dir = f.handle.clone().sub(f.anchor), size = dir.length(); dir.normalize();
  const t0 = along(e, f.anchor, dir); if (t0 === null || size < 1e-4) return toast('Turn the view a little to drag that side.');
  orbit.enabled = false; e.currentTarget.setPointerCapture(e.pointerId);
  sizing = { ...f, dir3: dir, size, t0, list: list.map(o => [o, o.position.clone(), o.scale.clone()]), single: list.length === 1, moved: false };
}
function moveSize(e) {
  const z = sizing; if (!z) return; const t = along(e, z.anchor, z.dir3); if (t === null) return;
  const step = settings.snap || .1, both = e.altKey;
  const want = Math.max(.5, Math.round((z.size + (t - z.t0) * (both ? 2 : 1)) / step) * step), k = want / z.size; z.moved = true;
  for (const [o, p, sc] of z.list) { o.position.copy(p); o.scale.copy(sc); }
  if (z.single) {
    const [o] = z.list[0], even = e.shiftKey || settings.uniform;
    resizeKeeping(o, both ? o.geometry.boundingBox.getCenter(new THREE.Vector3()) : z.anchorLocal, () => { if (even) o.scale.multiplyScalar(k); else o.scale[z.axis] *= k; });
    showTip(e, sizeText(o));
  } else { // several shapes scale evenly
    const pivotAt = both ? z.mid : z.anchor;
    for (const [o, p, sc] of z.list) { o.position.copy(p).sub(pivotAt).multiplyScalar(k).add(pivotAt); o.scale.copy(sc).multiplyScalar(k); }
    const b = boxOf(z.list.map(q => q[0])).getSize(new THREE.Vector3()); showTip(e, `${round(b.x)} × ${round(b.y)} × ${round(b.z)} mm`);
  }
  renderProps(true);
}
function endSize() { if (!sizing) return; const moved = sizing.moved; sizing = null; orbit.enabled = true; tip.hidden = true; if (moved) busy(() => { commit(); renderProps(); }); }

/* ================= sizes on hover ================= */
const tip = el('div', { id: 'tip', hidden: true }); view.append(tip);
function showTip(e, ...lines) {
  const r = view.getBoundingClientRect(); tip.textContent = ''; lines.forEach((l, i) => tip.append(el(i ? 'div' : 'b', {}, l))); tip.hidden = false;
  tip.style.left = Math.min(e.clientX - r.left + 16, r.width - tip.offsetWidth - 6) + 'px'; tip.style.top = Math.min(e.clientY - r.top + 18, r.height - tip.offsetHeight - 6) + 'px';
}
canvas.addEventListener('pointermove', e => {
  if (!settings.hover || e.buttons || e.pointerType === 'touch' || anim.playing) return void (tip.hidden = true);
  pointerRay(e); const h = ray.intersectObjects(objects().filter(o => o.visible), false)[0];
  if (!h) return void (tip.hidden = true);
  const z = sizeOf(h.object); showTip(e, h.object.userData.name, `Width ${z.w} mm`, `Depth ${z.d} mm`, `Height ${z.h} mm`);
});
canvas.addEventListener('pointerleave', () => tip.hidden = true);
/* right-click (without dragging to pan) opens the menu */
let rightAt = null;
canvas.addEventListener('pointerdown', e => { if (e.button === 2) rightAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (e.button !== 2 || !rightAt) return; const still = Math.hypot(e.clientX - rightAt[0], e.clientY - rightAt[1]) < 5; rightAt = null;
  if (!still || sim) return; tip.hidden = true; pointerRay(e); const h = ray.intersectObjects(objects().filter(o => o.visible), false)[0];
  if (mode === 'hole') return holeMenu(e.clientX, e.clientY);
  if (h) { if (!selection.includes(h.object)) select(expand(h.object)); shapeMenu(e.clientX, e.clientY, h.object); } else generalMenu(e.clientX, e.clientY);
});

/* ================= hollow ================= */
let hollowDefaults = { wall: 2, open: 'top' };
function setHollow(o, value) {
  const u = o.userData; if (u.locked) return toast('That shape is locked. Unlock it first.');
  busy(() => {
    const before = u.hollow, hadBase = !!u.base; u.base ||= u.geo; u.hollow = value;
    if (!recut(o)) { u.hollow = before; if (!hadBase && !before) u.base = null; else recut(o); return renderProps(); }
    attach(); commit(); renderProps();
  });
}
function hollowSection(o) {
  const u = o.userData, t = u.hollow || hollowDefaults;
  const change = (k, v) => { hollowDefaults = { ...t, [k]: v }; if (u.hollow) setHollow(o, { ...hollowDefaults }); };
  const sel = el('select', { onchange: () => change('open', sel.value) }, ...[['top', 'Open at the top'], ['bottom', 'Open at the bottom'], ['none', 'Sealed all round']].map(([v, n]) => el('option', { value: v }, n)));
  sel.value = t.open;
  return section('Hollow', numberField('Wall thickness (mm)', t.wall, v => change('wall', v), { min: .4, max: 200, step: .5 }), sel,
    u.hollow ? btn('Make it solid again', () => setHollow(o, null)) : btn('Make hollow', () => setHollow(o, { ...hollowDefaults })));
}

/* ================= physics ================= */
let sim = null, rapierReady = null;
const marks = new THREE.Group(); scene.add(marks);
const SC = .1; // physics runs in centimetres
const phys = { gravity: 1, bounce: .15, friction: .7, tilt: 0 };
async function startPhysics() {
  if (sim) return stopPhysics();
  if (anim.on) exitAnim(); if (measure.on) toggleMeasure(); if (mode === 'hole') setMode('translate');
  const list = objects().filter(o => !o.userData.hidden && !o.userData.hole);
  if (!list.length) return toast('Add a shape first, then turn physics on.');
  document.body.classList.add('busy');
  try {
    await (rapierReady ||= RAPIER.init());
    select([]); tip.hidden = true;
    const saved = objects().map(o => [o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
    const geo = list.map(worldGeo), boxes = geo.map(g => (g.computeBoundingBox(), g.boundingBox));
    // grouped or overlapping shapes move as one piece, like they would print
    const root = list.map((_, i) => i), find = i => root[i] === i ? i : (root[i] = find(root[i]));
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const g = list[i].userData.group;
      if ((g && g === list[j].userData.group) || (boxes[i].intersectsBox(boxes[j]) && find(i) !== find(j) && overlapVolume(geo[i], geo[j]) > 2)) root[find(j)] = find(i);
    }
    const sets = new Map(); list.forEach((o, i) => (sets.get(find(i)) || sets.set(find(i), []).get(find(i))).push(i));
    const bodies = [...sets.values()].map(ids => {
      const box = new THREE.Box3(); ids.forEach(i => box.union(boxes[i]));
      const c = box.getCenter(new THREE.Vector3()), shapes = [];
      for (const i of ids) for (const v of hullPieces(geo[i])) { for (let k = 0; k < v.length; k += 3) { v[k] = (v[k] - c.x) * SC; v[k + 1] = (v[k + 1] - c.y) * SC; v[k + 2] = (v[k + 2] - c.z) * SC; } shapes.push(v); }
      const members = ids.map(i => { list[i].updateMatrix(); return [list[i], list[i].matrix.clone()]; });
      return { c, shapes, members, fixed: ids.some(i => list[i].userData.locked), name: list[ids[0]].userData.name + (ids.length > 1 ? ` + ${ids.length - 1} more` : '') };
    });
    sim = { saved, bodies, paused: false, acc: 0, last: performance.now(), grab: null, ui: 0 };
    buildWorld();
    document.body.classList.add('sim'); $('#stopsim').hidden = false; hint('Physics is on. Drag shapes to throw them around. Stop to put everything back.'); renderProps();
  } catch (e) { console.error(e); sim = null; toast('Physics could not start in this browser.'); }
  finally { document.body.classList.remove('busy'); }
}
function buildWorld() {
  sim.world?.free();
  const world = new RAPIER.World({ x: 0, y: 0, z: -981 * phys.gravity }); world.timestep = 1 / 120;
  const ground = RAPIER.ColliderDesc.cuboid(2000, 2000, 5).setTranslation(0, 0, -5).setFriction(phys.friction).setRestitution(phys.bounce); world.createCollider(ground);
  for (const b of sim.bodies) {
    const desc = (b.fixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true)).setTranslation(b.c.x * SC, b.c.y * SC, b.c.z * SC);
    b.body = world.createRigidBody(desc);
    for (const v of b.shapes) { const c = RAPIER.ColliderDesc.convexHull(v); if (c) world.createCollider(c.setFriction(phys.friction).setRestitution(phys.bounce), b.body); }
  }
  sim.world = world; setTilt(phys.tilt); marks.clear();
  for (const b of sim.bodies) { const d = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]), new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, color: 0xff2d6f, depthTest: false })); d.renderOrder = 9; b.mark = d; marks.add(d); }
}
function setTilt(deg) {
  phys.tilt = deg; const a = deg * Math.PI / 180, g = 981 * phys.gravity;
  sim.world.gravity = { x: g * Math.sin(a), y: 0, z: -g * Math.cos(a) };
  for (const b of sim.bodies) b.body?.wakeUp();
}
function placeBodies() {
  for (const b of sim.bodies) {
    const t = b.body.translation(), r = b.body.rotation();
    const m = new THREE.Matrix4().compose(new THREE.Vector3(t.x / SC, t.y / SC, t.z / SC), new THREE.Quaternion(r.x, r.y, r.z, r.w), new THREE.Vector3(1, 1, 1)).multiply(new THREE.Matrix4().makeTranslation(-b.c.x, -b.c.y, -b.c.z));
    for (const [o, m0] of b.members) m.clone().multiply(m0).decompose(o.position, o.quaternion, o.scale);
    const com = b.body.worldCom(); b.mark.position.set(com.x / SC, com.y / SC, com.z / SC);
  }
}
function report(b) {
  if (b.fixed) return 'locked in place';
  const r = b.body.rotation(), t = b.body.translation(), tilt = THREE.MathUtils.radToDeg(Math.acos(Math.max(-1, Math.min(1, new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w)).z))));
  const slid = Math.hypot(t.x / SC - b.c.x, t.y / SC - b.c.y), fell = b.c.z - t.z / SC;
  if (tilt > 8) return `tipped over (${Math.round(tilt)}°)`;
  if (fell > 1) return `dropped ${round(Math.round(fell))} mm`;
  if (slid > 2) return `slid ${Math.round(slid)} mm`;
  return 'stays put';
}
function stepPhysics(now) {
  if (!sim) return; let dt = Math.min(.1, (now - sim.last) / 1000); sim.last = now;
  if (!sim.paused) {
    sim.acc += dt;
    while (sim.acc >= 1 / 120) {
      const g = sim.grab;
      if (g) { const at = g.local.clone().applyQuaternion(g.body.rotation()), t = g.body.translation(); at.add(t); const v = g.target.clone().multiplyScalar(SC).sub(at).multiplyScalar(14); v.clampLength(0, 250); g.body.setLinvel(v, true); g.body.setAngvel({ x: 0, y: 0, z: 0 }, true); }
      sim.world.step(); sim.acc -= 1 / 120;
    }
    placeBodies();
  }
  if (now - sim.ui > 300) { sim.ui = now; const box = $('#report'); if (box) { box.textContent = ''; for (const b of sim.bodies) box.append(el('div', { class: 'row' }, el('span', {}, b.name), el('small', {}, report(b)))); } }
}
function stopPhysics() {
  if (!sim) return; sim.world.free();
  for (const [o, p, q, sc] of sim.saved) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(sc); }
  sim = null; marks.clear(); document.body.classList.remove('sim'); $('#stopsim').hidden = true; orbit.enabled = true; hint(''); renderProps(); attach();
}
function physicsPanel(box) {
  const slider = (label, value, min, max, step, fn, unit = '') => { const out = el('b', {}, value + unit), r = el('input', { type: 'range', min, max, step, value }); r.oninput = () => { out.textContent = r.value + unit; fn(+r.value); }; return el('label', { class: 'range' }, el('span', {}, label, out), r); };
  const material = () => { sim.world.forEachCollider(c => { c.setRestitution(phys.bounce); c.setFriction(phys.friction); }); sim.bodies.forEach(b => b.body.wakeUp()); };
  const grav = el('select', { onchange: () => { phys.gravity = +grav.value; setTilt(phys.tilt); } }, ...[[1, 'Earth'], [.166, 'Moon'], [2.5, 'Jupiter'], [0, 'No gravity']].map(([v, n]) => el('option', { value: v }, n))); grav.value = phys.gravity;
  const pause = btn(sim.paused ? 'Carry on' : 'Pause', () => { sim.paused = !sim.paused; renderProps(); });
  box.append(el('h2', {}, 'Physics mode'), el('p', { class: 'muted' }, 'Test how your model sits before printing. Pink dots mark each centre of mass. Overlapping or grouped shapes act as one piece.'),
    section(null, el('div', { class: 'grid2' }, pause, btn('Start again', () => { buildWorld(); sim.paused = false; }), btn('Shake', () => sim.bodies.forEach(b => { if (b.fixed) return; const m = b.body.mass(); b.body.applyImpulse({ x: (Math.random() - .5) * 60 * m, y: (Math.random() - .5) * 60 * m, z: 30 * m }, true); })), btn('Lift and drop', () => sim.bodies.forEach(b => { if (b.fixed) return; const t = b.body.translation(); b.body.setTranslation({ x: t.x, y: t.y, z: t.z + 3 }, true); })))),
    section('Settings', grav, slider('Tilt test (leans gravity)', phys.tilt, 0, 60, 1, setTilt, '°'), slider('Bounciness', phys.bounce, 0, .95, .05, v => { phys.bounce = v; material(); }), slider('Grip', phys.friction, 0, 1.5, .05, v => { phys.friction = v; material(); })),
    section('What happened', el('div', { id: 'report' })),
    section(null, btn('Stop and put everything back', stopPhysics, 'primary')));
}
function grabStart(e) {
  pointerRay(e); const h = ray.intersectObjects(objects().filter(o => o.visible), false)[0]; if (!h) return;
  const b = sim.bodies.find(b => b.members.some(m => m[0] === h.object)); if (!b || b.fixed) return;
  orbit.enabled = false; canvas.setPointerCapture(e.pointerId);
  const t = b.body.translation(), q = new THREE.Quaternion().copy(b.body.rotation()), local = h.point.clone().multiplyScalar(SC).sub(t).applyQuaternion(q.invert());
  sim.grab = { body: b.body, local, target: h.point.clone(), plane: new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), h.point) };
  sim.paused = false;
}
canvas.addEventListener('pointermove', e => { if (sim?.grab) { pointerRay(e); ray.ray.intersectPlane(sim.grab.plane, sim.grab.target); sim.grab.target.z = Math.max(1, sim.grab.target.z); } });

/* ================= animation ================= */
const bar = $('#timeline');
const hex3 = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const poseOf = o => ({ p: o.position.toArray(), r: [o.rotation.x, o.rotation.y, o.rotation.z], s: o.scale.toArray(), c: hex3(o.userData.color), o: [o.userData.opacity] });
const restOf = o => ({ p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone(), color: o.userData.color, opacity: o.userData.opacity });
function captureRest() { anim.rest = new Map(objects().map(o => [o.userData.id, restOf(o)])); }
function setLook(o, color, opacity) { const u = o.userData; if (u.color === color && u.opacity === opacity) return; u.color = color; u.opacity = opacity; styleMat(o.material, u); }
function sample(keys, t) {
  let i = keys.findIndex(k => k.t > t); if (i === 0) return keys[0]; if (i < 0) return keys[keys.length - 1];
  const a = keys[i - 1], b = keys[i]; let f = (t - a.t) / (b.t - a.t);
  if (b.ease !== 'linear') f = b.ease === 'in' ? f * f : b.ease === 'out' ? 1 - (1 - f) * (1 - f) : f * f * (3 - 2 * f);
  const mix = n => a[n].map((v, j) => v + (b[n][j] - v) * f), out = { p: mix('p'), r: mix('r'), s: mix('s') };
  if (a.c && b.c) { out.c = mix('c'); out.o = mix('o'); } else if (a.c || b.c) { out.c = (a.c || b.c); out.o = (a.o || b.o); }
  return out;
}
function applyAnim() {
  for (const o of objects()) {
    const rest = anim.rest.get(o.userData.id), keys = o.userData.anim;
    if (keys?.length) { const k = sample(keys, anim.t); o.position.fromArray(k.p); o.rotation.set(...k.r); o.scale.fromArray(k.s); if (k.c) setLook(o, '#' + new THREE.Color(k.c[0], k.c[1], k.c[2]).getHexString(), Math.max(.1, Math.min(1, k.o[0]))); else if (rest) setLook(o, rest.color, rest.opacity); }
    else if (rest) { o.position.copy(rest.p); o.quaternion.copy(rest.q); o.scale.copy(rest.s); setLook(o, rest.color, rest.opacity); }
    anim.shown.set(o.userData.id, poseOf(o));
  }
}
const same = (a, b) => ['p', 'r', 's', 'c', 'o'].every(n => a[n].every((v, i) => Math.abs(v - b[n][i]) < 1e-3));
function setKey(o, t, pose, ease) {
  const keys = o.userData.anim ||= [];
  const near = keys.filter(k => k.t <= t).pop() || keys[0];
  if (near) pose.r = pose.r.map((v, i) => v + Math.round((near.r[i] - v) / (Math.PI * 2)) * Math.PI * 2);
  const old = keys.findIndex(k => Math.abs(k.t - t) < .051);
  const key = { t: old >= 0 ? keys[old].t : t, ...pose, ...(ease ? { ease } : {}) };
  if (old >= 0) keys[old] = key; else { keys.push(key); keys.sort((a, b) => a.t - b.t); }
}
function restPose(o) { const r = anim.rest.get(o.userData.id), e = new THREE.Euler().setFromQuaternion(r.q); return { p: r.p.toArray(), r: [e.x, e.y, e.z], s: r.s.toArray(), c: hex3(r.color), o: [r.opacity] }; }
/* called on every change while animating: whatever moved gets a keyframe at the current time */
function recordKeys() {
  let did = false;
  for (const o of objects()) {
    const id = o.userData.id;
    if (!anim.rest.has(id)) { anim.rest.set(id, restOf(o)); anim.shown.set(id, poseOf(o)); continue; }
    const now = poseOf(o), was = anim.shown.get(id);
    if (!was || same(now, was)) continue;
    if (!o.userData.anim?.length && anim.t > .05) setKey(o, 0, restPose(o));
    setKey(o, anim.t, now); anim.shown.set(id, now); did = true;
  }
  if (did) queueMicrotask(renderTimeline);
}
function seek(t) { anim.t = Math.max(0, Math.min(duration, Math.round(t * 100) / 100)); applyAnim(); attach(); renderProps(true); const r = $('#time'); if (r) { r.value = anim.t; $('#clock').textContent = anim.t.toFixed(1) + ' s'; } }
function play(on) { anim.playing = on; anim.last = performance.now(); if (on && anim.t >= duration) anim.t = 0; if (!on) seek(anim.t); else attach(); renderTimeline(); }
function stepAnim(now) {
  if (!anim.playing) return; const dt = Math.min(.1, (now - anim.last) / 1000); anim.last = now; let t = anim.t + dt, stop = false;
  if (t >= duration) { if (anim.loop && !anim.rec) t = 0; else { t = duration; stop = true; } }
  anim.t = t; applyAnim(); const r = $('#time'); if (r) { r.value = t; $('#clock').textContent = t.toFixed(1) + ' s'; }
  if (stop) { play(false); anim.rec?.stop(); }
}
function enterAnim() {
  if (anim.on) return exitAnim();
  if (sim) stopPhysics(); if (mode === 'hole') setMode('translate');
  captureRest(); anim.on = true; anim.t = 0; anim.playing = false; applyAnim(); document.body.classList.add('animating'); bar.hidden = false; renderTimeline(); $('#animbtn').setAttribute('aria-pressed', true);
  hint('Slide to a time, then move, turn or resize a shape. That is it.');
}
function exitAnim() {
  if (!anim.on) return; anim.playing = false; anim.rec?.stop();
  for (const o of objects()) { const r = anim.rest.get(o.userData.id); if (r) { o.position.copy(r.p); o.quaternion.copy(r.q); o.scale.copy(r.s); setLook(o, r.color, r.opacity); } }
  anim.on = false; document.body.classList.remove('animating'); bar.hidden = true; $('#animbtn').setAttribute('aria-pressed', false); attach(); renderProps(); hint('');
}
function preset(name) {
  if (!need()) return; const D = duration;
  for (const o of selection) {
    const base = restPose(o), h = Math.max(15, sizeOf(o).h), at = (dz = 0, turn = 0, k = 1, dx = 0) => ({ p: [base.p[0] + dx, base.p[1], base.p[2] + dz], r: [base.r[0], base.r[1], base.r[2] + turn], s: base.s.map(v => v * k), c: base.c, o: base.o });
    o.userData.anim = [];
    const add = (t, pose, ease) => o.userData.anim.push({ t: t * D, ...pose, ...(ease ? { ease } : {}) });
    if (name === 'spin') { add(0, at()); add(1, at(0, Math.PI * 2), 'linear'); }
    if (name === 'bounce') { add(0, at()); for (let i = 0; i < 3; i++) { add((i + .5) / 3, at(h * 1.5), 'out'); add((i + 1) / 3, at(), 'in'); } }
    if (name === 'float') { add(0, at()); add(.25, at(h * .4)); add(.5, at()); add(.75, at(h * .4)); add(1, at()); }
    if (name === 'grow') { add(0, at(0, 0, .01)); add(.5, at(0, 0, 1.15)); add(.65, at()); }
    if (name === 'slide') { add(0, at(0, 0, 1, -80)); add(.6, at()); }
  }
  anim.shown.clear(); anim.t = 0; applyAnim(); current !== snapshot() && commit(); play(true);
}
function record3s() {
  if (!window.MediaRecorder || !canvas.captureStream) return toast('This browser cannot record video.');
  if (!objects().some(o => o.userData.anim?.length)) return toast('Make something move first.');
  select([]); tip.hidden = true;
  const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 }), parts = [];
  rec.ondataavailable = e => parts.push(e.data);
  rec.onstop = () => { anim.rec = null; const ext = type.includes('mp4') ? 'mp4' : 'webm'; download(new Blob(parts, { type }), fileName() + '.' + ext); toast('Video saved'); };
  anim.rec = rec; anim.t = 0; applyAnim(); rec.start(); play(true); toast('Recording…');
}
function renderTimeline() {
  if (!anim.on) return; bar.textContent = '';
  const keysOf = () => (selection.length ? selection : objects()).flatMap(o => o.userData.anim || []).map(k => k.t);
  const range = el('input', { type: 'range', id: 'time', min: 0, max: duration, step: .05, value: anim.t, 'aria-label': 'Time' });
  range.oninput = () => { if (anim.playing) play(false); seek(+range.value); };
  const ticks = el('div', { class: 'ticks' }, ...[...new Set(keysOf().map(t => Math.round(t * 20) / 20))].filter(t => t <= duration).map(t => el('button', { style: `left:${t / duration * 100}%`, title: `Keyframe at ${t} s`, onclick: () => { play(false); seek(t); } })));
  const dur = el('input', { type: 'number', value: duration, min: 1, max: 60, step: 1, 'aria-label': 'Length in seconds' });
  dur.onchange = () => { const v = Math.max(1, Math.min(60, +dur.value || 4)), k = v / duration; objects().forEach(o => o.userData.anim?.forEach(q => q.t *= k)); duration = v; anim.t = Math.min(anim.t, v); commit(); renderTimeline(); };
  const quick = el('select', { onchange: () => { const v = quick.value; quick.value = ''; if (v) preset(v); } }, ...[['', 'Quick moves…'], ['spin', 'Spin'], ['bounce', 'Bounce'], ['float', 'Float'], ['grow', 'Pop in'], ['slide', 'Slide in']].map(([v, n]) => el('option', { value: v }, n)));
  const loop = el('input', { type: 'checkbox', checked: anim.loop, onchange: () => anim.loop = loop.checked });
  bar.append(el('div', { class: 'track' }, btn(anim.playing ? 'Pause' : 'Play', () => play(!anim.playing), 'primary'), el('div', { class: 'slide' }, ticks, range), el('span', { id: 'clock' }, anim.t.toFixed(1) + ' s')),
    el('div', { class: 'opts' }, quick,
      btn('+ Keyframe', () => { if (!need()) return; play(false); selection.forEach(o => setKey(o, anim.t, poseOf(o))); commit(); renderTimeline(); }, '', 'Remember how the selected shapes look at this time'),
      btn('Delete keyframe', () => { if (!need()) return; selection.forEach(o => o.userData.anim = (o.userData.anim || []).filter(k => Math.abs(k.t - anim.t) > .08)); anim.shown.clear(); applyAnim(); commit(); renderTimeline(); }),
      btn('Clear', () => { (selection.length ? selection : objects()).forEach(o => o.userData.anim = null); anim.shown.clear(); applyAnim(); commit(); renderTimeline(); }),
      el('label', { class: 'check' }, 'Seconds', dur), el('label', { class: 'check' }, loop, 'Loop'), btn('Save video', record3s), btn('Done', exitAnim)));
}

/* ================= pointer ================= */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pointerRay(e) { const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(ndc, camera); }
const hit = () => ray.intersectObjects(objects().filter(o => o.visible), false)[0];
const onPlane = z => ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), new THREE.Vector3());
let press = null;
const measure = { on: false, pts: [], group: new THREE.Group() }; scene.add(measure.group);
function toggleMeasure() { measure.on = !measure.on; measure.pts = []; measure.group.clear(); $('#dist').hidden = true; $('#measure').setAttribute('aria-pressed', measure.on); attach(); hint(measure.on ? 'Click two points to measure between them.' : ''); }
function measureClick() {
  const h = hit(), p = h ? h.point.clone() : onPlane(0); if (!p) return;
  if (h) { const g = h.object.geometry.attributes.position, v = new THREE.Vector3(); let best = 3; for (const i of [h.face.a, h.face.b, h.face.c]) { v.fromBufferAttribute(g, i).applyMatrix4(h.object.matrixWorld); const d = v.distanceTo(h.point); if (d < best) { best = d; p.copy(v); } } }
  if (measure.pts.length === 2) { measure.pts = []; measure.group.clear(); $('#dist').hidden = true; }
  measure.pts.push(p);
  const dot = new THREE.Points(new THREE.BufferGeometry().setFromPoints([p]), new THREE.PointsMaterial({ size: 10, sizeAttenuation: false, color: 0xff3366, depthTest: false })); measure.group.add(dot);
  if (measure.pts.length === 2) {
    measure.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(measure.pts), new THREE.LineBasicMaterial({ color: 0xff3366, depthTest: false })));
    const d = measure.pts[1].clone().sub(measure.pts[0]); $('#dist').hidden = false; $('#dist').textContent = `${round(d.length())} mm  (X ${round(Math.abs(d.x))} · Y ${round(Math.abs(d.y))} · Z ${round(Math.abs(d.z))})`;
  }
}
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0 || !e.isPrimary) return;
  document.activeElement?.blur?.();
  if (sim) return grabStart(e);
  if (anim.playing) play(false);
  if (mode === 'hole' && !measure.on) return holePointerDown(e);
  if (tc.axis && tc.object) return;
  pointerRay(e); const h = !measure.on && hit();
  press = { x: e.clientX, y: e.clientY, obj: h?.object, multi: multiPick || e.shiftKey || e.ctrlKey || e.metaKey, moved: false };
  if (h && !h.object.userData.locked && (!press.multi || (multiPick && selection.includes(h.object)))) {
    orbit.enabled = false; canvas.setPointerCapture(e.pointerId);
    if (!selection.includes(h.object)) select(expand(h.object));
    press.z = h.point.z; press.start = h.point.clone();
    press.list = selection.filter(o => !o.userData.locked).map(o => [o, o.position.clone()]);
  }
});
canvas.addEventListener('pointermove', e => {
  if (mode === 'hole') return holeHoverMove(e);
  if (!press) return;
  if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
  press.moved = true;
  if (!press.list) return;
  pointerRay(e); const p = onPlane(press.z); if (!p || p.distanceTo(press.start) > settings.grid * 5) return;
  const dx = snapV(p.x - press.start.x), dy = snapV(p.y - press.start.y);
  for (const [o, s] of press.list) o.position.set(s.x + dx, s.y + dy, s.z);
  tc.detach(); renderProps(true);
});
const release = e => {
  if (sim) { sim.grab = null; orbit.enabled = true; return; }
  if (holeDrag) return endHole();
  if (mode === 'hole') orbit.enabled = true;
  if (!press) return; const p = press; press = null; orbit.enabled = true;
  if (p.moved) { if (p.list) { attach(); commit(); renderProps(); } return; }
  if (e.type === 'pointercancel') return;
  if (measure.on) { pointerRay(e); measureClick(); return; }
  if (!p.obj) { if (!p.multi) select([]); return; }
  const set = expand(p.obj);
  if (p.multi) select(selection.includes(p.obj) ? selection.filter(x => !set.includes(x)) : [...selection, ...set]); else select(set);
};
canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);

view.addEventListener('dragover', e => { e.preventDefault(); view.classList.add('drop'); });
view.addEventListener('dragleave', () => view.classList.remove('drop'));
view.addEventListener('drop', e => {
  e.preventDefault(); view.classList.remove('drop');
  const kind = e.dataTransfer.getData('text/shape');
  if (kind) { pointerRay(e); addShape(kind, onPlane(0)); } else openFiles(e.dataTransfer.files);
});
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => e.preventDefault());

addEventListener('keydown', e => {
  if (!home.hidden) return;
  if (sim) { if (e.key === 'Escape') stopPhysics(); return; }
  if (e.key === 'F2' && selection.length === 1) { e.preventDefault(); renaming = selection[0].userData.id; return renderList(); }
  if (e.key === ' ' && anim.on) { e.preventDefault(); return play(!anim.playing); }
  if ($('#dialog').open || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range' && document.activeElement.type !== 'checkbox') return;
  const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  const map = c ? { z: e.shiftKey ? redo : undo, y: redo, d: () => mode === 'hole' ? duplicateHole() : duplicate(), c: () => mode === 'hole' ? copyHole() : copy(), x: () => mode === 'hole' ? (copyHole(), removeHole()) : cut(), v: () => mode === 'hole' ? pasteHole() : paste(), a: selectAll, g: e.shiftKey ? ungroup : group, e: () => combine('combine'), s: saveDialog, o: () => $('#file').click() }
    : { delete: () => mode === 'hole' ? removeHole() : remove(), backspace: () => mode === 'hole' ? removeHole() : remove(), escape: () => !menu.hidden ? menu.hidden = true : pasting ? (pasting = false, hint('Click a surface to make a hole. Drag the dots to move or resize it.'), renderProps()) : anim.on ? exitAnim() : mode === 'hole' ? setMode('translate') : select([]), h: startHoles, '+': () => zoomBy(.8), '=': () => zoomBy(.8), '-': () => zoomBy(1.25), v: () => setMode('drag'), m: () => setMode('translate'), r: () => setMode('rotate'), s: () => setMode('scale'), f: dropToFloor, 1: () => fit([0, -1, 0]), 2: () => fit([1, 0, 0]), 3: () => fit([0, -.001, 1]), 0: () => fit([.7, -1, .8]), home: () => fit() };
  if (map[k]) { e.preventDefault(); map[k](); return; }
  const step = (settings.snap || 1) * (e.shiftKey ? 10 : 1), nudge = { arrowleft: [-1, 0, 0], arrowright: [1, 0, 0], arrowup: [0, 1, 0], arrowdown: [0, -1, 0], pageup: [0, 0, 1], pagedown: [0, 0, -1] }[k];
  if (nudge && selection.length) { e.preventDefault(); selection.forEach(o => { if (!o.userData.locked) o.position.add(new THREE.Vector3(...nudge).multiplyScalar(step)); }); attach(); renderProps(); commit(); }
});

/* ================= boot ================= */
function thumbnails() {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true }); r.setSize(112, 112);
  const s = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, 1, 1000);
  s.add(new THREE.HemisphereLight(0xffffff, 0x555566, 1.8)); const l = new THREE.DirectionalLight(0xffffff, 1.5); l.position.set(30, -60, 80); s.add(l);
  Object.entries(SHAPES).forEach(([kind, def], i) => {
    const g = shadeGeo(buildShape(kind)); const flat = ['star', 'heart', 'gear', 'plate'].includes(kind);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: PALETTE[i % 8], roughness: .55, side: THREE.DoubleSide })); s.add(m);
    const R = g.boundingSphere.radius, c = g.boundingSphere.center;
    cam.position.copy(new THREE.Vector3(...(flat ? [.2, -.6, 1] : [.8, -1.2, .8])).normalize().multiplyScalar(R * 3.7)).add(c); cam.lookAt(c);
    r.render(s, cam); s.remove(m); g.dispose();
    const b = el('button', { class: 'shape', draggable: true, title: 'Click to add, or drag onto the grid', onclick: () => addShape(kind) }, el('img', { src: r.domElement.toDataURL(), alt: '', draggable: false }), el('span', {}, def.name));
    b.ondragstart = e => e.dataTransfer.setData('text/shape', kind);
    $('#shapes').append(b);
  });
  r.dispose(); r.forceContextLoss();
}
function closeDrawers() { document.body.classList.remove('show-left', 'show-right'); }

const actions = { multi: toggleMulti, pickall: selectAll, picknone: () => select([]), home: () => showHome(), physics: startPhysics, animate: enterAnim, zoomin: () => zoomBy(.8), zoomout: () => zoomBy(1.25), new: newProject, open: () => $('#file').click(), save: saveDialog, export: exportDialog, undo, redo, help: helpDialog, text: textDialog, draw: () => drawDialog(false), spin: () => drawDialog(true), image: () => $('#imgfile').click(), measure: toggleMeasure, ortho: toggleOrtho,
  theme: () => { settings.dark = !settings.dark; saveSettings(); applyTheme(); objects().forEach(paintEdges); },
  fit: () => fit(), top: () => fit([0, -.001, 1]), front: () => fit([0, -1, 0]), side: () => fit([1, 0, 0]), iso: () => fit([.7, -1, .8]),
  left: () => { document.body.classList.toggle('show-left'); document.body.classList.remove('show-right'); }, right: () => { document.body.classList.toggle('show-right'); document.body.classList.remove('show-left'); } };
document.querySelectorAll('[data-act]').forEach(b => b.onclick = () => actions[b.dataset.act]());
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => b.dataset.mode === 'hole' ? startHoles() : setMode(b.dataset.mode));
$('#file').accept = IMPORT_EXT;
for (const id of ['#file', '#imgfile']) $(id).onchange = e => { openFiles(e.target.files); e.target.value = ''; };
$('#name').onchange = e => { setName(e.target.value.trim() || 'My model'); autosave(); };
addEventListener('pagehide', () => autosave());

(async () => {
  applyTheme(); thumbnails(); resize(); new ResizeObserver(resize).observe(view);
  setMode('translate'); current = snapshot();
  renderer.setAnimationLoop(now => { stepPhysics(now); stepAnim(now); renderer.render(scene, camera); updateHandles(); updateSizeHandles(); });
  await initCSG();
  $('#stopsim').onclick = stopPhysics;
  $('#homefile').accept = IMPORT_EXT;
  $('#homefile').onchange = async e => { const files = [...e.target.files]; e.target.value = ''; if (!files.length) return; await createProject(files[0].name.replace(/\.[^.]+$/, '')); openFiles(files); };
  try { await migrate(); } catch (e) { console.warn(e); }
  renderModels(); renderList(); renderProps(); await showHome();
  window.easy3d = { copyHole, pasteHole, breakPattern, copyAllHoles, pasteAllHoles, setHollow, startPhysics, stopPhysics, enterAnim, exitAnim, seek, preset, play, showHome, createProject, openData, autosave, newFolder, get sim() { return sim; }, get anim() { return anim; }, get folders() { return folders; }, startHoles, removeHole, addShape, select, selectAll, combine, splitApart, mirror, duplicate, undo, redo, serialise, loadProject, exportAs, exportItems, openFiles, importFile, objects, boxOf, fit, makeArray, stats: () => stats(objects().map(worldGeo)), ready: true };
})();
