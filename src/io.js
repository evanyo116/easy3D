import { THREE, soup, polyShape } from './core.js';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';

/* items: [{name, color:'#rrggbb', opacity, metal, rough, geo(world-space soup)}] */
const f = n => +n.toFixed(5);
const esc = s => String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const safe = s => String(s).replace(/[^\w\-]+/g, '_') || 'part';
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
function eachTri(geo, fn) { const a = geo.attributes.position.array; for (let i = 0; i < a.length; i += 9) fn(a.subarray(i, i + 9)); }
function normal(t) {
  const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2], vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(...n) || 1; return n.map(v => v / l);
}
function weld(geo) {
  const a = geo.attributes.position.array, ids = new Map(), v = [], t = [];
  for (let i = 0; i < a.length; i += 3) {
    const k = f(a[i]) + ' ' + f(a[i + 1]) + ' ' + f(a[i + 2]); let id = ids.get(k);
    if (id === undefined) { id = v.length; ids.set(k, id); v.push([f(a[i]), f(a[i + 1]), f(a[i + 2])]); }
    t.push(id);
  }
  const tris = []; for (let i = 0; i < t.length; i += 3) tris.push([t[i], t[i + 1], t[i + 2]]);
  return { v, t: tris };
}
const yUp = geo => geo.clone().rotateX(-Math.PI / 2);
function scene3(items, scale) {
  const s = new THREE.Scene();
  for (const it of items) {
    const g = yUp(it.geo).scale(scale, scale, scale); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: it.color, metalness: it.metal, roughness: it.rough, transparent: it.opacity < 1, opacity: it.opacity }));
    m.name = safe(it.name); m.material.name = 'mat_' + it.color.slice(1); s.add(m);
  }
  s.updateMatrixWorld(true); return s;
}

export const FORMATS = [
  ['stl', 'STL (binary)', '3D printing. Smallest, works everywhere', 'mm'],
  ['stla', 'STL (text)', '3D printing, human-readable', 'mm'],
  ['3mf', '3MF', 'Modern 3D printing, keeps colours', 'mm'],
  ['obj', 'OBJ + MTL (zip)', 'Blender, Maya and most 3D apps', 'any'],
  ['glb', 'GLB', 'Web, games, Windows 3D Viewer', 'm'],
  ['gltf', 'glTF', 'Same as GLB, as readable text', 'm'],
  ['ply', 'PLY', 'Scanning and mesh tools, keeps colours', 'any'],
  ['usdz', 'USDZ', 'View in AR on iPhone and iPad', 'm'],
  ['dae', 'Collada DAE', 'SketchUp and older tools', 'any'],
  ['off', 'OFF', 'Research and geometry tools', 'any'],
  ['amf', 'AMF', 'Older 3D printing format', 'mm'],
  ['wrl', 'VRML (.wrl)', 'Colour 3D printing services', 'any'],
  ['dxf', 'DXF (3D faces)', 'CAD programs', 'any'],
  ['svg', 'SVG top view', 'Flat outline for drawing or laser work', '2d'],
];

export async function exportAs(fmt, items, { scale = 1 } = {}) {
  const S = items.map(it => ({ ...it, geo: it.geo.clone().scale(scale, scale, scale) }));
  const blob = (d, t = 'application/octet-stream') => new Blob([d], { type: t });
  const count = S.reduce((n, i) => n + i.geo.attributes.position.count / 3, 0);
  switch (fmt) {
    case 'stl': {
      const dv = new DataView(new ArrayBuffer(84 + count * 50)); dv.setUint32(80, count, true); let o = 84;
      for (const it of S) eachTri(it.geo, t => { [...normal(t), ...t].forEach(v => { dv.setFloat32(o, v, true); o += 4; }); o += 2; });
      return { ext: 'stl', blob: blob(dv.buffer) };
    }
    case 'stla': {
      let s = '';
      for (const it of S) { s += `solid ${safe(it.name)}\n`; eachTri(it.geo, t => { s += `facet normal ${normal(t).map(f).join(' ')}\n outer loop\n`; for (let k = 0; k < 9; k += 3) s += `  vertex ${f(t[k])} ${f(t[k + 1])} ${f(t[k + 2])}\n`; s += ' endloop\nendfacet\n'; }); s += `endsolid ${safe(it.name)}\n`; }
      return { ext: 'stl', blob: blob(s, 'text/plain') };
    }
    case 'obj': {
      let obj = 'mtllib model.mtl\n', mtl = '', base = 1; const seen = new Set();
      for (const it of S) {
        const { v, t } = weld(yUp(it.geo)), m = 'mat_' + it.color.slice(1) + '_' + Math.round(it.opacity * 100);
        if (!seen.has(m)) { seen.add(m); mtl += `newmtl ${m}\nKd ${rgb(it.color).map(c => f(c / 255)).join(' ')}\nd ${it.opacity}\n`; }
        obj += `o ${safe(it.name)}\nusemtl ${m}\n` + v.map(p => 'v ' + p.join(' ')).join('\n') + '\n' + t.map(x => 'f ' + x.map(i => i + base).join(' ')).join('\n') + '\n';
        base += v.length;
      }
      return { ext: 'zip', blob: blob(zipSync({ 'model.obj': strToU8(obj), 'model.mtl': strToU8(mtl) })) };
    }
    case 'ply': {
      let v = '', faces = '', n = 0;
      for (const it of S) { const w = weld(it.geo), c = rgb(it.color).join(' '); for (const p of w.v) v += p.join(' ') + ' ' + c + '\n'; for (const t of w.t) faces += '3 ' + t.map(i => i + n).join(' ') + '\n'; n += w.v.length; }
      const head = `ply\nformat ascii 1.0\nelement vertex ${n}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face ${count}\nproperty list uchar int vertex_indices\nend_header\n`;
      return { ext: 'ply', blob: blob(head + v + faces, 'text/plain') };
    }
    case 'off': {
      let v = '', faces = '', n = 0;
      for (const it of S) { const w = weld(it.geo), c = rgb(it.color).join(' '); for (const p of w.v) v += p.join(' ') + '\n'; for (const t of w.t) faces += '3 ' + t.map(i => i + n).join(' ') + ' ' + c + '\n'; n += w.v.length; }
      return { ext: 'off', blob: blob(`OFF\n${n} ${count} 0\n${v}${faces}`, 'text/plain') };
    }
    case '3mf': {
      const cols = [...new Set(S.map(i => i.color))];
      let res = `<basematerials id="1">${cols.map(c => `<base name="${c}" displaycolor="${c.toUpperCase()}FF"/>`).join('')}</basematerials>`, build = '';
      S.forEach((it, k) => {
        const { v, t } = weld(it.geo), id = k + 2;
        res += `<object id="${id}" name="${esc(it.name)}" type="model" pid="1" pindex="${cols.indexOf(it.color)}"><mesh><vertices>${v.map(p => `<vertex x="${p[0]}" y="${p[1]}" z="${p[2]}"/>`).join('')}</vertices><triangles>${t.map(x => `<triangle v1="${x[0]}" v2="${x[1]}" v3="${x[2]}"/>`).join('')}</triangles></mesh></object>`;
        build += `<item objectid="${id}"/>`;
      });
      const files = {
        '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
        '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
        '3D/3dmodel.model': `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${res}</resources><build>${build}</build></model>`,
      };
      return { ext: '3mf', blob: blob(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))) };
    }
    case 'amf': {
      let s = '<?xml version="1.0" encoding="UTF-8"?>\n<amf unit="millimeter">\n';
      S.forEach((it, k) => { const { v, t } = weld(it.geo), c = rgb(it.color).map(x => f(x / 255));
        s += `<object id="${k}"><color><r>${c[0]}</r><g>${c[1]}</g><b>${c[2]}</b></color><mesh><vertices>${v.map(p => `<vertex><coordinates><x>${p[0]}</x><y>${p[1]}</y><z>${p[2]}</z></coordinates></vertex>`).join('')}</vertices><volume>${t.map(x => `<triangle><v1>${x[0]}</v1><v2>${x[1]}</v2><v3>${x[2]}</v3></triangle>`).join('')}</volume></mesh></object>\n`; });
      return { ext: 'amf', blob: blob(s + '</amf>\n', 'text/xml') };
    }
    case 'wrl': {
      let s = '#VRML V2.0 utf8\n';
      for (const it of S) { const { v, t } = weld(yUp(it.geo)); s += `Shape { appearance Appearance { material Material { diffuseColor ${rgb(it.color).map(x => f(x / 255)).join(' ')} transparency ${f(1 - it.opacity)} } } geometry IndexedFaceSet { coord Coordinate { point [ ${v.map(p => p.join(' ')).join(', ')} ] } coordIndex [ ${t.map(x => x.join(', ') + ', -1').join(', ')} ] } }\n`; }
      return { ext: 'wrl', blob: blob(s, 'model/vrml') };
    }
    case 'dae': {
      let fx = '', mats = '', geos = '', nodes = '';
      S.forEach((it, k) => {
        const { v, t } = weld(it.geo), c = rgb(it.color).map(x => f(x / 255)).join(' ');
        fx += `<effect id="e${k}"><profile_COMMON><technique sid="c"><lambert><diffuse><color>${c} ${it.opacity}</color></diffuse></lambert></technique></profile_COMMON></effect>`;
        mats += `<material id="m${k}"><instance_effect url="#e${k}"/></material>`;
        geos += `<geometry id="g${k}" name="${esc(it.name)}"><mesh><source id="g${k}p"><float_array id="g${k}a" count="${v.length * 3}">${v.map(p => p.join(' ')).join(' ')}</float_array><technique_common><accessor source="#g${k}a" count="${v.length}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source><vertices id="g${k}v"><input semantic="POSITION" source="#g${k}p"/></vertices><triangles material="s" count="${t.length}"><input semantic="VERTEX" source="#g${k}v" offset="0"/><p>${t.map(x => x.join(' ')).join(' ')}</p></triangles></mesh></geometry>`;
        nodes += `<node name="${esc(it.name)}"><instance_geometry url="#g${k}"><bind_material><technique_common><instance_material symbol="s" target="#m${k}"/></technique_common></bind_material></instance_geometry></node>`;
      });
      return { ext: 'dae', blob: blob(`<?xml version="1.0" encoding="utf-8"?><COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><unit name="millimeter" meter="0.001"/><up_axis>Z_UP</up_axis></asset><library_effects>${fx}</library_effects><library_materials>${mats}</library_materials><library_geometries>${geos}</library_geometries><library_visual_scenes><visual_scene id="s">${nodes}</visual_scene></library_visual_scenes><scene><instance_visual_scene url="#s"/></scene></COLLADA>`, 'text/xml') };
    }
    case 'dxf': {
      let s = '0\nSECTION\n2\nENTITIES\n';
      for (const it of S) eachTri(it.geo, t => { s += `0\n3DFACE\n8\n${safe(it.name)}\n`; [0, 1, 2, 2].forEach((p, c) => { s += `${10 + c}\n${f(t[p * 3])}\n${20 + c}\n${f(t[p * 3 + 1])}\n${30 + c}\n${f(t[p * 3 + 2])}\n`; }); });
      return { ext: 'dxf', blob: blob(s + '0\nENDSEC\n0\nEOF\n', 'application/dxf') };
    }
    case 'svg': {
      const box = new THREE.Box3(); S.forEach(i => { i.geo.computeBoundingBox(); box.union(i.geo.boundingBox); });
      const w = box.max.x - box.min.x, h = box.max.y - box.min.y; let body = '';
      for (const it of [...S].sort((a, b) => a.geo.boundingBox.max.z - b.geo.boundingBox.max.z)) {
        let d = ''; eachTri(it.geo, t => { if (normal(t)[2] > 1e-4) d += `M${f(t[0] - box.min.x)} ${f(box.max.y - t[1])}L${f(t[3] - box.min.x)} ${f(box.max.y - t[4])}L${f(t[6] - box.min.x)} ${f(box.max.y - t[7])}Z`; });
        body += `<path d="${d}" fill="${it.color}" stroke="${it.color}" stroke-width="0.02"/>`;
      }
      return { ext: 'svg', blob: blob(`<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}mm" height="${f(h)}mm" viewBox="0 0 ${f(w)} ${f(h)}">${body}</svg>`, 'image/svg+xml') };
    }
    case 'glb': case 'gltf': {
      // glTF units are metres
      const r = await new GLTFExporter().parseAsync(scene3(items, scale / 1000), { binary: fmt === 'glb' });
      return { ext: fmt, blob: blob(fmt === 'glb' ? r : JSON.stringify(r)) };
    }
    case 'usdz': {
      const r = await new USDZExporter().parseAsync(scene3(items, scale / 1000));
      return { ext: 'usdz', blob: blob(r, 'model/vnd.usdz+zip') };
    }
  }
  throw new Error('Unknown format');
}

/* ---------- import: returns [{name, geo (Z-up world soup), color, opacity}] ---------- */
function collect(root, zUp, scale, fallbackName) {
  root.updateMatrixWorld(true); const out = [];
  root.traverse(o => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const inst = o.isInstancedMesh ? Array.from({ length: o.count }, (_, i) => { const m = new THREE.Matrix4(); o.getMatrixAt(i, m); return m.premultiply(o.matrixWorld); }) : [o.matrixWorld];
    for (const mw of inst) {
      let g = new THREE.BufferGeometry(); g.setAttribute('position', o.geometry.attributes.position.clone()); if (o.geometry.index) g.setIndex(o.geometry.index.clone());
      g = soup(g); g.applyMatrix4(mw); if (mw.determinant() < 0) flip(g);
      if (!zUp) g.rotateX(Math.PI / 2); g.scale(scale, scale, scale);
      const m = mats[0];
      if (g.attributes.position.count) out.push({ name: o.name || fallbackName, geo: g, color: m?.color ? '#' + m.color.getHexString() : null, opacity: m?.opacity ?? 1 });
    }
  });
  return out;
}
export function flip(g) {
  const a = g.attributes.position.array;
  for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) { const t = a[i + 3 + k]; a[i + 3 + k] = a[i + 6 + k]; a[i + 6 + k] = t; }
}
const one = (geometry, name) => Object.assign(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x4f8ff7 })), { name });

function parseOFF(text) {
  const tk = text.replace(/#.*$/gm, '').trim().split(/\n+/).map(l => l.trim().split(/\s+/)).filter(l => l[0]);
  let head = tk.shift(); if (/OFF$/i.test(head[0])) head = head.length > 1 ? head.slice(1) : tk.shift();
  const [nv, nf] = head.map(Number), v = tk.slice(0, nv).map(l => l.slice(0, 3).map(Number)), pos = [];
  for (const l of tk.slice(nv, nv + nf)) { const n = +l[0]; for (let i = 2; i < n; i++) for (const k of [1, i, i + 1]) pos.push(...v[+l[k]]); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
}
function parseDXF(text) {
  const l = text.split(/\r?\n/), pos = []; let cur = null;
  const flush = () => { if (cur && cur[10] !== undefined) { const p = i => [cur[10 + i] || 0, cur[20 + i] || 0, cur[30 + i] || 0]; const [a, b, c, d] = [0, 1, 2, 3].map(p); pos.push(...a, ...b, ...c); if (d.join() !== c.join()) pos.push(...a, ...c, ...d); } cur = null; };
  for (let i = 0; i + 1 < l.length; i += 2) { const code = +l[i].trim(), val = l[i + 1].trim(); if (code === 0) { flush(); if (val === '3DFACE') cur = {}; } else if (cur && code >= 10 && code < 40) cur[code] = parseFloat(val); }
  flush();
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
}
function parseAMF(buf) {
  let u8 = new Uint8Array(buf); if (u8[0] === 0x50 && u8[1] === 0x4b) u8 = Object.values(unzipSync(u8))[0];
  const doc = new DOMParser().parseFromString(strFromU8(u8), 'text/xml'), out = new THREE.Group();
  const unit = { inch: 25.4, meter: 1000, feet: 304.8, micron: .001 }[doc.documentElement.getAttribute('unit')] || 1;
  for (const o of doc.querySelectorAll('object')) {
    const v = [...o.querySelectorAll('vertex coordinates')].map(c => ['x', 'y', 'z'].map(a => +c.querySelector(a).textContent * unit)), pos = [];
    for (const t of o.querySelectorAll('triangle')) for (const a of ['v1', 'v2', 'v3']) pos.push(...v[+t.querySelector(a).textContent]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.add(one(g, 'AMF part'));
  }
  return out;
}
export const IMPORT_EXT = '.e3d,.json,.stl,.obj,.mtl,.ply,.glb,.gltf,.bin,.3mf,.fbx,.dae,.off,.dxf,.amf,.svg,.zip,.png,.jpg,.jpeg,.webp,.gif,.bmp';

/* files: Map name -> File, main: File */
export async function importFile(main, siblings) {
  const name = main.name.replace(/\.[^.]+$/, ''), ext = main.name.split('.').pop().toLowerCase();
  const urls = [], manager = new THREE.LoadingManager();
  manager.setURLModifier(u => { if (/^(data|blob):/.test(u)) return u; const s = siblings.get(decodeURIComponent(u.split(/[\\/]/).pop()).toLowerCase()); if (!s) return 'data:,'; const b = URL.createObjectURL(s); urls.push(b); return b; });
  const buf = await main.arrayBuffer(), text = () => new TextDecoder().decode(buf);
  switch (ext) {
    case 'stl': return collect(one(new STLLoader().parse(buf), name), true, 1, name);
    case 'ply': { const g = new PLYLoader().parse(buf); if (!g.index && !/element face/.test(text().slice(0, 2000))) throw new Error('That PLY is a point cloud with no faces.'); return collect(one(g, name), true, 1, name); }
    case 'obj': {
      const t = text(), loader = new OBJLoader(manager);
      const lib = t.match(/^mtllib\s+(.+)$/m), mf = lib && siblings.get(lib[1].trim().split(/[\\/]/).pop().toLowerCase());
      if (mf) { const m = new MTLLoader(manager).parse(await mf.text(), ''); m.preload(); loader.setMaterials(m); }
      const root = loader.parse(t); if (!mf) root.traverse(o => { if (o.material) o.material = new THREE.MeshStandardMaterial({ color: 0x4f8ff7 }); });
      return collect(root, false, 1, name);
    }
    case 'glb': case 'gltf': { const r = await new GLTFLoader(manager).parseAsync(ext === 'glb' ? buf : text(), ''); return collect(r.scene, false, 1000, name); }
    case '3mf': return collect(new ThreeMFLoader(manager).parse(buf), true, 1, name);
    case 'fbx': return collect(new FBXLoader(manager).parse(buf, ''), false, 1, name);
    case 'dae': {
      const r = new ColladaLoader(manager).parse(text(), '');
      const meter = +(text().match(/<unit[^>]*meter="([\d.eE+-]+)"/)?.[1] ?? 1);
      // the loader has already turned the scene Y-up
      r.scene.scale.set(1, 1, 1); return collect(r.scene, false, meter * 1000, name);
    }
    case 'off': return collect(one(parseOFF(text()), name), true, 1, name);
    case 'dxf': return collect(one(parseDXF(text()), name), true, 1, name);
    case 'amf': return collect(parseAMF(buf), true, 1, name);
    case 'svg': {
      const data = new SVGLoader().parse(text()), out = [];
      for (const path of data.paths) {
        if (path.userData?.style?.fill === 'none') continue;
        const shapes = SVGLoader.createShapes(path); if (!shapes.length) continue;
        const g = soup(new THREE.ExtrudeGeometry(shapes, { depth: 1, bevelEnabled: false, curveSegments: 12 }));
        g.scale(1, -1, 1); flip(g);
        out.push({ name, geo: g, color: '#' + path.color.getHexString(), opacity: 1 });
      }
      if (!out.length) throw new Error('No filled shapes in that SVG.');
      const box = new THREE.Box3(); out.forEach(o => { o.geo.computeBoundingBox(); box.union(o.geo.boundingBox); });
      const k = 60 / Math.max(box.max.x - box.min.x, box.max.y - box.min.y);
      out.forEach((o, i) => o.geo.scale(k, k, 4 + i * .01));
      return out;
    }
    case 'zip': {
      const entries = unzipSync(new Uint8Array(buf)), sib = new Map(siblings), mains = [];
      for (const [p, d] of Object.entries(entries)) { const n = p.split('/').pop(); if (!n) continue; const file = new File([d], n); sib.set(n.toLowerCase(), file); if (/\.(obj|stl|gltf|glb|fbx|dae|ply|3mf|off|amf|dxf)$/i.test(n)) mains.push(file); }
      if (!mains.length) throw new Error('No 3D files inside that zip.');
      return (await Promise.all(mains.map(m => importFile(m, sib)))).flat();
    }
  }
  throw new Error('.' + ext + ' files are not supported.');
}
