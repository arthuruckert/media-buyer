/*
 * 3D avatar of Arthur Rückert (ES module, three.js r164, no build step).
 *
 * The body is "BONECO" by DAPENHA (CC BY 4.0, https://sketchfab.com/3d-models/boneco-2dd8e66fe41f4a5090a35cdb320b89bf),
 * processed into assets/models/arthur.glb (see assets/models/README.md). The model has no skeleton, no UVs and
 * no textures, so this file reshapes it at runtime into Arthur's slim, athletic build (a flat belly, a V from the
 * shoulders, leaner arms) and dresses it: vertex paint (skin, tee, hair, brows), sleeves with hems, a
 * loose lower tee and a crew-neck rib for the tee, light-wash jeans with a belt, white low-top sneakers and socks
 * (in place of the model's shorts and boots; the denim and leather are drawn on canvases), a fitted cap, curls,
 * soft-square clear glasses and a mouth. The neck turn and the seated pose (hips, knees, shoulders, elbows) are done in the
 * vertex shader from per-vertex joint weights.
 * The "What I do" desk (desk, monitor, keyboard, mouse, mug, chair) is built here from boxes and cylinders; the
 * monitor shows the site's own dashboard screenshot as a texture.
 * Public API: window.ArthurAvatar (also the default export).
 */
import * as THREE from '../vendor/three/build/three.module.min.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../vendor/three/examples/jsm/libs/meshopt_decoder.module.js';

const MODEL_URL = new URL('../assets/models/arthur.glb', import.meta.url);
/* The same model without EXT_meshopt_compression, for pages where WebAssembly is off (a strict Content Security
   Policy in a sandboxed preview, iOS Lockdown Mode): larger, but it needs no decoder. */
const MODEL_URL_PLAIN = new URL('../assets/models/arthur-plain.glb', import.meta.url);
/* Monitor picture when the desk stage has no <img> of its own. */
const SCREEN_URL = new URL('../assets/home/ua-dashboard-ytd.webp', import.meta.url);
const SHOTS = ['hero', 'about', 'desk', 'away'];
const LOAD_TIMEOUT = 12000;

/* The decoder starts compiling its WebAssembly as soon as it is imported. Where that is forbidden the promise
   rejects; mount() handles it by loading the plain model, so it must not surface as an unhandled rejection. */
if (MeshoptDecoder.ready) MeshoptDecoder.ready.catch(() => {});

/* Colours (sRGB). */
const C = {
  skin: 0xe8b090, tee: 0x111318, collar: 0x15181f, cap: 0x0b0d12, seam: 0x1f2430, brimUnder: 0x12151c,
  hair: 0x1b130e, brow: 0x2b1b12, eye: 0x1a1210,
  rim: 0xc2c9d1, lens: 0xeef4fa, mouth: 0x45090e, mouthIn: 0x7d2229,
};

/* Landmarks of the processed model, in model units (crown at y 0.753, soles at y -0.633, face towards +z). */
const K = {
  pivot: [0, 0.383, -0.004],      // neck joint used by the shader turn and the head group
  neck: [0.372, 0.4, 0.085, 0.115], // blend from y0 to y1; |x| fade-out for the shoulders
  neckline: 0.3715,               // where the tee meets the neck
  headC: [0, 0.565, -0.004],      // centre used to cast rays onto the skull
  chin: [0, 0.392, 0.104],
  capFront: 0.664, capBack: 0.592,
  nape: 0.418,                    // the hairline at the back of the head, where the skull turns into the neck
  mouthY: 0.452, mouthW: 0.046,
  hemY: 0.19,                     // sleeve length, measured on the arm centre line
};

/* Framing (fractions of the viewport or of the still's box). */
const FRAME = {
  fov: 22,
  heroHead: 0.52, heroCentre: 0.32,             // cap-top-to-chin height and its middle, in still-box heights
  aboutHead: 0.58, aboutHeadMaxW: 0.55, aboutX: 0.26, aboutY: 0.5, aboutYaw: 0.3, // MaxW: of the width, keeps him off the text on upright screens
  aboutHeadM: 0.4, aboutXM: 0.5, aboutYM: 0.3, aboutYawM: 0.08,
  awayLift: 0.2, mobileMax: 860,
};

/* Joints for the seated pose, left side (x > 0, the avatar's left); the right side mirrors x. */
const J = {
  shoulder: [0.168, 0.29, -0.004], elbow: [0.276, 0.074, 0.002],
  hip: [0, -0.105, 0.004], knee: [0, -0.312, 0.004],
};

/* The desk shot: camera azimuth (0 = facing him, + = his left), elevation, and the seated typing pose.
   arm = [shoulder forward, shoulder in, shoulder twist, elbow bend], twist = forearm turn, legs = [hip, knee]. */
const DESK = {
  az: 1.62, el: 0.36, fill: 0.97, monitorTurn: 0.85, rise: 1.25,
  arm: [-0.42, -0.2, -0.32, -1.2], twist: -1.0, legs: [-1.5, 1.42],
  neckMax: 1.1, glanceEvery: [5200, 9000], glanceFor: 1300,
};

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const DEG = Math.PI / 180;

/* Small deterministic random source so the curls land in the same place on every visit. */
function rand(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const headAngle = (x, z) => Math.atan2(x, z - K.headC[2]); // 0 = front, ±π = back
const capEdgeY = (a) => K.capBack + (K.capFront - K.capBack) * (0.5 + 0.5 * Math.cos(a));
/* Lower edge of the hair, continuous around the head: none on the forehead, sideburns, over the ear, down behind
   the ear, then round the back of the head to a clean nape line where the skull turns into the neck. */
function hairBottom(a) {
  const d = Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) / DEG;
  if (d < 42) return capEdgeY(a) - 0.004;
  if (d < 66) return lerp(capEdgeY(a) - 0.01, 0.567, sstep(42, 66, d));
  if (d < 114) return lerp(lerp(0.567, 0.619, sstep(66, 77, d)), 0.52, sstep(102, 114, d));
  const t = clamp((d - 114) / 66);
  return lerp(0.52, K.nape, 1 - (1 - t) * (1 - t));
}

/* ------------------------------------------------------------------ geometry helpers */

/* Copies a loaded mesh into plain Float32 model-space attributes (dequantised, world matrix baked in). */
function bake(mesh) {
  const g = mesh.geometry, m = mesh.matrixWorld, nm = new THREE.Matrix3().getNormalMatrix(m);
  const p = g.attributes.position, n = g.attributes.normal, count = p.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(m); pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    if (n) { v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); nor[i * 3] = v.x; nor[i * 3 + 1] = v.y; nor[i * 3 + 2] = v.z; }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (g.index) out.setIndex(new THREE.BufferAttribute(g.index.array.slice(), 1));
  if (n) out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); else out.computeVertexNormals();
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}

/* Names come from the processing script; bounds are the fallback if a name is missing. */
function identify(list) {
  const parts = {};
  const top = Math.max(...list.map((e) => e.geo.boundingBox.max.y));
  const bottom = Math.min(...list.map((e) => e.geo.boundingBox.min.y));
  const H = top - bottom, f = (v) => (v - bottom) / H;
  for (const e of list) {
    let name = /head_arms|face_details|eyes|torso_hands|shorts|hem_front|hem_back|boots/.exec(e.name || '')?.[0];
    if (!name) {
      const b = e.geo.boundingBox, w = b.max.x - b.min.x, h = b.max.y - b.min.y;
      if (f(b.max.y) > 0.99) name = 'head_arms';
      else if (f(b.min.y) > 0.8 && h / H < 0.1) name = 'eyes';
      else if (f(b.max.y) < 0.25) name = 'boots';
      else if (w / H > 0.5) name = 'torso_hands';
      else if (f(b.max.y) > 0.85) name = 'face_details';
      else if (h / H > 0.2) name = 'shorts';
      else name = (b.min.z + b.max.z) / 2 > 0 ? 'hem_front' : 'hem_back';
    }
    parts[name] = e.geo;
  }
  for (const need of ['head_arms', 'face_details', 'eyes', 'torso_hands']) {
    if (!parts[need]) throw new Error('model part missing: ' + need);
  }
  return parts;
}

/* Ray casting against a triangle soup, bucketed in horizontal slabs (most of our rays are horizontal). */
class Surface {
  constructor() { this.chunks = []; }
  add(geo, keep) {
    const p = geo.attributes.position.array, idx = geo.index ? geo.index.array : null;
    const n = idx ? idx.length : p.length / 3, out = [];
    for (let i = 0; i < n; i += 3) {
      const a = (idx ? idx[i] : i) * 3, b = (idx ? idx[i + 1] : i + 1) * 3, c = (idx ? idx[i + 2] : i + 2) * 3;
      const cx = (p[a] + p[b] + p[c]) / 3, cy = (p[a + 1] + p[b + 1] + p[c + 1]) / 3, cz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
      if (keep(cx, cy, cz)) out.push(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]);
    }
    this.chunks.push(out);
    return this;
  }
  build(slabs = 32) {
    const T = this.T = Float32Array.from(this.chunks.flat()); this.chunks = null;
    const n = T.length / 9; let lo = Infinity, hi = -Infinity;
    for (let i = 1; i < T.length; i += 3) { lo = Math.min(lo, T[i]); hi = Math.max(hi, T[i]); }
    this.lo = lo; this.k = slabs / (hi - lo + 1e-6); this.slabs = Array.from({ length: slabs }, () => []);
    for (let t = 0; t < n; t++) {
      const y0 = Math.min(T[t * 9 + 1], T[t * 9 + 4], T[t * 9 + 7]), y1 = Math.max(T[t * 9 + 1], T[t * 9 + 4], T[t * 9 + 7]);
      for (let s = this.slab(y0); s <= this.slab(y1); s++) this.slabs[s].push(t);
    }
    this.seen = new Uint32Array(n); this.stamp = 0;
    return this;
  }
  slab(y) { return clamp(Math.floor((y - this.lo) * this.k), 0, this.slabs.length - 1); }
  /* Nearest hit along o + t*d (d normalised), t in (0, maxT]. Returns point and a normal facing the ray origin. */
  cast(ox, oy, oz, dx, dy, dz, maxT = 1) {
    const T = this.T, seen = this.seen, stamp = ++this.stamp;
    let best = maxT, hit = -1;
    const s0 = this.slab(Math.min(oy, oy + dy * maxT)), s1 = this.slab(Math.max(oy, oy + dy * maxT));
    for (let s = s0; s <= s1; s++) {
      for (const t of this.slabs[s]) {
        if (seen[t] === stamp) continue;
        seen[t] = stamp;
        const i = t * 9;
        const e1x = T[i + 3] - T[i], e1y = T[i + 4] - T[i + 1], e1z = T[i + 5] - T[i + 2];
        const e2x = T[i + 6] - T[i], e2y = T[i + 7] - T[i + 1], e2z = T[i + 8] - T[i + 2];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det, sx = ox - T[i], sy = oy - T[i + 1], sz = oz - T[i + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (d > 1e-6 && d < best) { best = d; hit = t; }
      }
    }
    if (hit < 0) return null;
    const i = hit * 9;
    const e1 = new THREE.Vector3(T[i + 3] - T[i], T[i + 4] - T[i + 1], T[i + 5] - T[i + 2]);
    const nrm = new THREE.Vector3(T[i + 6] - T[i], T[i + 7] - T[i + 1], T[i + 8] - T[i + 2]).cross(e1).normalize();
    if (nrm.x * dx + nrm.y * dy + nrm.z * dz > 0) nrm.negate();
    return { t: best, p: new THREE.Vector3(ox + dx * best, oy + dy * best, oz + dz * best), n: nrm };
  }
  /* Horizontal ray from outside towards the vertical axis through `centre`, at height y and head angle a. */
  radial(y, a, centre = K.headC, reach = 0.5) {
    const sx = Math.sin(a), sz = Math.cos(a);
    return this.cast(centre[0] + sx * reach, y, centre[2] + sz * reach, -sx, 0, -sz, reach);
  }
}

/* Merges indexed geometries (position + normal), painting each one with a flat colour (null keeps its own). */
function merge(items) {
  let nv = 0, ni = 0;
  for (const [g] of items) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
  const index = new Uint32Array(ni), c = new THREE.Color();
  let ov = 0, oi = 0;
  for (const [g, hex = 0xffffff] of items) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, ov * 3); nor.set(g.attributes.normal.array, ov * 3);
    if (hex === null && g.attributes.color) col.set(g.attributes.color.array, ov * 3);
    else {
      c.set(hex ?? 0xffffff);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], (ov + i) * 3);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) index[oi + i] = g.index.array[i] + ov;
    else for (let i = 0; i < n; i++) index[oi + i] = ov + i;
    oi += g.index ? g.index.count : n; ov += n;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingSphere();
  return out;
}

/* Puts the tee triangles first (group 0) so the shirt gets the fabric material and the rest keeps the paint. */
const TEE = new THREE.Color(C.tee);
function splitTee(geo) {
  const col = geo.attributes.color.array, idx = geo.index.array, tee = [], rest = [];
  const isTee = (i) => Math.abs(col[i * 3] - TEE.r) + Math.abs(col[i * 3 + 1] - TEE.g) + Math.abs(col[i * 3 + 2] - TEE.b) < 1e-4;
  for (let t = 0; t < idx.length; t += 3) {
    (isTee(idx[t]) && isTee(idx[t + 1]) && isTee(idx[t + 2]) ? tee : rest).push(idx[t], idx[t + 1], idx[t + 2]);
  }
  geo.setIndex(tee.concat(rest));
  geo.clearGroups();
  geo.addGroup(0, tee.length, 0);
  geo.addGroup(tee.length, rest.length, 1);
  return geo;
}

/* Drops the triangles whose three corners all pass `drop` (parts the outfit covers). */
function cull(geo, drop) {
  const p = geo.attributes.position.array, idx = geo.index.array, keep = [];
  const gone = (i) => drop(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
  for (let t = 0; t < idx.length; t += 3) if (!(gone(idx[t]) && gone(idx[t + 1]) && gone(idx[t + 2]))) keep.push(idx[t], idx[t + 1], idx[t + 2]);
  geo.setIndex(keep);
  return geo;
}

function paint(geo, colourAt) {
  const p = geo.attributes.position.array, col = new Float32Array(p.length), c = new THREE.Color();
  for (let i = 0; i < p.length; i += 3) {
    c.set(colourAt(p[i], p[i + 1], p[i + 2]));
    col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/* ------------------------------------------------------------------ the build */

/* The model is a chunky cartoon (a barrel torso, a round belly, thick arms); Arthur is slim and lightly muscular.
   Before anything is measured from it, the body is reshaped: a flat belly, a narrower waist under a fuller chest
   (a V from the shoulders), rounder deltoids, and leaner arms with a hint of biceps and forearm. The head, neck,
   hands and the joints of the seated pose stay where they are; the tee, sleeves and collar are built on the new body.
   trunk: by height, [width, front, back] as scales around the centre line (z = BUILD.z0), plus the pecs.
   arm: along each arm from the shoulder (s, see armFrame), a scale of the section round the arm's axis; the
   deltoid, biceps and forearm add to it on their side of the arm (out, front, out-front). */
const BUILD = {
  z0: -0.004,
  trunk: keyframes([
    [0.36, 1, 1, 1], [0.32, 1.03, 1.03, 1.04], [0.28, 1.1, 1.08, 1.1], [0.24, 1.15, 1.1, 1.09], [0.2, 1.12, 1.065, 1.03],
    [0.16, 1.01, 0.99, 0.94], [0.12, 0.875, 0.9, 0.855], [0.08, 0.785, 0.798, 0.8], [0.04, 0.728, 0.706, 0.79],
    [0, 0.723, 0.681, 0.805], [-0.1, 0.77, 0.74, 0.86],
  ]),
  pec: [0.07, 0.255, 0.12],              // |x|, height, push (a fraction of the depth)
  arm: keyframes([[0.03, 1.06], [-0.02, 1.1], [-0.08, 1.08], [-0.14, 1.03], [-0.2, 0.97], [-0.26, 0.92], [-0.31, 0.89], [-0.35, 1]]),
  deltoid: [0.005, 0.05, 0.2], biceps: [0.11, 0.05, 0.09], forearm: [0.22, 0.05, 0.05],   // s, spread, swell
};

function trunkField(x, y, z, out) {
  const [kx, kf, kb] = BUILD.trunk(y), dz = z - BUILD.z0, [px, py, pk] = BUILD.pec;
  const pec = pk * gauss(Math.abs(x) - px, 0.05) * gauss(y - py, 0.035) * sstep(0.34, 0.3, y) * sstep(0.135, 0.085, Math.abs(x));
  out[0] = x * kx; out[1] = y; out[2] = BUILD.z0 + dz * lerp(kb, kf * (1 + pec), sstep(-0.02, 0.02, dz));
  return out;
}

/* The arm's own frame: s along the axis, e1 outwards, e2 forwards. */
function armBasis(f, side) {
  const e2 = new THREE.Vector3(0, 0, 1).addScaledVector(f.axis, -f.axis.z).normalize();
  const e1 = new THREE.Vector3(side, 0, 0).addScaledVector(f.axis, -f.axis.x * side).addScaledVector(e2, -e2.x * side).normalize();
  return { o: f.origin, a: f.axis, e1, e2 };
}
const _ad = new THREE.Vector3();
function armField(B, x, y, z, out) {
  const d = _ad.set(x - B.o.x, y - B.o.y, z - B.o.z), s = d.dot(B.a);
  const u = d.dot(B.e1), v = d.dot(B.e2), r = Math.hypot(u, v) || 1, c = u / r, sn = v / r;
  const [ds, dw, dk] = BUILD.deltoid, [bs, bw, bk] = BUILD.biceps, [fs, fw, fk] = BUILD.forearm;
  const k = BUILD.arm(-s)[0] + dk * gauss(s - ds, dw) * Math.max(0, c)
    + bk * gauss(s - bs, bw) * Math.max(0, sn) ** 2 + fk * gauss(s - fs, fw) * Math.max(0, (c + sn) * Math.SQRT1_2) ** 2;
  const w = armWeight(B, x, y, z) * (k - 1);   // the radial change
  out[0] = x + (u * B.e1.x + v * B.e2.x) * w; out[1] = y + (u * B.e1.y + v * B.e2.y) * w; out[2] = z + (u * B.e1.z + v * B.e2.z) * w;
  return out;
}
/* 1 on the arm, 0 on the shoulders and the chest under the collar */
const armWeight = (B, x, y, z) => sstep(-0.07, -0.02, (x - B.o.x) * B.a.x + (y - B.o.y) * B.a.y + (z - B.o.z) * B.a.z) * sstep(0.12, 0.16, Math.abs(x));

/* Moves the vertices by `field` (in place) and turns the normals with it (the inverse transpose of the field's
   Jacobian, from finite differences), so the shading and the creases of the model are kept. */
function deform(geo, field) {
  const p = geo.attributes.position.array, n = geo.attributes.normal.array, h = 4e-4, q = [0, 0, 0], a = [0, 0, 0];
  const J = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], nn = new THREE.Vector3(), t = new THREE.Vector3();
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    field(x, y, z, q);
    if (q[0] === x && q[1] === y && q[2] === z) continue;
    for (let c = 0; c < 3; c++) {
      field(x + (c === 0 ? h : 0), y + (c === 1 ? h : 0), z + (c === 2 ? h : 0), a);
      J[c].set(a[0] - q[0], a[1] - q[1], a[2] - q[2]);
    }
    nn.copy(t.crossVectors(J[1], J[2])).multiplyScalar(n[i]);
    nn.addScaledVector(t.crossVectors(J[2], J[0]), n[i + 1]).addScaledVector(t.crossVectors(J[0], J[1]), n[i + 2]).normalize();
    p[i] = q[0]; p[i + 1] = q[1]; p[i + 2] = q[2];
    n[i] = nn.x; n[i + 1] = nn.y; n[i + 2] = nn.z;
  }
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  return geo;
}

function reshape(P) {
  const B = [armBasis(armFrame(P.head_arms, -1), -1), armBasis(armFrame(P.head_arms, 1), 1)], tmp = [0, 0, 0];
  deform(P.torso_hands, (x, y, z, out) => {
    if (Math.abs(x) > 0.19 && y < 0.03) return armField(B[x < 0 ? 0 : 1], x, y, z, out);     // the hands (the wrist)
    return trunkField(x, y, z, out);
  });
  deform(P.head_arms, (x, y, z, out) => {
    if (y > 0.385) { out[0] = x; out[1] = y; out[2] = z; return out; }                        // head and neck
    const b = B[x < 0 ? 0 : 1], m = 1 - armWeight(b, x, y, z);
    trunkField(x, y, z, tmp);
    return armField(b, lerp(x, tmp[0], m), y, lerp(z, tmp[2], m), out);
  });
}

/* ------------------------------------------------------------------ the tee */

/* Upper-arm axis per side, used for the sleeve hem (a plane across the arm, so the hem is straight). */
function armFrame(geo, side) {
  const p = geo.attributes.position.array;
  const avg = (y0, y1) => {
    const v = new THREE.Vector3(); let n = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i] * side > 0.19 && p[i + 1] >= y0 && p[i + 1] <= y1) { v.x += p[i]; v.y += p[i + 1]; v.z += p[i + 2]; n++; }
    }
    return v.multiplyScalar(1 / Math.max(n, 1));
  };
  const top = avg(0.22, 0.3), low = avg(-0.06, 0.02), hem = avg(K.hemY - 0.02, K.hemY + 0.02);
  const axis = low.clone().sub(top).normalize();
  return { origin: top, axis, hem: hem.sub(top).dot(axis) };
}
/* Signed distance along the arm from the hem (negative = covered by the sleeve). */
const armS = (arms, x, y, z) => {
  const f = x < 0 ? arms[0] : arms[1];
  return (x - f.origin.x) * f.axis.x + (y - f.origin.y) * f.axis.y + (z - f.origin.z) * f.axis.z - f.hem;
};

/* Short sleeves: a copy of the shoulder and upper-arm triangles, cut flat at the hem and pushed out a little. */
function buildSleeves(geo, arms) {
  const p = geo.attributes.position.array, n = geo.attributes.normal.array, idx = geo.index.array;
  const remap = new Map(), pos = [], nor = [], index = [], edges = [[], []];
  const inShell = (i) => Math.abs(p[i * 3]) > 0.1 && p[i * 3 + 1] < 0.385 && armS(arms, p[i * 3], p[i * 3 + 1], p[i * 3 + 2]) < 0.05;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    if (!inShell(a) || !inShell(b) || !inShell(c)) continue;
    const s = [a, b, c].map((i) => armS(arms, p[i * 3], p[i * 3 + 1], p[i * 3 + 2]));
    if (Math.min(...s) > 0) continue;
    for (const i of [a, b, c]) {
      if (!remap.has(i)) {
        const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2], f = x < 0 ? arms[0] : arms[1];
        const si = armS(arms, x, y, z), v = new THREE.Vector3(x, y, z);
        if (si > 0) v.addScaledVector(f.axis, -si);
        const puff = (0.0016 + 0.006 * sstep(0.115, 0.2, Math.abs(x))) * (1 + 0.45 * sstep(-0.05, 0, si));
        v.x += n[i * 3] * puff; v.y += n[i * 3 + 1] * puff; v.z += n[i * 3 + 2] * puff;
        remap.set(i, pos.length / 3);
        if (si >= 0) edges[x < 0 ? 0 : 1].push(v.clone());
        pos.push(v.x, v.y, v.z); nor.push(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]);
      }
      index.push(remap.get(i));
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(index);
  out.userData.edges = edges;   // the vertices on the hem plane, per arm
  return out;
}

/* Sleeve hems: a rolled edge along the end of each sleeve (the shell vertices that lie on the hem plane, in order
   round the arm, their distance from the arm axis smoothed). */
function buildSleeveHems(sleeves, arms) {
  const out = [];
  arms.forEach((f, k) => {
    const pts = sleeves.userData.edges[k];
    if (pts.length < 12) return;
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
    const e1 = new THREE.Vector3(0, 0, 1).cross(f.axis).normalize(), e2 = f.axis.clone().cross(e1).normalize();
    const ring = pts.map((p) => {
      const d = p.clone().sub(c), u = d.dot(e1), v = d.dot(e2);
      return { a: Math.atan2(v, u), r: Math.hypot(u, v) };
    }).sort((p, q) => p.a - q.a).filter((p, i, all) => !i || p.a - all[i - 1].a > 0.02);
    const n = ring.length, r = ring.map((p, i) => (ring[(i + n - 1) % n].r + 2 * p.r + ring[(i + 1) % n].r) / 4);
    const loop = ring.map((p, i) => c.clone().addScaledVector(e1, Math.cos(p.a) * (r[i] + 0.0006)).addScaledVector(e2, Math.sin(p.a) * (r[i] + 0.0006)).addScaledVector(f.axis, -0.0022));
    out.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3(loop, true, 'centripetal'), 96, 0.0029, 6, true)]);
  });
  return out;
}

/* Lower tee: a shell that comes out of the painted chest and hangs loose to a hem over the jeans, with soft folds.
   Going down, the cloth may come in only slowly (it hangs from the widest point instead of hugging the waist). */
function buildTeeHem(waist, low) {
  const NS = low ? 56 : 96, NR = low ? 9 : 16, top = 0.2, hemY = 0.04, C0 = [0, 0, -0.004];
  const fold = (a) => 0.55 + 0.45 * Math.sin(5 * a + 0.6) + 0.25 * Math.sin(9 * a + 2.1) + 0.15 * Math.sin(13 * a + 0.4);
  const ys = [];
  for (let r = 0; r <= NR; r++) ys.push(lerp(top, hemY + 0.014, Math.pow(r / NR, 0.85)));
  /* clear of the jeans waistband, belt and loops (their section is a superellipse round the middle) */
  const [, xo, zf, zb, n] = JEANS.at(JEANS.top), belt = (sx, sz) => {
    const A = xo + 0.0095, B = (sz > 0 ? zf : zb) + 0.0095;
    return 1 / Math.pow(Math.pow(Math.abs(sx / A), n) + Math.pow(Math.abs(sz / B), n), 1 / n) + 0.0035;
  };
  const cols = [], reach = (y, a) => { const h = waist.radial(y, a, C0, 0.4); return h ? Math.hypot(h.p.x - C0[0], h.p.z - C0[2]) : 0.15; };
  /* radius and slope of the chest where the shell starts, smoothed round the body (the model is low-poly) */
  const ring = (fn) => {
    let v = Array.from({ length: NS }, (_, c) => fn((c / NS) * Math.PI * 2));
    for (let k = 0; k < 3; k++) v = v.map((x, c) => (v[(c + NS - 1) % NS] + 2 * x + v[(c + 1) % NS]) / 4);
    return v;
  };
  const r0 = ring((a) => reach(top, a)), slope = ring((a) => (reach(top + 0.02, a) - reach(top, a)) / 0.02), y1 = ys[NR], fall = top - y1;
  for (let c = 0; c < NS; c++) {
    const a = (c / NS) * Math.PI * 2, sx = Math.sin(a), sz = Math.cos(a), clear = belt(sx, sz), d0 = clamp(-slope[c] * fall, -0.035, 0.012);
    /* it leaves the chest along the chest's own slope, so no line shows there, and hangs straight to just over the belt */
    cols.push({ sx, sz, col: ys.map((y) => {
      const t = (top - y) / fall, t2 = t * t, t3 = t2 * t;
      const line = (2 * t3 - 3 * t2 + 1) * r0[c] + (t3 - 2 * t2 + t) * d0 + (3 * t2 - 2 * t3) * clear + (t3 - t2) * (clear - r0[c]) * 0.6;
      const off = -0.0025 + 0.004 * sstep(top, 0.165, y);
      return Math.max(line + off * (1 - t), reach(y, a) + off) + 0.0014 * sstep(0.12, hemY + 0.02, y) * fold(a);
    }) });
  }
  /* rows: the shell, a crease and a slightly raised band for the stitched hem, then the turn-up inside */
  const extra = [[hemY + 0.0128, -0.0007], [hemY + 0.0116, 0.0009], [hemY + 0.0016, 0.0011], [hemY, -0.0004], [hemY + 0.0008, -0.0036], [hemY + 0.015, -0.006]];
  const g = grid(NR + 1 + extra.length, NS, (r, c) => {
    const { sx, sz, col } = cols[c];
    if (r <= NR) return [C0[0] + sx * col[r], ys[r], C0[2] + sz * col[r]];
    const [y, dr] = extra[r - NR - 1], rr = col[NR] + dr;
    return [C0[0] + sx * rr, y, C0[2] + sz * rr];
  }, { wrap: true, flip: true });
  g.computeVertexNormals();
  /* near its top edge the shell takes the chest's normals, so the light runs over the join without a line */
  const nr = g.attributes.normal.array, v = new THREE.Vector3(), w = new THREE.Vector3();
  for (let r = 0; r <= NR; r++) {
    const m = sstep(top - 0.075, top - 0.005, ys[r]);
    if (m <= 0) continue;
    for (let c = 0; c < NS; c++) {
      const h = waist.radial(ys[r], (c / NS) * Math.PI * 2, C0, 0.4), i = (r * NS + c) * 3;
      if (!h) continue;
      v.set(nr[i], nr[i + 1], nr[i + 2]).lerp(w.copy(h.n), m).normalize();
      nr[i] = v.x; nr[i + 1] = v.y; nr[i + 2] = v.z;
    }
  }
  return g;
}

/* Crew-neck rib: a flat band round the base of the neck, rolled at the top edge. */
function buildCollar(body) {
  const N = 96, prof = [[-0.0006, -0.0068], [0.0036, -0.0064], [0.0054, -0.0008], [0.0047, 0.0052], [0.0016, 0.0074], [-0.0024, 0.0058]];
  const base = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, y = K.neckline + 0.0065 - 0.0035 * Math.cos(a), h = body.radial(y, a, [0, 0, -0.004], 0.4);
    base.push(h ? [h.p, new THREE.Vector3(h.n.x, 0, h.n.z).normalize()] : null);
  }
  if (base.filter(Boolean).length < N * 0.8) return null;
  for (let i = 0; i < N * 2; i++) if (!base[i % N]) base[i % N] = base[(i + N - 1) % N];
  if (base.some((b) => !b)) return null;
  const yoke = [[-0.03, -0.005], [-0.022, 0.0006], [-0.0165, 0.0024], [-0.012, 0.003], [-0.008, 0.0032]].map(([dy, o]) => base.map(([p, n], i) => {
    const h = body.radial(p.y + dy, (i / N) * Math.PI * 2, [0, 0, -0.004], 0.4);
    return h ? h.p.clone().addScaledVector(h.n, o) : new THREE.Vector3(p.x + n.x * 0.0006, p.y - 0.0072, p.z + n.z * 0.0006);
  }));
  const g = grid(prof.length + yoke.length, N, (r, c) => {
    if (r < yoke.length) return yoke[r][c].toArray();
    const [p, n] = base[c], [o, dy] = prof[r - yoke.length];
    return [p.x + n.x * o, p.y + dy, p.z + n.z * o];
  }, { wrap: true });
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------ seated pose */

/* Per-vertex joint weights in a vec4 attribute (avJoint): x = shoulder weight signed by side, y = elbow, z = hip, w = knee.
   The weights come from the rest position; the shader (avPose) and posePoint() below bend with them. */
const UPPER = new THREE.Vector3(J.elbow[0] - J.shoulder[0], J.elbow[1] - J.shoulder[1], J.elbow[2] - J.shoulder[2]);
const UPPER_LEN = UPPER.length();
UPPER.normalize();
const hipW = (y) => sstep(J.hip[1] + 0.05, J.hip[1] - 0.065, y);
const kneeW = (y) => sstep(J.knee[1] + 0.03, J.knee[1] - 0.03, y);

function poseWeights(geo, kind) {
  const p = geo.attributes.position.array, n = p.length / 3, w = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2], ax = Math.abs(x), side = x < 0 ? -1 : 1;
    let a = 0, e = 0, h = 0, k = 0;
    if (kind === 'arms') {
      if (ax > 0.1 && y < 0.37) {
        const s = (ax - J.shoulder[0]) * UPPER.x + (y - J.shoulder[1]) * UPPER.y + (z - J.shoulder[2]) * UPPER.z;
        a = side * sstep(-0.035, 0.05, s) * sstep(0.1, 0.145, ax);
        e = sstep(UPPER_LEN - 0.035, UPPER_LEN + 0.03, s);
      }
    } else if (kind === 'torso') {
      if (ax > 0.2 && y < 0.02) { a = side; e = 1; }             // hands
      else if (y < -0.17) { h = hipW(y); k = kneeW(y); }       // bare legs between shorts and boots
    } else {
      h = hipW(y); k = kneeW(y);                               // shorts, hems, boots
    }
    w[i * 4] = a; w[i * 4 + 1] = e; w[i * 4 + 2] = h; w[i * 4 + 3] = k;
  }
  geo.setAttribute('avJoint', new THREE.BufferAttribute(w, 4));
  return geo;
}

const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
/* The same bend as the shader, on the CPU: used once to fit the chair, desk and keyboard to the pose. */
function posePoint(v, w, P) {
  const ws = Math.abs(w[0]);
  if (ws > 0) {
    const sd = Math.sign(w[0]), arm = P.arm;
    const S = new THREE.Vector3(sd * J.shoulder[0], J.shoulder[1], J.shoulder[2]);
    const E = new THREE.Vector3(sd * J.elbow[0], J.elbow[1], J.elbow[2]);
    v.sub(E).applyAxisAngle(AY, sd * P.twist * w[1]).applyAxisAngle(AX, arm[3] * w[1]).add(E);
    v.sub(S).applyAxisAngle(AX, arm[0] * ws).applyAxisAngle(AZ, sd * arm[1] * ws).applyAxisAngle(AY, sd * arm[2] * ws).add(S);
  }
  if (w[2] > 0) {
    const H = new THREE.Vector3(...J.hip), Kn = new THREE.Vector3(...J.knee);
    v.sub(Kn).applyAxisAngle(AX, P.legs[1] * w[3]).add(Kn);
    v.sub(H).applyAxisAngle(AX, P.legs[0] * w[2]).add(H);
  }
  return v;
}

/* Bounds of the posed vertices that pass `keep` (on the rest position). */
function posedBounds(geo, P, keep) {
  const p = geo.attributes.position.array, w = geo.attributes.avJoint.array, box = new THREE.Box3(), sum = new THREE.Vector3();
  const v = new THREE.Vector3(), wv = [0, 0, 0, 0];
  let n = 0;
  for (let i = 0; i < p.length / 3; i++) {
    if (!keep(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])) continue;
    for (let c = 0; c < 4; c++) wv[c] = w[i * 4 + c];
    posePoint(v.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]), wv, P);
    box.expandByPoint(v); sum.add(v); n++;
  }
  return { box, centre: sum.multiplyScalar(1 / Math.max(1, n)), n };
}

/* ------------------------------------------------------------------ jeans and sneakers */

/* Smooth curve through keyframes [key, value, value...] with falling keys (cubic, Catmull-Rom tangents). */
function keyframes(rows) {
  const n = rows.length;
  return (y) => {
    let i = 0;
    while (i < n - 2 && y < rows[i + 1][0]) i++;
    const a = rows[Math.max(0, i - 1)], b = rows[i], c = rows[i + 1], d = rows[Math.min(n - 1, i + 2)];
    const h = b[0] - c[0], t = clamp((b[0] - y) / h), t2 = t * t, t3 = t2 * t, out = [];
    for (let k = 1; k < b.length; k++) {
      const m0 = i > 0 ? ((c[k] - a[k]) / (a[0] - c[0])) * h : c[k] - b[k];
      const m1 = i + 2 < n ? ((d[k] - b[k]) / (b[0] - d[0])) * h : c[k] - b[k];
      out.push((2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * c[k] + (t3 - t2) * m1);
    }
    return out;
  };
}
const spow = (c, e) => Math.sign(c) * Math.pow(Math.abs(c), e);
const gauss = (d, s) => Math.exp(-(d * d) / (2 * s * s));

/* Indexed grid (rows x cols) from a point function; `wrap` closes the columns. Faces point outwards when the
   columns turn from +x towards +z and the rows go down; `flip` for the other two cases. */
function grid(rows, cols, at, { wrap = false, flip = false, uv = null, skip = null } = {}) {
  const pos = [], uvs = [], index = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = at(r, c);
      pos.push(p[0], p[1], p[2]);
      if (uv) uvs.push(...uv(r, c, p));
    }
  }
  const last = wrap ? cols : cols - 1;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < last; c++) {
      const c2 = (c + 1) % cols, a = r * cols + c, b = r * cols + c2, d = a + cols, e = b + cols;
      if (skip && skip(a, b, d, e, pos)) continue;
      if (flip) index.push(a, d, b, b, d, e); else index.push(a, b, d, b, e, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  return g;
}

/* Normals for a grid whose last column repeats the first (for the texture seam): the same normal on both. */
function weldSeam(g, rows, cols) {
  g.computeVertexNormals();
  const n = g.attributes.normal.array, v = new THREE.Vector3();
  for (let r = 0; r < rows; r++) {
    const a = r * cols * 3, b = (r * cols + cols - 1) * 3;
    v.set(n[a] + n[b], n[a + 1] + n[b + 1], n[a + 2] + n[b + 2]).normalize();
    n[a] = n[b] = v.x; n[a + 1] = n[b + 1] = v.y; n[a + 2] = n[b + 2] = v.z;
  }
  return g;
}

/* Mirrors a geometry across x = 0 (the right shoe from the left one), keeping the faces outwards. */
function mirrorX(geo) {
  const g = geo.clone(), p = g.attributes.position.array;
  if (!g.index) g.setIndex(Array.from({ length: p.length / 3 }, (_, i) => i));
  const idx = g.index.array;
  for (let i = 0; i < p.length; i += 3) p[i] = -p[i];
  for (let t = 0; t < idx.length; t += 3) { const k = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = k; }
  if (g.attributes.normal) { const n = g.attributes.normal.array; for (let i = 0; i < n.length; i += 3) n[i] = -n[i]; }
  return g;
}

/* Low-top sneaker, left foot. Foot space: x outwards (his left), z from the heel (0) to the toe (L). The outline is
   the top of the sole; the upper rises from it to a padded collar at the back and a closed vamp at the front. */
const SHOE = {
  L: 0.29, floor: -0.633, sole: 0.034, ankle: [0.12, -0.026], ankleT: 0.24, toeOut: 0.06, spine: -0.004,
  outline: [[0, 0], [0.03, 0.012], [0.044, 0.045], [0.048, 0.1], [0.054, 0.16], [0.061, 0.205], [0.061, 0.238],
    [0.052, 0.266], [0.031, 0.284], [0.004, 0.29], [-0.02, 0.287], [-0.043, 0.271], [-0.056, 0.242], [-0.058, 0.2],
    [-0.049, 0.15], [-0.041, 0.1], [-0.041, 0.05], [-0.029, 0.013]],
  /* height of the upper over the sole along the foot (key = -t), and of the collar at the back */
  height: keyframes([[0, 0.082], [-0.22, 0.084], [-0.36, 0.088], [-0.5, 0.073], [-0.64, 0.054], [-0.8, 0.038], [-1, 0.03]]),
  collar: (t) => lerp(0.064, 0.084, sstep(0, 0.42, t)),
};
const footPoint = (lx, y, lz) => {
  const c = Math.cos(SHOE.toeOut), s = Math.sin(SHOE.toeOut), rx = lx - 0.002, rz = lz - SHOE.ankleT * SHOE.L;
  return [SHOE.ankle[0] + rx * c + rz * s, y, SHOE.ankle[1] - rx * s + rz * c];
};

function shoeOutline(n) {
  const curve = new THREE.CatmullRomCurve3(SHOE.outline.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
  const pts = curve.getSpacedPoints(n).slice(0, n);
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1;
    return { x: p.x, z: p.z, nx: tz / l, nz: -tx / l, t: clamp(p.z / SHOE.L) };
  });
}

function buildShoe(low) {
  const N = low ? 40 : 64, out = shoeOutline(N), yb = SHOE.floor + SHOE.sole, S = SHOE.sole;
  /* sole: rows of [height, inset from the sole edge]; the edge is the outline pushed out by 5 mm */
  const rows = [[0, -0.005], [0.0035, 0], [0.012, 0], [0.013, -0.0007], [0.014, 0], [S - 0.004, 0], [S, -0.0035], [S, -0.012]];
  const shade = [0.8, 0.97, 1, 0.93, 1, 1, 1.03, 1];
  const sole = grid(rows.length, N, (r, c) => {
    const o = out[c], [h, inset] = rows[r], e = 0.005 + inset;
    const lift = (0.011 * Math.pow(sstep(0.78, 1, o.t), 1.5) + 0.004 * sstep(0.07, 0, o.t)) * (1 - h / S);
    return footPoint(o.x + o.nx * e, SHOE.floor + h + lift, o.z + o.nz * e);
  }, { wrap: true, flip: true });
  /* the bottom under the first row and the insole over the last (seen through the collar) */
  {
    const p = Array.from(sole.attributes.position.array), idx = Array.from(sole.index.array), ci = p.length / 3, top = (rows.length - 1) * N;
    p.push(...footPoint(0, SHOE.floor + 0.001, SHOE.L * 0.5), ...footPoint(0, SHOE.floor + S, SHOE.L * 0.5));
    for (let c = 0; c < N; c++) idx.push(c, (c + 1) % N, ci, top + (c + 1) % N, top + c, ci + 1);
    sole.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); sole.setIndex(idx);
  }
  const base = new THREE.Color(0xeee3c4), insole = new THREE.Color(0x2a2c31), col = new Float32Array(sole.attributes.position.count * 3);
  for (let i = 0; i < col.length / 3; i++) {
    const r = Math.floor(i / N), k = r < rows.length ? shade[r] : 0.7;
    const cc = r === rows.length - 1 || i === col.length / 3 - 1 ? insole : base;
    col[i * 3] = cc.r * (cc === base ? k : 1); col[i * 3 + 1] = cc.g * (cc === base ? k : 1); col[i * 3 + 2] = cc.b * (cc === base ? k : 1);
  }
  sole.setAttribute('color', new THREE.BufferAttribute(col, 3));
  sole.computeVertexNormals();

  /* upper: each column rises from the outline towards the spine (a soft box section, squareness n); behind the
     throat it stops at the collar instead, rolls over and turns down inside (the opening for the ankle) */
  const NR = low ? 8 : 12, ROWS = NR + 3;
  const cols = out.map((o) => {
    const tm = clamp(o.t, 0.22, 0.8), M = [SHOE.spine * tm, tm * SHOE.L], H = SHOE.height(-tm)[0];
    return { o, M, H, n: lerp(2.9, 2.25, sstep(0.45, 0.95, o.t)), open: sstep(0.46, 0.33, o.t), cH: SHOE.collar(o.t) };
  });
  const upper = grid(ROWS, N, (r, c) => {
    const { o, M, H, n, open, cH } = cols[c];
    const k = Math.min(r, NR), phi = (k / NR) * Math.PI / 2, rr = spow(Math.cos(phi), 2 / n), hh = spow(Math.sin(phi), 2 / n);
    const dx = M[0] + (o.x - M[0]) * rr, dz = M[1] + (o.z - M[1]) * rr, dy = H * hh;
    const wi = 0.1 * (1 - rr), wx = o.x + (M[0] - o.x) * wi, wz = o.z + (M[1] - o.z) * wi, wy = cH * spow(Math.sin(phi), 0.5);
    let x = lerp(dx, wx, open), z = lerp(dz, wz, open), y = lerp(dy, wy, open);
    if (r > NR) {
      const ix = M[0] - x, iz = M[1] - z, l = Math.hypot(ix, iz), f = l > 1e-4 ? 1 / l : 0;
      const step = r === NR + 1 ? [0.0045, 0.001] : [0.0062, -0.016];
      x += ix * f * step[0]; z += iz * f * step[0]; y += step[1];
    }
    return footPoint(x, yb - 0.0015 + y, z);
  }, {
    wrap: true, flip: true,
    uv: (r, c, p) => {
      const c0 = Math.cos(-SHOE.toeOut), s0 = Math.sin(-SHOE.toeOut), rx = p[0] - SHOE.ankle[0], rz = p[2] - SHOE.ankle[1];
      const lz = -rx * s0 + rz * c0 + SHOE.ankleT * SHOE.L;
      return [clamp(lz / SHOE.L), clamp((p[1] - yb) / 0.11)];
    },
  });
  upper.computeVertexNormals();

  /* laces: four bars across the vamp, with metal eyelets */
  const surf = new Surface().add(upper, () => true).build(8);
  const eyelet = (t, sd) => {
    const [x, , z] = footPoint(SHOE.spine * t + sd * 0.023, 0, t * SHOE.L);
    const h = surf.cast(x, yb + 0.2, z, 0, -1, 0, 0.3);
    return new THREE.Vector3(x, h ? h.p.y + 0.0022 : yb + 0.07, z);
  };
  const laces = [];
  for (const t of [0.475, 0.535, 0.595, 0.655]) {
    const a = eyelet(t, 1), b = eyelet(t, -1), mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y += 0.0032;
    laces.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a, mid, b]), low ? 5 : 8, 0.0038, low ? 5 : 7), 0xf6f5f1]);
    for (const e of [a, b]) laces.push([new THREE.TorusGeometry(0.0034, 0.0012, 4, low ? 8 : 10).rotateX(Math.PI / 2).translate(e.x, e.y - 0.0016, e.z), 0x9ea2a8]);
  }
  /* tongue: a padded flap that rises in front of the ankle and leans back */
  const tw = 0.025, th = 0.044, tr = 0.012, ts = new THREE.Shape();
  ts.moveTo(-tw, 0); ts.lineTo(tw, 0); ts.lineTo(tw, th - tr); ts.quadraticCurveTo(tw, th, tw - tr, th);
  ts.lineTo(-tw + tr, th); ts.quadraticCurveTo(-tw, th, -tw, th - tr); ts.closePath();
  const tongue = new THREE.ExtrudeGeometry(ts, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.0025, bevelSize: 0.0025, bevelSegments: low ? 1 : 2, curveSegments: low ? 3 : 5 });
  const tb = eyelet(0.45, 0), [tx, , tz] = footPoint(SHOE.spine * 0.45, 0, 0.45 * SHOE.L);
  tongue.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.42, SHOE.toeOut, 0, 'YXZ'))).translate(tx, tb.y - 0.012, tz);
  tongue.computeVertexNormals();
  /* sock: mustard rib knit from inside the shoe up into the jeans */
  const [sx, , sz] = footPoint(SHOE.spine * 0.23, 0, 0.23 * SHOE.L), SN = low ? 14 : 22;
  const sock = grid(3, SN, (r, c) => {
    const a = (c / SN) * Math.PI * 2, y = [yb + 0.03, yb + 0.1, -0.43][r];
    return [sx + Math.cos(a) * 0.036, y, sz + Math.sin(a) * 0.04];
  }, { wrap: true, flip: true });
  sock.computeVertexNormals();
  const rib = [new THREE.Color(0xc8952f), new THREE.Color(0xb3822a)], sc = new Float32Array(sock.attributes.position.count * 3);
  for (let i = 0; i < sc.length / 3; i++) { const k = rib[(i % SN) % 2]; sc.set([k.r, k.g, k.b], i * 3); }
  sock.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  return { upper, surf, trims: [[sole, null], [sock, null], [tongue, 0xf2f1ec], ...laces] };
}

/* Jeans, left leg (x > 0; the right leg mirrors it): by height, the inner and outer edge (x), the front and the
   back (z) and the squareness of the section. Above the crotch the inner edge lies past the middle and is cut at
   x = 0, so the two legs meet in the centre seams. */
const JEANS = {
  top: 0.058, hem: -0.515,
  at: keyframes([
    [0.058, -0.129, 0.129, 0.11, 0.13, 2.4],
    [0.03, -0.136, 0.136, 0.114, 0.138, 2.4],
    [-0.02, -0.147, 0.147, 0.12, 0.15, 2.4],
    [-0.08, -0.153, 0.153, 0.122, 0.156, 2.35],
    [-0.13, -0.142, 0.157, 0.117, 0.145, 2.3],
    [-0.165, -0.052, 0.16, 0.105, 0.121, 2.2],
    [-0.195, 0.008, 0.162, 0.092, 0.096, 2.15],
    [-0.235, 0.026, 0.164, 0.083, 0.084, 2.1],
    [-0.31, 0.032, 0.167, 0.077, 0.078, 2.1],
    [-0.42, 0.036, 0.173, 0.075, 0.076, 2.1],
    [-0.51, 0.039, 0.179, 0.076, 0.076, 2.1],
    [-0.57, 0.039, 0.179, 0.077, 0.077, 2.1],
  ]),
};
function jeansPoint(y, th, e = 0) {
  const [xi, xo, zf, zb, n] = JEANS.at(y), q = 2 / n, c = Math.cos(th), s = Math.sin(th);
  return [(xi + xo) / 2 + ((xo - xi) / 2 + e) * spow(c, q), ((s > 0 ? zf : zb) + e) * spow(s, q)];
}

/* Texture layout (denimTexture): the left leg on the left half, the right leg on the right half; across each half
   u = 0 outseam, 0.25 front (the fly above the crotch), 0.5 inseam, 0.75 back, 1 outseam; down, v = 0 waist, 1 hem.
   The waistband and the loops use the strip at the top. */
const DENIM = { band: 0.03, crotch: 0.41, knee: 0.65, hem: 0.968 };

function buildJeans(shoe, low) {
  const NC = low ? 36 : 56, step = low ? 0.014 : 0.009, J = JEANS, span = J.top - J.hem;
  const ys = [];
  for (let y = J.top; y > J.hem + step * 0.5; y -= step * (y < -0.135 && y > -0.205 ? 0.4 : 1)) ys.push(y);
  ys.push(J.hem);
  /* the hem: at the front it rests on the shoe, at the back it hangs just over the heel */
  const [fx, fz] = jeansPoint(J.hem, Math.PI / 2), hit = shoe.cast(fx, J.hem + 0.08, fz, 0, -1, 0, 0.16);
  const rest = hit ? clamp(hit.p.y + 0.003 - J.hem, -0.04, 0) : 0, drop = [];
  for (let j = 0; j <= NC; j++) drop.push(rest * Math.pow(sstep(-0.15, 1, Math.sin((j / NC) * Math.PI * 2)), 1.4));
  const R = ys.length, rowsAll = R + 2, legs = [];
  for (const side of [1, -1]) {
    const g = grid(rowsAll, NC + 1, (r, j) => {
      const th = (j / NC) * Math.PI * 2, front = Math.max(0, Math.sin(th));
      const y0 = ys[Math.min(r, R - 1)], fall = drop[j] * sstep(J.hem + 0.06, J.hem, y0);
      let e = 0.0035 * gauss(y0 - (J.hem + 0.045), 0.012) * (0.4 + 0.6 * front)
        + 0.0045 * gauss(y0 - (J.hem + 0.014), 0.008) * sstep(0.2, 0.8, front) * (fall < -0.01 ? 1 : 0.3);
      let y = y0 + fall;
      if (r === R) { e = -0.0045; y += 0.0015; } else if (r > R) { e = -0.0062; y += 0.024; }
      const [x, z] = jeansPoint(y0, th, e);
      return [side * Math.max(0, x), y, z];
    }, {
      flip: side < 0,
      uv: (r, j) => [(side > 0 ? 0 : 0.5) + (0.5 * j) / NC, 1 - Math.min(1, (J.top - ys[Math.min(r, R - 1)]) / span)],
      skip: (a, b, d, e, p) => p[a * 3] === 0 && p[b * 3] === 0 && p[d * 3] === 0 && p[e * 3] === 0,
    });
    legs.push(weldSeam(g, rowsAll, NC + 1));
  }
  /* waistband round the whole waist, belt loops on it */
  const NW = low ? 48 : 80, prof = [[0.012, 0], [0.0125, 0.0048], [0.036, 0.0058], [0.06, 0.0048], [0.0625, 0.0005]];
  const ringAt = (y, psi, o) => {
    const [, xo, zf, zb, n] = JEANS.at(Math.min(y, J.top)), q = 2 / n, c = Math.cos(psi), s = Math.sin(psi);
    return [(xo + o) * spow(c, q), y, ((s > 0 ? zf : zb) + o) * spow(s, q)];
  };
  const band = weldSeam(grid(prof.length, NW + 1, (r, c) => ringAt(prof[prof.length - 1 - r][0], (c / NW) * Math.PI * 2, prof[prof.length - 1 - r][1]), {
    uv: (r, c) => [c / NW, 1 - (0.004 + (0.022 * r) / (prof.length - 1))],
  }), prof.length, NW + 1);
  const loops = [];
  for (const psi of [Math.PI / 2 - 0.74, Math.PI / 2 + 0.74, -0.14, Math.PI + 0.14, 1.5 * Math.PI - 0.62, 1.5 * Math.PI + 0.62, 1.5 * Math.PI]) {
    const box = new THREE.BoxGeometry(0.0095, 0.0255, 0.0026).toNonIndexed(), y0 = 0.0264, off = 0.0086;
    const [x, , z] = ringAt(y0, psi - 0.03, off), [x2, , z2] = ringAt(y0, psi + 0.03, off);
    const yaw = Math.atan2(x2 - x, z2 - z) - Math.PI / 2;
    box.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
    const bp = box.attributes.position.array;
    for (let i = 0; i < bp.length; i += 3) { const [lx, , lz] = ringAt(y0 + bp[i + 1], psi, off); bp[i] += lx; bp[i + 1] += y0; bp[i + 2] += lz; }
    const uvs = box.attributes.uv.array;
    for (let i = 0; i < uvs.length; i += 2) { uvs[i] = (psi / (Math.PI * 2) + uvs[i] * 0.01 + 1) % 1; uvs[i + 1] = 1 - (0.004 + uvs[i + 1] * 0.022); }
    loops.push(box);
  }
  const jeans = mergeUV([...legs, band, ...loops]);
  /* the two halves meet in the centre seams: same normal on both sides there */
  const p = jeans.attributes.position.array, nr = jeans.attributes.normal.array;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] === 0 && p[i + 1] > -0.15) { nr[i] = 0; const l = Math.hypot(nr[i + 1], nr[i + 2]) || 1; nr[i + 1] /= l; nr[i + 2] /= l; }
  }
  /* belt (dark leather) with a gunmetal buckle in front */
  const belt = grid(4, NW + 1, (r, c) => ringAt([0.0395, 0.039, 0.0165, 0.016][r], (c / NW) * Math.PI * 2, [0.006, 0.0082, 0.0082, 0.006][r]));
  belt.computeVertexNormals();
  const trims = [[belt, 0x3a2a1f]];
  const [bx, , bz] = ringAt(0.0277, Math.PI / 2, 0.0098);
  for (const [w, h, x, y] of [[0.027, 0.0036, 0, 0.0112], [0.027, 0.0036, 0, -0.0112], [0.0036, 0.0260, 0.0117, 0], [0.0036, 0.026, -0.0117, 0]]) {
    trims.push([new THREE.BoxGeometry(w, h, 0.0032).translate(bx + x, 0.0277 + y, bz + 0.001), 0x8c939d]);
  }
  return { jeans, trims };
}

/* Merges geometries that carry position and uv (normals computed per part first). */
function mergeUV(list) {
  let nv = 0, ni = 0;
  for (const g of list) { if (!g.attributes.normal) g.computeVertexNormals(); nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), index = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, ov * 3); nor.set(g.attributes.normal.array, ov * 3); uv.set(g.attributes.uv.array, ov * 2);
    if (g.index) for (let i = 0; i < g.index.count; i++) index[oi + i] = g.index.array[i] + ov;
    else for (let i = 0; i < n; i++) index[oi + i] = ov + i;
    oi += g.index ? g.index.count : n; ov += n;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingSphere();
  return out;
}

/* ------------------------------------------------------------------ fabric textures (drawn once, no files) */

function canvasTexture(c, low, repeat = false) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = low ? 1 : 4;
  if (repeat) t.wrapS = THREE.RepeatWrapping;
  return t;
}

/* Light-wash denim: faded on the thighs, knees and seat, darker along the seams; slub streaks along the leg, a
   fine twill, tan stitching, pockets, yoke, hem and waistband. No labels or brand stitching. */
function denimTexture(low) {
  const W = low ? 512 : 1024, H = W, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d'), rnd = rand(7311), V = DENIM;
  const gw = 64, gh = 96, small = document.createElement('canvas');
  small.width = gw * 2; small.height = gh;
  const sg = small.getContext('2d'), si = sg.createImageData(gw * 2, gh), sd = si.data;
  const du = (a, b) => { const d = Math.abs(a - b) % 1; return Math.min(d, 1 - d); };
  const dark = [78, 108, 152], light = [198, 213, 230];
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw * 2; x++) {
      const side = x < gw ? 0 : 1, u = ((x % gw) + 0.5) / gw, v = (y + 0.5) / gh;
      let f = 0.33
        + 0.42 * gauss(du(u, 0.19), 0.1) * gauss(v - 0.47, 0.12)
        + 0.36 * gauss(du(u, 0.25), 0.075) * gauss(v - V.knee, 0.05)
        + 0.2 * gauss(du(u, 0.26), 0.1) * gauss(v - 0.83, 0.09)
        + 0.26 * gauss(du(u, 0.875), 0.07) * gauss(v - 0.24, 0.09)
        + 0.14 * gauss(du(u, 0.75), 0.1) * gauss(v - 0.5, 0.12)
        - 0.16 * (gauss(du(u, 0), 0.035) + (v > V.crotch - 0.03 ? gauss(du(u, 0.5), 0.045) : 0))
        - 0.1 * gauss(du(u, 0.75), 0.06) * gauss(v - 0.63, 0.03)
        - 0.12 * sstep(0.1, 0.02, v) - 0.08 * sstep(0.9, 0.97, v);
      f = clamp(f + (side ? -0.02 : 0));
      const i = (y * gw * 2 + x) * 4;
      for (let k = 0; k < 3; k++) sd[i + k] = lerp(dark[k], light[k], f);
      sd[i + 3] = 255;
    }
  }
  sg.putImageData(si, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(small, 0, 0, W, H);
  /* slubs along the leg, twill, grain */
  const img = g.getImageData(0, 0, W, H), d = img.data, col = new Float32Array(W), pc = new Float32Array(W), ps = new Float32Array(W);
  for (let x = 0, s = 0; x < W; x++) { s = s * 0.5 + (rnd() - 0.5) * 0.05; col[x] = s; const ph = rnd() * 6.3; pc[x] = Math.cos(ph); ps[x] = Math.sin(ph); }
  for (let k = 0; k < W / 5; k++) {
    const x0 = (rnd() * W) | 0, w = 1 + ((rnd() * 2.5) | 0), a = (rnd() - 0.42) * 0.1;
    for (let x = x0; x < Math.min(W, x0 + w); x++) col[x] += a;
  }
  const tw = low ? 1 : 2;
  for (let y = 0, i = 0; y < H; y++) {
    const sy = 0.35 * Math.sin(y * 0.031), cy = 0.35 * Math.cos(y * 0.031);   // slubs fade in and out along the leg
    for (let x = 0; x < W; x++, i += 4) {
      const k = 1 + col[x] * (0.65 + sy * pc[x] + cy * ps[x]) + ((((x + y) / tw) | 0) & 1 ? 0.028 : -0.028) + (rnd() - 0.5) * 0.06;
      d[i] *= k; d[i + 1] *= k; d[i + 2] *= k;
    }
  }
  g.putImageData(img, 0, 0);

  const px = W / 1024, X = (side, u) => (side * 0.5 + u * 0.5) * W, Y = (v) => v * H;
  const path = (side, pts) => { g.beginPath(); pts.forEach(([u, v], k) => (k ? g.lineTo(X(side, u), Y(v)) : g.moveTo(X(side, u), Y(v)))); };
  const curve = (side, [u0, v0], [uc, vc], [u1, v1]) => { g.beginPath(); g.moveTo(X(side, u0), Y(v0)); g.quadraticCurveTo(X(side, uc), Y(vc), X(side, u1), Y(v1)); };
  const shadow = (w = 3) => { g.setLineDash([]); g.strokeStyle = 'rgba(24, 40, 70, 0.5)'; g.lineWidth = w * px; g.stroke(); };
  const stitch = () => { g.setLineDash([5 * px, 3 * px]); g.strokeStyle = 'rgba(214, 166, 92, 0.85)'; g.lineWidth = 1.7 * px; g.stroke(); };
  const light2 = (pts, side, w, a) => { g.save(); g.filter = low ? 'none' : 'blur(' + (2.5 * px).toFixed(1) + 'px)'; path(side, pts); g.setLineDash([]); g.strokeStyle = `rgba(226, 236, 248, ${a})`; g.lineWidth = w * px; g.lineCap = 'round'; g.stroke(); g.restore(); };
  for (const side of [0, 1]) {
    /* wear: whiskers at the top of the thighs, creases behind the knees, stacking above the hem */
    for (let k = 0; k < 5; k++) light2([[0.235, 0.36 + k * 0.012], [0.17, 0.335 + k * 0.022], [0.1 + k * 0.006, 0.31 + k * 0.035]], side, 7 - k * 0.6, 0.26);
    for (let k = 0; k < 3; k++) light2([[0.7 + k * 0.012, 0.612 + k * 0.019], [0.75 - k * 0.006, 0.606 + k * 0.021], [0.8 - k * 0.018, 0.616 + k * 0.017]], side, 5 - k, 0.13);
    for (let k = 0; k < 2; k++) light2([[0.16 + k * 0.03, 0.885 + k * 0.035], [0.25, 0.879 + k * 0.035], [0.34 - k * 0.02, 0.887 + k * 0.035]], side, 8, 0.12);
    /* waistband strip and hem band */
    g.fillStyle = 'rgba(26, 44, 80, 0.2)'; g.fillRect(X(side, 0), 0, W / 2, Y(V.band)); g.fillRect(X(side, 0), Y(V.hem), W / 2, H - Y(V.hem));
    for (const v of [0.007, V.band - 0.007]) { path(side, [[0, v], [1, v]]); stitch(); }
    path(side, [[0, V.band], [1, V.band]]); shadow(2.5);
    path(side, [[0, V.hem], [1, V.hem]]); shadow(2.5);
    path(side, [[0, V.hem + 0.014], [1, V.hem + 0.014]]); stitch();
    /* outseam, inseam, centre front and back */
    for (const u of [0.002, 0.998]) { path(side, [[u, V.band], [u, V.hem]]); shadow(); }
    path(side, [[0.014, V.band], [0.014, V.hem]]); stitch();
    path(side, [[0.5, V.crotch - 0.03], [0.5, V.hem]]); shadow();
    for (const u of [0.488, 0.512]) { path(side, [[u, V.crotch - 0.02], [u, V.hem]]); stitch(); }
    path(side, [[0.25, V.band], [0.25, V.crotch]]); shadow(3.5);
    path(side, [[0.75, V.band], [0.75, V.crotch]]); shadow(3.5);
    for (const u of [0.738, 0.762]) { path(side, [[u, V.band], [u, V.crotch - 0.02]]); stitch(); }
    /* fly: J stitch on his left, a single line on the right */
    if (side === 0) { g.beginPath(); g.moveTo(X(0, 0.212), Y(V.band)); g.lineTo(X(0, 0.212), Y(0.19)); g.quadraticCurveTo(X(0, 0.214), Y(0.235), X(0, 0.248), Y(0.24)); stitch(); }
    else { path(1, [[0.24, V.band], [0.24, 0.23]]); stitch(); }
    /* yoke across the back */
    path(side, [[0.75, 0.118], [1, 0.072]]); shadow(3);
    for (const dv of [0.009, 0.018]) { path(side, [[0.75, 0.118 + dv], [1, 0.072 + dv]]); stitch(); }
    /* back pocket: plain, stitched round, a hem at the top */
    const pk = [[0.812, 0.142], [0.945, 0.128], [0.937, 0.285], [0.877, 0.318], [0.822, 0.292]];
    g.save(); g.translate(1.5 * px, 2.5 * px); path(side, pk); g.closePath(); shadow(3.5); g.restore();
    path(side, pk); g.closePath(); g.setLineDash([]); g.strokeStyle = 'rgba(40, 60, 96, 0.35)'; g.lineWidth = 1.5 * px; g.stroke();
    const ins = pk.map(([u, v]) => [lerp(u, 0.877, 0.1), lerp(v, 0.22, 0.1)]);
    path(side, ins); g.closePath(); stitch();
    path(side, [[0.814, 0.158], [0.943, 0.144]]); stitch();
    /* front pocket opening, rivets, a coin pocket on his right */
    curve(side, [0.168, V.band], [0.15, 0.145], [0.012, 0.175]); shadow(3.5);
    curve(side, [0.152, V.band], [0.135, 0.135], [0.012, 0.16]); stitch();
    if (side === 1) { path(1, [[0.06, 0.042], [0.112, 0.042], [0.112, 0.1], [0.06, 0.1]]); g.closePath(); stitch(); }
    g.setLineDash([]); g.fillStyle = 'rgba(176, 118, 64, 0.95)';
    for (const [u, v] of [[0.167, V.band + 0.008], [0.016, 0.174]]) { g.beginPath(); g.arc(X(side, u), Y(v), 3.2 * px, 0, Math.PI * 2); g.fill(); }
  }
  g.setLineDash([]);
  return canvasTexture(c, low, true);
}

/* Sneaker upper, projected from the side (u: heel to toe, v: from the sole up to 0.11 over it): white leather, a
   plain dark side panel, a black heel tab, stitching. No logos or wordmarks. */
function sneakerTexture(low) {
  const W = low ? 256 : 512, H = W / 2, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d'), rnd = rand(4242), px = W / 512, X = (u) => u * W, Y = (v) => (1 - v) * H;
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, W, H);
  const img = g.getImageData(0, 0, W, H), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const k = 1 + (rnd() - 0.5) * 0.07; d[i] *= k; d[i + 1] *= k; d[i + 2] *= k; }   // grain
  g.putImageData(img, 0, 0);
  const stitch = (col = 'rgba(150, 150, 146, 0.8)') => { g.setLineDash([3 * px, 2 * px]); g.strokeStyle = col; g.lineWidth = 1.1 * px; g.stroke(); g.setLineDash([]); };
  const seam = () => { g.strokeStyle = 'rgba(120, 120, 116, 0.45)'; g.lineWidth = 1.2 * px; g.stroke(); };
  /* where the upper meets the sole */
  g.fillStyle = 'rgba(160, 156, 146, 0.35)'; g.fillRect(0, Y(0.035), W, H - Y(0.035));
  g.beginPath(); g.moveTo(0, Y(0.075)); g.lineTo(W, Y(0.075)); stitch();
  /* toe overlay and heel counter seams */
  g.beginPath(); g.moveTo(X(0.735), Y(0.04)); g.quadraticCurveTo(X(0.7), Y(0.42), X(0.62), Y(0.62)); seam();
  g.beginPath(); g.moveTo(X(0.75), Y(0.05)); g.quadraticCurveTo(X(0.715), Y(0.42), X(0.635), Y(0.63)); stitch();
  g.beginPath(); g.moveTo(X(0.2), Y(0.04)); g.quadraticCurveTo(X(0.215), Y(0.35), X(0.25), Y(0.6)); seam();
  g.beginPath(); g.moveTo(X(0.188), Y(0.05)); g.quadraticCurveTo(X(0.203), Y(0.35), X(0.238), Y(0.6)); stitch();
  /* eyestays along the lacing */
  for (const v of [0.74, 0.705]) { g.beginPath(); g.moveTo(X(0.4), Y(v + 0.03)); g.quadraticCurveTo(X(0.55), Y(v), X(0.68), Y(v - 0.12)); v > 0.72 ? seam() : stitch(); }
  /* side panel: a plain rounded band, dark navy, stitched round */
  const panel = () => {
    g.beginPath();
    g.moveTo(X(0.385), Y(0.13));
    g.lineTo(X(0.46), Y(0.13));
    g.quadraticCurveTo(X(0.482), Y(0.13), X(0.49), Y(0.16));
    g.lineTo(X(0.565), Y(0.55));
    g.quadraticCurveTo(X(0.57), Y(0.59), X(0.545), Y(0.59));
    g.lineTo(X(0.478), Y(0.59));
    g.quadraticCurveTo(X(0.456), Y(0.59), X(0.45), Y(0.56));
    g.lineTo(X(0.372), Y(0.16));
    g.quadraticCurveTo(X(0.367), Y(0.13), X(0.385), Y(0.13));
    g.closePath();
  };
  panel(); g.fillStyle = '#1b2233'; g.fill();
  g.save(); panel(); g.clip(); panel(); g.setLineDash([3 * px, 2 * px]); g.strokeStyle = 'rgba(128, 140, 166, 0.6)'; g.lineWidth = 4.5 * px; g.stroke(); g.restore();
  g.setLineDash([]); panel(); g.strokeStyle = 'rgba(16, 20, 30, 0.9)'; g.lineWidth = 1.4 * px; g.stroke();
  /* black heel tab */
  g.beginPath(); g.moveTo(0, Y(0.36)); g.lineTo(X(0.05), Y(0.36)); g.quadraticCurveTo(X(0.088), Y(0.38), X(0.088), Y(0.5)); g.lineTo(X(0.084), Y(1)); g.lineTo(0, Y(1)); g.closePath();
  g.fillStyle = '#141519'; g.fill();
  g.beginPath(); g.moveTo(X(0.072), Y(0.42)); g.quadraticCurveTo(X(0.077), Y(0.6), X(0.074), Y(0.95)); stitch('rgba(90, 90, 96, 0.8)');
  return canvasTexture(c, low);
}

/* ------------------------------------------------------------------ head accessories */

function buildCap(head) {
  const c = new THREE.Vector3(...K.headC), NS = 48, NR = 11, grid = [], dirs = [];
  for (let j = 0; j <= NR; j++) { grid.push([]); dirs.push([]); }
  for (let i = 0; i < NS; i++) {
    const a = (i / NS) * Math.PI * 2;
    const ey = capEdgeY(a), edge = head.radial(ey, a);
    const rh = edge ? Math.hypot(edge.p.x - c.x, edge.p.z - c.z) : 0.155;
    const e0 = Math.atan2(ey - c.y, rh), front = sstep(-0.2, 0.9, Math.cos(a));
    for (let j = 0; j <= NR; j++) {
      const t = j / NR, e = lerp(e0, Math.PI / 2 - 0.05, Math.pow(t, 0.92));
      const d = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
      const h = head.cast(c.x + d.x * 0.5, c.y + d.y * 0.5, c.z + d.z * 0.5, -d.x, -d.y, -d.z, 0.5);
      const r = h ? 0.5 - h.t : 0.19;
      const thick = 0.0062 + 0.011 * t + 0.013 * Math.sin(Math.PI * Math.min(1, t * 1.15)) * front;
      grid[j].push(c.clone().addScaledVector(d, r + thick)); dirs[j].push(d);
    }
  }
  /* dome */
  const pos = [], index = [];
  for (let j = 0; j <= NR; j++) for (let i = 0; i < NS; i++) pos.push(grid[j][i].x, grid[j][i].y, grid[j][i].z);
  const apex = grid[NR].reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / NS);
  apex.y += 0.003;
  const apexI = pos.length / 3; pos.push(apex.x, apex.y, apex.z);
  for (let j = 0; j < NR; j++) {
    for (let i = 0; i < NS; i++) {
      const i2 = (i + 1) % NS, a = j * NS + i, b = j * NS + i2, d = (j + 1) * NS + i, e = (j + 1) * NS + i2;
      index.push(a, b, d, b, e, d);
    }
  }
  for (let i = 0; i < NS; i++) index.push(NR * NS + i, NR * NS + ((i + 1) % NS), apexI);
  const dome = new THREE.BufferGeometry();
  dome.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); dome.setIndex(index); dome.computeVertexNormals();

  /* six-panel seams, a top button and a band around the opening */
  const parts = [[dome, C.cap]];
  for (let k = 0; k < 6; k++) {
    const i = (k * NS) / 6, pts = [];
    for (let j = 0; j <= NR; j++) pts.push(grid[j][i].clone().addScaledVector(dirs[j][i], 0.0013));
    pts.push(apex.clone().add(new THREE.Vector3(0, 0.001, 0)));
    parts.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.0017, 5), C.seam]);
  }
  const button = new THREE.SphereGeometry(0.0115, 14, 8);
  button.scale(1, 0.5, 1); button.translate(apex.x, apex.y + 0.002, apex.z);
  parts.push([button, C.cap]);
  const band = grid[0].map((v, i) => v.clone().addScaledVector(dirs[0][i], -0.001));
  parts.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3(band, true), 96, 0.0046, 6, true), C.cap]);

  /* curved brim: top skin, underside and the outer edge */
  const amax = 74 * DEG, cols = [];
  for (let i = -NS / 2; i < NS / 2; i++) {
    const a = (i / NS) * Math.PI * 2;
    if (Math.abs(a) <= amax + 1e-6) cols.push([a, grid[0][(i + NS) % NS]]);
  }
  const NV = 7, Lmax = 0.118, top = [], bot = [];
  for (const [a, e] of cols) {
    const q = a / amax, len = Lmax * Math.pow(Math.max(0, 1 - q * q), 0.5);
    const out = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)).lerp(new THREE.Vector3(0, 0, 1), 0.5).normalize();
    out.y = -0.06; out.normalize();
    const start = e.clone().add(new THREE.Vector3(-Math.sin(a) * 0.004, 0.0005, -Math.cos(a) * 0.004));
    const rowT = [], rowB = [];
    for (let v = 0; v <= NV; v++) {
      const s = v / NV, P = start.clone().addScaledVector(out, len * s);
      P.y -= s * s * 0.007 + s * 0.026 * q * q;
      rowT.push(P); rowB.push(P.clone().add(new THREE.Vector3(0, -0.0048, 0)));
    }
    top.push(rowT); bot.push(rowB);
  }
  const bp = [], bi = [], bc = [];
  const grid2 = (rows, under) => {
    const base = bp.length / 3;
    for (const row of rows) for (const P of row) { bp.push(P.x, P.y, P.z); bc.push(under); }
    for (let i = 0; i < rows.length - 1; i++) {
      for (let v = 0; v < NV; v++) {
        const a = base + i * (NV + 1) + v, b = a + 1, d = a + NV + 1, e = d + 1;
        if (under) bi.push(a, d, b, b, d, e); else bi.push(a, b, d, b, e, d);
      }
    }
  };
  grid2(top, 0); grid2(bot, 1);
  const rim = [];
  for (let i = 0; i < top.length; i++) rim.push([top[i][NV], bot[i][NV]]);
  const rb = bp.length / 3;
  for (const [t, b] of rim) { bp.push(t.x, t.y, t.z, b.x, b.y, b.z); bc.push(0, 0); }
  for (let i = 0; i < rim.length - 1; i++) { const a = rb + i * 2; bi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const brim = new THREE.BufferGeometry();
  brim.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); brim.setIndex(bi); brim.computeVertexNormals();
  const geo = merge(parts.concat([[brim, C.cap]]));
  /* darker underside of the brim */
  const col = geo.attributes.color.array, off = geo.attributes.position.count - bp.length / 3, under = new THREE.Color(C.brimUnder);
  bc.forEach((u, k) => { if (u) col.set([under.r, under.g, under.b], (off + k) * 3); });
  geo.computeBoundingBox();
  const topY = geo.boundingBox.max.y;
  return { geo, top: new THREE.Vector3(apex.x, topY, apex.z) };
}

/* A curl: a conical spiral (wide at the scalp, rising to a point) wrapped in a tube that is thicker than the gap
   between its turns, so it reads as one solid knot from any side, with no hole in the middle. */
const CURL_R = 0.0078, CURL_H = 0.0085, CURL_TUBE = 0.0046, CURL_SPAN = CURL_R + CURL_TUBE; // in-plane radius before scaling
class Coil extends THREE.Curve {
  getPoint(u, target = new THREE.Vector3()) {
    const a = u * Math.PI * 2 * 2.2, r = CURL_R * (1 - 0.55 * u);
    return target.set(Math.cos(a) * r, Math.sin(a) * r, CURL_H * (u - 0.25));
  }
}
function curlGeometry(segs, radial) {
  const curve = new Coil(), geo = new THREE.TubeGeometry(curve, segs, 1, radial, false);
  const pos = geo.attributes.position, c = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    /* thick along the body, closed at both ends */
    const w = CURL_TUBE * (1 - 0.35 * u) * Math.sqrt(Math.min(1, u * 9)) * Math.sqrt(Math.min(1, (1 - u) * 5));
    curve.getPointAt(u, c);
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      v.fromBufferAttribute(pos, k).sub(c).multiplyScalar(w).add(c);
      pos.setXYZ(k, v.x, v.y, v.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/* Dark layer that carries the hairline (crisper than vertex paint on the low-poly skull). */
function buildHairShell(skull) {
  const NS = 72, NR = 12, a0 = 36 * DEG, pos = [], index = [];
  for (let i = 0; i <= NS; i++) {
    const a = a0 + ((Math.PI * 2 - 2 * a0) * i) / NS;
    const lo = hairBottom(a), hi = Math.max(lo + 0.004, capEdgeY(a) + 0.014);
    for (let j = 0; j <= NR; j++) {
      const t = j / NR, y = lerp(lo, hi, t * t * (1.6 - 0.6 * t)), h = skull.radial(y, a);   // rows closer near the nape
      const p = h ? h.p.addScaledVector(h.n, lerp(0.0012, 0.0028, sstep(0, 0.25, t))) : new THREE.Vector3(Math.sin(a) * 0.16, y, Math.cos(a) * 0.16);
      pos.push(p.x, p.y, p.z);
    }
  }
  for (let i = 0; i < NS; i++) {
    for (let j = 0; j < NR; j++) {
      const a = i * (NR + 1) + j, b = a + NR + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(index); geo.computeVertexNormals();
  return geo;
}

/* Curls cover the hair under the cap: full size up under the cap's band (each one sized so its top stays under the
   cap edge, so none shows on the band or the brim root), smaller and tighter lower down the back of the head, to the
   nape line. They leave a clear path for the glasses' temple arms (`avoid`: the frame geometry). Two meshes: the
   small curls use a lighter copy of the curl. */
function buildCurls(head, low, avoid = null) {
  const rnd = rand(20260611), spots = [], gap = low ? 0.021 : 0.0158;
  const arms = [];
  if (avoid && avoid.attributes && avoid.attributes.position) {
    const pa = avoid.attributes.position, step = Math.max(1, Math.floor(pa.count / 900));
    for (let i = 0; i < pa.count; i += step) {
      const v = new THREE.Vector3().fromBufferAttribute(pa, i);
      if (Math.abs(headAngle(v.x, v.z)) > 40 * DEG) arms.push(v); // the temples (the rims and bridge are in front)
    }
  }
  for (let tries = 0; tries < (low ? 9000 : 16000); tries++) {
    const a = (rnd() * 2 - 1) * Math.PI, d = Math.abs(a) / DEG;
    if (d < 38) continue;
    /* the outer quarter of a curl may tuck under the cap's edge (it is lower than the band there); the rest stays below */
    const top = capEdgeY(a) - 0.002, lo = hairBottom(a) + 0.0045, hi = top - 0.6 * CURL_SPAN * 0.6;
    if (lo >= hi) continue;
    const y = lerp(lo, hi, Math.pow(rnd(), 0.85)), size = lerp(0.55, 1, sstep(K.nape + 0.012, 0.505, y));
    const k = Math.min(size * (0.85 + rnd() * 0.35), (top - y) / (0.75 * CURL_SPAN));
    if (k < 0.6 * size) continue;
    const h = head.radial(y, a);
    if (!h) continue;
    if (spots.some((s) => s.p.distanceToSquared(h.p) < (gap * (k + s.k) * 0.5) ** 2)) continue;
    const clear = 0.003 + 0.6 * CURL_SPAN * k;   // where a curl rises above the temple arm
    if (arms.some((v) => v.distanceToSquared(h.p) < clear * clear)) continue;
    h.k = k;
    spots.push(h);
  }
  const big = { geo: curlGeometry(low ? 26 : 34, low ? 5 : 6), matrices: [] }, small = { geo: curlGeometry(low ? 16 : 22, low ? 4 : 5), matrices: [] };
  const q = new THREE.Quaternion(), roll = new THREE.Quaternion(), z = new THREE.Vector3(0, 0, 1), m = new THREE.Matrix4();
  for (const s of spots) {
    q.setFromUnitVectors(z, s.n);
    roll.setFromAxisAngle(z, rnd() * Math.PI * 2);
    const k = s.k;
    const front = 1 - 0.2 * sstep(70, 50, Math.abs(headAngle(s.p.x, s.p.z)) / DEG);
    m.compose(s.p.clone().addScaledVector(s.n, 0.0015 * front * Math.min(1, k)), q.clone().multiply(roll), new THREE.Vector3(k * front, k * front, k * 0.9 * front));
    (k > 0.75 ? big : small).matrices.push(m.clone());
  }
  return [big, small];
}

function buildGlasses(head, eyes) {
  /* Arthur's frames are clear, chunky acetate with a soft square shape (not round): a superellipse lens,
     slightly wider at the top than at the bottom, drawn as a closed tube with a flat lens inside. */
  const A = 0.055, B = 0.047, N = 3.0, TAPER = 0.06, tube = 0.0047, tilt = 0.13, frame = [], lenses = [];
  const sp = (t) => {
    const c = Math.cos(t), s = Math.sin(t);
    const y = B * Math.sign(s) * Math.pow(Math.abs(s), 2 / N);
    const x = A * Math.sign(c) * Math.pow(Math.abs(c), 2 / N) * (1 + TAPER * y / B);
    return [x, y];
  };
  const loop = (scale, n) => Array.from({ length: n }, (_, k) => sp((k / n) * Math.PI * 2)).map(([x, y]) => [x * scale, y * scale]);
  const mats = eyes.centres.map((e) => {
    const side = Math.sign(e.x);
    return new THREE.Matrix4().compose(
      new THREE.Vector3(e.x, e.y - 0.002, eyes.front + 0.016),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, side * tilt, 0)),
      new THREE.Vector3(1, 1, 1));
  });
  const at = (i, x, y) => new THREE.Vector3(x, y, 0).applyMatrix4(mats[i]);
  eyes.centres.forEach((e, i) => {
    const side = Math.sign(e.x);
    const ring = loop(1, 72).map(([x, y]) => at(i, x, y));
    frame.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ring, true), 96, tube, 8, true)]);
    const shape = new THREE.Shape(loop(0.97, 48).map(([x, y]) => new THREE.Vector2(x, y)));
    lenses.push([new THREE.ShapeGeometry(shape, 6).applyMatrix4(mats[i])]);
    /* temple: hinge at the outer top corner, along the side of the head, over the ear, then down behind it */
    const [hx, hy] = sp(14 * DEG);
    const start = at(i, side * hx, hy);
    const pts = [start, start.clone().add(new THREE.Vector3(side * 0.007, 0.001, -0.011))];
    for (let k = 0; k <= 6; k++) {
      const s = k / 6, a = side * lerp(48, 102, s) * DEG, y = lerp(start.y + 0.004, 0.622, sstep(0, 0.7, s));
      const h = head.radial(y, a);
      if (h) pts.push(h.p.addScaledVector(h.n, 0.0072));
    }
    const drop = head.radial(0.6, side * 114 * DEG);
    if (drop) pts.push(drop.p.addScaledVector(drop.n, 0.006));
    frame.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.0036, 6)]);
  });
  const li = eyes.centres[0].x < 0 ? 0 : 1, ri = 1 - li;
  const [bx, by] = sp(24 * DEG);
  const pl = at(li, bx, by), pr = at(ri, -bx, by);
  const mid = pl.clone().add(pr).multiplyScalar(0.5).add(new THREE.Vector3(0, 0.005, 0.005));
  frame.push([new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(pl, mid, pr), 14, 0.0042, 6)]);
  return { frame: merge(frame), lenses: merge(lenses) };
}

/* Mouth: a strip on the face whose two edges morph between a closed smile and an open "hi". */
function makeMouth(head) {
  const NX = 15, NY = 11, x0 = -0.075, x1 = 0.075, y0 = 0.4, y1 = 0.49, depth = new Float32Array(NX * NY);
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      const x = lerp(x0, x1, i / (NX - 1)), y = lerp(y0, y1, j / (NY - 1)), h = head.cast(x, y, 0.4, 0, 0, -1, 0.4);
      depth[j * NX + i] = h ? h.p.z : 0.13;
    }
  }
  const zAt = (x, y) => {
    const fx = clamp((x - x0) / (x1 - x0)) * (NX - 1), fy = clamp((y - y0) / (y1 - y0)) * (NY - 1);
    const i = Math.min(NX - 2, Math.floor(fx)), j = Math.min(NY - 2, Math.floor(fy)), u = fx - i, v = fy - j;
    const z = (a, b) => depth[b * NX + a];
    return lerp(lerp(z(i, j), z(i + 1, j), u), lerp(z(i, j + 1), z(i + 1, j + 1), u), v);
  };
  const COLS = 23, ROWS = 3, pos = new Float32Array(COLS * ROWS * 3), col = new Float32Array(COLS * ROWS * 3), index = [];
  const dark = new THREE.Color(C.mouth), inner = new THREE.Color(C.mouthIn);
  for (let r = 0; r < ROWS; r++) {
    const c = r === ROWS - 1 ? inner : dark;
    for (let i = 0; i < COLS; i++) col.set([c.r, c.g, c.b], (r * COLS + i) * 3);
  }
  for (let r = 0; r < ROWS - 1; r++) {
    for (let i = 0; i < COLS - 1; i++) {
      const a = r * COLS + i, b = a + 1, d = a + COLS, e = d + 1;
      index.push(a, d, b, b, d, e);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(index);
  let last = '';
  function shape(smile, open) {
    const key = smile.toFixed(3) + open.toFixed(3);
    if (key === last) return;
    last = key;
    const w = K.mouthW * (1 + 0.14 * smile + 0.06 * open);
    for (let i = 0; i < COLS; i++) {
      const u = (i / (COLS - 1)) * 2 - 1, edge = 1 - u * u, x = u * w;
      const yTop = K.mouthY + (0.0035 + 0.0125 * smile) * u * u - 0.0015 * smile + 0.0035 * open * edge;
      const th = 0.0011 + 0.0052 * Math.pow(edge, 0.6) * (0.75 + 0.35 * smile);
      const yLow = yTop - th - 0.027 * open * Math.pow(edge, 0.75);
      for (let r = 0; r < ROWS; r++) {
        const y = lerp(yTop, yLow, r / (ROWS - 1)), k = (r * COLS + i) * 3;
        pos[k] = x; pos[k + 1] = y; pos[k + 2] = zAt(x, y) + 0.0024 + 0.0012 * edge;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  }
  shape(0.55, 0);
  return { geo, shape };
}

/* ------------------------------------------------------------------ materials */

const glslVec = (a, sx = 1) => `vec3(${(a[0] * sx).toFixed(4)}, ${a[1].toFixed(4)}, ${a[2].toFixed(4)})`;
const HEAD_GLSL = /* glsl */ `
uniform vec3 uHeadRot;
uniform vec3 uPivot;
uniform vec4 uNeck;
uniform vec2 uBlink;
mat3 avRotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 avRotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 avRotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
float avHeadWeight(vec3 p) {
  float w = smoothstep(uNeck.x, uNeck.y, p.y);
  float shoulders = 1.0 - smoothstep(uNeck.z, uNeck.w, abs(p.x));
  return w * mix(shoulders, 1.0, smoothstep(uNeck.y - 0.012, uNeck.y + 0.004, p.y));
}
`;
/* Arms: uArmL / uArmR = (shoulder forward, shoulder in, shoulder twist, elbow bend) for x > 0 / x < 0,
   uTwist = forearm turn (left, right), uLegs = (hip, knee). All zero is the standing rest pose. */
const POSE_GLSL = /* glsl */ `
attribute vec4 avJoint;
uniform vec4 uArmL;
uniform vec4 uArmR;
uniform vec2 uTwist;
uniform vec2 uLegs;
vec3 avPose(vec3 p, inout mat3 m) {
  float ws = abs(avJoint.x);
  if (ws > 0.0) {
    float sd = avJoint.x < 0.0 ? -1.0 : 1.0;
    vec4 a = sd > 0.0 ? uArmL : uArmR;
    float tw = sd > 0.0 ? uTwist.x : uTwist.y;
    vec3 S = sd > 0.0 ? ${glslVec(J.shoulder)} : ${glslVec(J.shoulder, -1)};
    vec3 E = sd > 0.0 ? ${glslVec(J.elbow)} : ${glslVec(J.elbow, -1)};
    mat3 re = avRotX(a.w * avJoint.y) * avRotY(sd * tw * avJoint.y);
    mat3 rs = avRotY(sd * a.z * ws) * avRotZ(sd * a.y * ws) * avRotX(a.x * ws);
    p = S + rs * (E + re * (p - E) - S);
    m = rs * re;
  }
  if (avJoint.z > 0.0) {
    vec3 H = ${glslVec(J.hip)}, K = ${glslVec(J.knee)};
    mat3 rk = avRotX(uLegs.y * avJoint.w), rh = avRotX(uLegs.x * avJoint.z);
    p = H + rh * (K + rk * (p - K) - H);
    m = rh * rk;
  }
  return p;
}
`;

/* Vertex shader patch: the neck turn (head), the blink squash (eyes) and the seated pose (body).
   The model has no skeleton, so every joint is a weighted rotation around a fixed pivot. */
function patchShader(material, U, { head = false, blink = false, pose = false } = {}) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + HEAD_GLSL + (pose ? POSE_GLSL : ''))
      .replace('#include <beginnormal_vertex>', [
        'vec3 avP = position;',
        blink ? 'avP.y = uBlink.x + (avP.y - uBlink.x) * uBlink.y;' : '',
        head ? 'float avW = avHeadWeight(avP);' : '',
        'mat3 avB = mat3(1.0);',
        pose ? 'avP = avPose(avP, avB);' : '',
        head ? 'mat3 avM = avRotY(uHeadRot.y * avW) * avRotX(uHeadRot.x * avW) * avRotZ(uHeadRot.z * avW);' : 'mat3 avM = mat3(1.0);',
        'vec3 objectNormal = avM * avB * normal;',
        '#ifdef USE_TANGENT',
        'vec3 objectTangent = avM * avB * tangent.xyz;',
        '#endif',
      ].join('\n'))
      .replace('#include <begin_vertex>', 'vec3 transformed = uPivot + avM * (avP - uPivot);');
  };
  material.customProgramCacheKey = () => 'arthur' + (head ? '-head' : '') + (blink ? '-blink' : '') + (pose ? '-pose' : '');
  return material;
}

function makeMaterials(low) {
  const Std = THREE.MeshStandardMaterial, Phys = low ? Std : THREE.MeshPhysicalMaterial;
  const fabric = (extra) => (low ? new Std({ ...extra, roughness: 0.82 }) : new Phys({ roughness: 0.8, sheen: 0.35, sheenRoughness: 0.8, sheenColor: new THREE.Color(0x5a5f68), ...extra }));
  return {
    painted: new Std({ vertexColors: true, roughness: 0.6, metalness: 0 }),
    face: new Std({ vertexColors: true, roughness: 0.55, metalness: 0 }),
    eyes: low ? new Std({ color: C.eye, roughness: 0.18 }) : new Phys({ color: C.eye, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06 }),
    jeans: low
      ? new Std({ map: denimTexture(true), roughness: 0.9 })
      : new Phys({ map: denimTexture(false), roughness: 0.86, sheen: 0.3, sheenRoughness: 0.9, sheenColor: new THREE.Color(0x9fb4d0) }),
    upper: new Std({ map: sneakerTexture(low), roughness: 0.5 }),
    tee: fabric({ color: C.tee, side: THREE.DoubleSide }),
    teeBody: fabric({ color: C.tee }),
    collar: fabric({ color: C.collar }),
    cap: fabric({ vertexColors: true, side: THREE.DoubleSide }),
    curls: new Std({ color: C.hair, roughness: 0.55 }),
    hair: new Std({ color: C.hair, roughness: 0.85 }),
    frame: low
      ? new Std({ color: C.rim, roughness: 0.25, transparent: true, opacity: 0.58 })
      : new Phys({ color: C.rim, roughness: 0.18, clearcoat: 1, transparent: true, opacity: 0.58 }),
    lenses: new Std({ color: C.lens, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.08, depthWrite: false }),
    mouth: new Std({ vertexColors: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  };
}

/* ------------------------------------------------------------------ build the dressed avatar */

/* `pause` is awaited between the big steps, so the caller can let the page breathe (each step is one short task). */
async function dress(gltf, low, pause = () => Promise.resolve()) {
  gltf.scene.updateMatrixWorld(true);
  const list = [];
  gltf.scene.traverse((o) => { if (o.isMesh) list.push({ name: o.name || o.parent?.name, geo: bake(o) }); });
  const P = identify(list);
  reshape(P);
  await pause();

  /* measurements taken from the geometry itself */
  const ep = P.eyes.attributes.position.array, sides = [[0, 0, 0, 0], [0, 0, 0, 0]];
  let front = -Infinity;
  for (let i = 0; i < ep.length; i += 3) {
    const s = sides[ep[i] < 0 ? 0 : 1]; s[0] += ep[i]; s[1] += ep[i + 1]; s[2] += ep[i + 2]; s[3]++;
    front = Math.max(front, ep[i + 2]);
  }
  const eyes = { centres: sides.map((s) => new THREE.Vector3(s[0] / s[3], s[1] / s[3], s[2] / s[3])), front };
  P.eyes.computeBoundingBox();
  const blinkY = (P.eyes.boundingBox.min.y + P.eyes.boundingBox.max.y) / 2;

  const skull = new Surface().add(P.head_arms, (x, y) => y > 0.355).build();
  const head = new Surface()
    .add(P.head_arms, (x, y) => y > 0.355)
    .add(P.face_details, (x, y) => y > 0.45)
    .build();
  const body = new Surface()
    .add(P.head_arms, (x, y) => y > 0.3 && y < 0.43)
    .add(P.torso_hands, (x, y) => y > 0.3)
    .build();
  const arms = [armFrame(P.head_arms, -1), armFrame(P.head_arms, 1)];
  await pause();

  /* vertex paint */
  paint(P.head_arms, (x, y, z) => {
    const isHead = y > 0.39 || (y > K.neckline + 0.0095 && Math.abs(x) < 0.088);
    if (!isHead) return armS(arms, x, y, z) < -0.03 ? C.tee : C.skin;   // the skin edge stays inside the sleeve
    const a = headAngle(x, z);
    return y > Math.min(hairBottom(a), capEdgeY(a)) + 0.012 ? C.hair : C.skin;
  });
  paint(P.face_details, (x, y, z) => {
    if (Math.abs(x) > 0.12 && z < 0.08) return C.skin;          // ears
    if (y > 0.597 && z > 0.06) return C.brow;                   // brows
    return C.skin;                                              // nose
  });
  paint(P.torso_hands, (x) => (Math.abs(x) > 0.2 ? C.skin : C.tee));
  /* the jeans replace the model's shorts, its belt ring and the legs under them */
  const waist = new Surface().add(P.torso_hands, (x, y) => y > 0 && y < 0.27 && Math.abs(x) < 0.2).build(16);
  cull(P.face_details, (x, y) => y < 0.2);
  cull(P.torso_hands, (x, y) => y < 0 && Math.abs(x) < 0.195);

  const U = {
    uHeadRot: { value: new THREE.Vector3() },
    uPivot: { value: new THREE.Vector3(...K.pivot) },
    uNeck: { value: new THREE.Vector4(...K.neck) },
    uBlink: { value: new THREE.Vector2(blinkY, 1) },
    uArmL: { value: new THREE.Vector4() },
    uArmR: { value: new THREE.Vector4() },
    uTwist: { value: new THREE.Vector2() },
    uLegs: { value: new THREE.Vector2() },
  };
  const M = makeMaterials(low);
  patchShader(M.painted, U, { head: true, pose: true }); patchShader(M.teeBody, U, { head: true, pose: true });
  patchShader(M.face, U, { head: true }); patchShader(M.eyes, U, { head: true, blink: true });
  patchShader(M.jeans, U, { pose: true }); patchShader(M.upper, U, { pose: true }); patchShader(M.tee, U, { pose: true });
  await pause();

  poseWeights(P.head_arms, 'arms'); poseWeights(P.torso_hands, 'torso');
  for (const k of ['shorts', 'boots']) if (P[k]) poseWeights(P[k], 'legs');   // the chair and desk still fit these
  const teeHem = poseWeights(buildTeeHem(waist, low), 'torso');
  const seated = seatedLandmarks(P, teeHem);
  const sleeveShell = buildSleeves(P.head_arms, arms);
  const sleeves = poseWeights(merge([[sleeveShell], ...buildSleeveHems(sleeveShell, arms)]), 'arms');
  await pause();

  /* jeans, sneakers, socks and belt */
  const shoe = buildShoe(low), pants = buildJeans(shoe.surf, low), trims = [];
  for (const [g, hex] of shoe.trims) trims.push([g, hex], [mirrorX(g), hex]);
  const jeans = poseWeights(pants.jeans, 'legs');
  const shoes = poseWeights(mergeUV([shoe.upper, mirrorX(shoe.upper)]), 'legs');
  const outfit = poseWeights(merge(trims.concat(pants.trims)), 'legs');
  await pause();

  const rig = new THREE.Group();
  const add = (geo, mat, parent = rig, order = 0) => {
    if (!geo) return null;
    const m = new THREE.Mesh(geo, mat); m.renderOrder = order; m.matrixAutoUpdate = false; parent.add(m); return m;
  };
  add(splitTee(P.head_arms), [M.teeBody, M.painted]);
  add(P.face_details, M.face);
  add(P.eyes, M.eyes);
  add(splitTee(P.torso_hands), [M.teeBody, M.painted]);
  add(jeans, M.jeans);
  add(shoes, M.upper);
  add(outfit, M.painted);
  add(sleeves, M.tee);
  add(teeHem, M.tee);
  add(buildCollar(body), M.collar);
  for (const k of ['shorts', 'hem_front', 'hem_back', 'boots']) if (P[k]) P[k].dispose();

  const headPivot = new THREE.Group(), headInner = new THREE.Group();
  headPivot.position.set(...K.pivot); headPivot.rotation.order = 'YXZ';
  headInner.position.set(-K.pivot[0], -K.pivot[1], -K.pivot[2]);
  headPivot.add(headInner); rig.add(headPivot);

  const cap = buildCap(skull);
  add(buildHairShell(skull), M.hair, headInner);
  add(cap.geo, M.cap, headInner);
  await pause();
  const glasses = buildGlasses(head, eyes);
  const inst = buildCurls(skull, low, glasses.frame).map((curls) => {
    const im = new THREE.InstancedMesh(curls.geo, M.curls, curls.matrices.length);
    curls.matrices.forEach((m, i) => im.setMatrixAt(i, m));
    im.matrixAutoUpdate = false; im.computeBoundingSphere(); headInner.add(im);
    return im;
  });
  await pause();
  add(glasses.frame, M.frame, headInner, 2);
  add(glasses.lenses, M.lenses, headInner, 3);
  const mouth = makeMouth(head);
  add(mouth.geo, M.mouth, headInner, 1);

  const capTop = cap.top.clone();
  const chin = new THREE.Vector3(...K.chin);
  return {
    rig, headPivot, headInner, U, mouth, seated,
    anchor: capTop.clone().add(chin).multiplyScalar(0.5),
    headSpan: capTop.y - chin.y,
    capTop: capTop.add(new THREE.Vector3(0, 0.004, 0)),
    gaze: new THREE.Vector3(0, eyes.centres[0].y, eyes.front),
  };
}

/* Where the seated, typing body ends up: soles, the underside of the seat, his back (the chair back clears the
   lower tee, which hangs out past the body) and the fingertips. */
function seatedLandmarks(P, tee) {
  const pose = { arm: DESK.arm, twist: DESK.twist, legs: DESK.legs };
  const soles = posedBounds(P.boots || P.torso_hands, pose, () => true);
  const seat = posedBounds(P.shorts || P.torso_hands, pose, (x, y, z) => z < 0.02 && y < 0.02);
  const hands = [1, -1].map((sd) => posedBounds(P.torso_hands, pose, (x, y) => x * sd > 0.2 && y < 0.02));
  const back = posedBounds(P.torso_hands, pose, (x, y) => y > 0 && y < 0.3 && Math.abs(x) < 0.15);
  const hem = posedBounds(tee, pose, () => true);
  return {
    floor: soles.box.min.y, seat: seat.box.min.y, seatBack: seat.box.min.z, back: Math.min(back.box.min.z, hem.box.min.z + 0.02),
    hands: hands.map((h) => h.centre), handLow: Math.min(hands[0].box.min.y, hands[1].box.min.y),
    reach: Math.max(hands[0].box.max.z, hands[1].box.max.z),
  };
}

/* ------------------------------------------------------------------ the desk ("What I do") */

const FURN = {
  top: 0xd7dde6, edge: 0xb9c2ce, leg: 0x1b212c, panel: 0x161b24, bezel: 0x0d1016, stand: 0x2a3140,
  kbBase: 0x1f2531, key: 0xc7cfda, keyAccent: 0x3ee6ff, mouse: 0xdfe5ec, mug: 0x2fc9e6, mugIn: 0x3b2418,
  seat: 0x4a586e, seatEdge: 0x3a465a, chairBase: 0x5b677a, caster: 0x101318, screenOff: 0x0b1220,
};

/* A box with its transform baked in (the merged furniture is one static mesh). */
function block(w, h, d, x, y, z, rx = 0, ry = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx || ry) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')));
  return g.translate(x, y, z);
}

function radialTexture(stops, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d'), grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, colour] of stops) grad.addColorStop(at, colour);
  g.fillStyle = grad; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* Camera axes for the desk shot (az from +z towards +x, el upwards). */
function deskAxes() {
  const dir = new THREE.Vector3(Math.sin(DESK.az) * Math.cos(DESK.el), Math.sin(DESK.el), Math.cos(DESK.az) * Math.cos(DESK.el));
  const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
  return { dir, right, up: dir.clone().cross(right).normalize() };
}

function buildDesk(A, aspect = 16 / 9) {
  const L = A.seated, hands = L.hands;
  const kb = {
    x: (hands[0].x + hands[1].x) / 2, z: (hands[0].z + hands[1].z) / 2 - 0.012,
    top: L.handLow - 0.004, w: 0.37, d: 0.125,
  };
  const deskTop = kb.top - 0.026, thick = 0.034, floor = L.floor;
  const front = Math.min(kb.z - kb.d / 2 - 0.05, L.reach - 0.17), depth = 0.7, back = front + depth;
  const dx0 = -0.78, dx1 = 0.66, legH = deskTop - thick - floor;

  /* desk: top with a lighter edge band, four legs, a back panel */
  const parts = [
    [block(dx1 - dx0, thick, depth, (dx0 + dx1) / 2, deskTop - thick / 2, front + depth / 2), FURN.top],
    [block(dx1 - dx0 + 0.004, thick * 0.42, 0.006, (dx0 + dx1) / 2, deskTop - thick * 0.62, front - 0.001), FURN.edge],
    [block(dx1 - dx0 - 0.14, legH * 0.42, 0.012, (dx0 + dx1) / 2, deskTop - thick - legH * 0.21, back - 0.06), FURN.panel],
  ];
  for (const x of [dx0 + 0.045, dx1 - 0.045]) {
    for (const z of [front + 0.05, back - 0.05]) parts.push([block(0.036, legH, 0.036, x, floor + legH / 2, z), FURN.leg]);
  }

  /* keyboard: base and key caps, with one accent key */
  parts.push([block(kb.w, 0.016, kb.d, kb.x, deskTop + 0.008, kb.z, -0.06), FURN.kbBase]);
  const cols = 14, rows = 5, kw = (kb.w - 0.03) / cols, kd = (kb.d - 0.026) / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (r === rows - 1 && c > 3 && c < 10) { if (c === 4) parts.push([block(kw * 6 - 0.004, 0.008, kd - 0.004, kb.x - kb.w / 2 + 0.015 + kw * 7, deskTop + 0.02 - 0.003 * r, kb.z + kb.d / 2 - 0.013 - kd * (r + 0.5)), FURN.key]); continue; }
      const accent = r === 2 && c === cols - 1;
      parts.push([block(kw - 0.0045, 0.008, kd - 0.0045, kb.x - kb.w / 2 + 0.015 + kw * (c + 0.5), deskTop + 0.02 - 0.003 * r, kb.z + kb.d / 2 - 0.013 - kd * (r + 0.5)), accent ? FURN.keyAccent : FURN.key]);
    }
  }

  /* mouse on the right, mug on the left */
  const mouse = new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  mouse.scale(0.03, 0.02, 0.048).translate(hands[1].x - 0.2, deskTop, kb.z + 0.01);
  parts.push([mouse, FURN.mouse]);
  const mugX = dx1 - 0.2, mugZ = kb.z + 0.2;
  parts.push([new THREE.CylinderGeometry(0.037, 0.033, 0.088, 22, 1, true).translate(mugX, deskTop + 0.044, mugZ), FURN.mug]);
  parts.push([new THREE.CylinderGeometry(0.033, 0.033, 0.004, 22).translate(mugX, deskTop + 0.002, mugZ), FURN.mug]);
  parts.push([new THREE.CylinderGeometry(0.034, 0.034, 0.003, 22).translate(mugX, deskTop + 0.074, mugZ), FURN.mugIn]);
  const handle = new THREE.TorusGeometry(0.022, 0.0065, 8, 18, Math.PI);
  handle.rotateZ(-Math.PI / 2).translate(mugX + 0.036, deskTop + 0.046, mugZ);
  parts.push([handle, FURN.mug]);

  /* monitor: housing, neck, foot; the screen is its own mesh */
  const SH = 0.37, SW = Math.min(0.76, SH * aspect), mon = new THREE.Group();
  const monX = 0.06, monZ = back - 0.22, monY = deskTop + 0.15 + SH / 2;
  mon.position.set(monX, monY, monZ);
  mon.rotation.y = -DESK.monitorTurn;
  mon.updateMatrix(); mon.updateMatrixWorld(true);
  const toMon = (g) => g.applyMatrix4(mon.matrix);
  parts.push([toMon(block(SW + 0.03, SH + 0.03, 0.024, 0, 0, 0.004)), FURN.bezel]);
  parts.push([toMon(block(SW * 0.55, SH * 0.6, 0.03, 0, 0, 0.028)), FURN.bezel]);
  parts.push([toMon(block(0.04, 0.17, 0.022, 0, -SH / 2 - 0.055, 0.05)), FURN.stand]);
  parts.push([block(0.24, 0.012, 0.16, monX + Math.sin(-DESK.monitorTurn) * 0.04, deskTop + 0.006, monZ + Math.cos(DESK.monitorTurn) * 0.04, 0, -DESK.monitorTurn), FURN.stand]);

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.04 });
  const group = new THREE.Group();
  const furniture = new THREE.Mesh(merge(parts), material);
  group.add(furniture);

  const screenMat = new THREE.MeshBasicMaterial({ color: FURN.screenOff, toneMapped: false });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(SW, SH).rotateY(Math.PI).translate(0, 0, -0.0085), screenMat);
  mon.add(screen);
  group.add(mon);

  /* a soft pool of light on the floor and a contact shadow under the desk and chair */
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: radialTexture([[0, 'rgba(120,205,255,0.26)'], [0.45, 'rgba(70,150,230,0.1)'], [1, 'rgba(40,90,180,0)']]), transparent: true, depthWrite: false, toneMapped: false }));
  glow.position.set((dx0 + dx1) / 2, floor + 0.001, (front + back) / 2 - 0.12);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.25).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: radialTexture([[0, 'rgba(0,0,0,0.5)'], [0.6, 'rgba(0,0,0,0.22)'], [1, 'rgba(0,0,0,0)']]), transparent: true, depthWrite: false, toneMapped: false }));
  shadow.position.set((dx0 + dx1) / 2, floor + 0.002, (front + back) / 2 - 0.15);
  glow.renderOrder = -2; shadow.renderOrder = -1;
  group.add(glow, shadow);

  /* office chair; it lives in the rig so it turns with him */
  const seatY = L.seat - 0.002, seatZ0 = L.seatBack - 0.03, seatZ1 = seatZ0 + 0.4, seatZ = (seatZ0 + seatZ1) / 2;
  const chairParts = [
    [block(0.42, 0.05, seatZ1 - seatZ0, 0, seatY - 0.025, seatZ), FURN.seat],
    [block(0.4, 0.36, 0.045, 0, seatY + 0.27, L.back - 0.04, -0.1), FURN.seatEdge],
    [block(0.05, 0.16, 0.03, 0, seatY + 0.06, L.back - 0.05), FURN.chairBase],
    [new THREE.CylinderGeometry(0.022, 0.022, Math.max(0.02, seatY - 0.05 - floor - 0.06), 12).translate(0, (seatY - 0.05 + floor + 0.06) / 2, seatZ), FURN.chairBase],
  ];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3, ex = Math.sin(a) * 0.2, ez = Math.cos(a) * 0.2;
    chairParts.push([block(0.024, 0.02, 0.2, ex / 2, floor + 0.05, seatZ + ez / 2, 0, a), FURN.chairBase]);
    chairParts.push([new THREE.SphereGeometry(0.019, 10, 8).translate(ex, floor + 0.02, seatZ + ez), FURN.caster]);
  }
  const chair = new THREE.Mesh(merge(chairParts), material);

  /* framing: the outline of the furniture, the chair and his head, measured along the desk camera's axes */
  const ax = deskAxes(), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity], v = new THREE.Vector3();
  const take = (x, y, z) => {
    v.set(x, y, z);
    const r = v.dot(ax.right), u = v.dot(ax.up);
    lo[0] = Math.min(lo[0], r); hi[0] = Math.max(hi[0], r); lo[1] = Math.min(lo[1], u); hi[1] = Math.max(hi[1], u);
  };
  for (const g of [furniture.geometry, chair.geometry]) {
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) take(p[i], p[i + 1], p[i + 2]);
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    take(A.anchor.x + Math.sin(a) * 0.2, A.anchor.y + Math.cos(a) * 0.22, A.anchor.z);
    take(A.anchor.x, A.anchor.y + Math.cos(a) * 0.22, A.anchor.z + Math.sin(a) * 0.2);
  }
  const centre = ax.right.clone().multiplyScalar((lo[0] + hi[0]) / 2).addScaledVector(ax.up, (lo[1] + hi[1]) / 2);
  const w = hi[0] - lo[0], h = hi[1] - lo[1];
  group.visible = false; chair.visible = false;
  return {
    group, chair, screenMat, centre, extent: { w, h }, ready: false,
    monitor: new THREE.Vector3(monX, monY, monZ), monitorSize: [SW, SH],
  };
}

/* The picture for the monitor: [data-desk-screen] (or the first image) inside the desk stage. */
const screenImg = (stage) => stage && (stage.querySelector('[data-desk-screen]') || stage.querySelector('img'));
function screenAspect(img) {
  const w = img ? img.naturalWidth || +img.getAttribute('width') : 0, h = img ? img.naturalHeight || +img.getAttribute('height') : 0;
  return w > 0 && h > 0 ? clamp(w / h, 1.25, 2.4) : 16 / 9;
}

/* Loads the monitor picture; resolves to true once the screen shows it. */
function loadScreen(state) {
  const D = state.desk, img = screenImg(state.stageEl);
  let url = SCREEN_URL.href;
  if (img) {
    try {
      const u = new URL(img.currentSrc || img.getAttribute('src'), document.baseURI);
      if (u.origin === location.origin || u.protocol === 'data:') url = u.href;
    } catch (e) { /* keep the default */ }
  }
  return new THREE.TextureLoader().loadAsync(url).then((tex) => {
    if (state.disposed) { tex.dispose(); return false; }
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = state.low ? 2 : Math.min(8, state.renderer.capabilities.getMaxAnisotropy());
    const [sw, sh] = D.monitorSize, r = tex.image.width / tex.image.height, screen = sw / sh;
    /* cover the screen: crop the long side of the picture, keep its top edge */
    if (r > screen) { tex.repeat.set(screen / r, 1); tex.offset.set(0, 0); } else { tex.repeat.set(1, r / screen); tex.offset.set(0, 1 - r / screen); }
    D.screenMat.map = tex; D.screenMat.color.set(0xeeeeee); D.screenMat.needsUpdate = true;
    D.ready = true;
    return true;
  });
}

/* ------------------------------------------------------------------ runtime */

let S = null;                                   // the single live instance
let pendingShot = { name: 'hero', t: 0, next: null }; // a setShot() that arrived before mount()

function fail(reason) {
  document.dispatchEvent(new CustomEvent('avatar:fail', { detail: { reason } }));
}

function mount(host, { still = null, lowPower = false, onFrame = null, desk = null } = {}) {
  if (S) return S.mounted;
  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  if (!host || reducedQuery.matches) {
    fail(host ? 'reduced-motion' : 'no-host');
    return Promise.resolve(false);
  }
  const state = S = {
    host, still, low: !!lowPower, onFrame, disposed: false, ready: false, paused: false,
    shot: { ...pendingShot }, look: null, pointer: null, idleAt: performance.now() + 6000,
    touch: null, touchPoint: null, hiAt: -1e9, hold: null, nextBlink: Infinity, blinkQueue: [],
    yaw: 0, pitch: 0, roll: 0, torso: 0, time: 0, opacity: NaN, headXY: [NaN, NaN], cleanups: [],
    stageEl: desk || document.querySelector('[data-desk-anchor]') || document.querySelector('.desk-stage'),
    reduced: false, moveAt: -1e9, focus: 0, glanceAt: 0, readAt: 0, read: [0, 0], typing: 0, scrollY: NaN,
  };
  const onReduced = () => { state.reduced = reducedQuery.matches; };
  reducedQuery.addEventListener?.('change', onReduced);
  state.cleanups.push(() => reducedQuery.removeEventListener?.('change', onReduced));
  let settle;
  state.mounted = new Promise((resolve) => { settle = resolve; });
  state.settle = (v) => settle(v);
  const timer = setTimeout(() => { if (!state.ready) abort('timeout'); }, LOAD_TIMEOUT);
  function abort(reason) {
    if (state.disposed) return;
    clearTimeout(timer);
    teardown(state);
    fail(reason);
    settle(false);
  }
  state.abort = abort;

  (async () => {
    const canvas = document.createElement('canvas');
    canvas.className = 'avatar-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'display:block;width:100%;height:100%;opacity:0';
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, state.low ? 1.5 : 1.75));
    renderer.debug.checkShaderErrors = false;  // no synchronous link-status reads; a broken frame is caught below
    state.renderer = renderer; state.canvas = canvas;
    const onLost = (e) => { e.preventDefault(); abort('context-lost'); };
    canvas.addEventListener('webglcontextlost', onLost);
    state.cleanups.push(() => canvas.removeEventListener('webglcontextlost', onLost));

    let meshopt = false;
    try { if (MeshoptDecoder.supported) { await MeshoptDecoder.ready; meshopt = true; } } catch (e) { meshopt = false; }
    if (state.disposed) return;
    const loader = new GLTFLoader();
    if (meshopt) loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync((meshopt ? MODEL_URL : MODEL_URL_PLAIN).href);
    /* the build runs as a few separate tasks, so scrolling and clicks are not held up while he is put together */
    const yieldTask = () => new Promise((r) => setTimeout(r, 0));
    await yieldTask();
    if (state.disposed) return;
    const A = await dress(gltf, state.low, async () => { await yieldTask(); if (state.disposed) throw new Error('disposed'); });
    if (state.disposed) return;
    gltf.scene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose?.(); } });
    state.A = A;

    const scene = new THREE.Scene();
    scene.add(A.rig);
    /* the studio lights turn with the camera, so the desk shot is lit like the bust */
    const key = new THREE.DirectionalLight(0xfff1e6, 2.6); key.position.set(-1.3, 1.9, 2.4);
    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.9); fill.position.set(1.6, 0.5, 1.6);
    const rim = new THREE.DirectionalLight(0x5fd4ff, 1.25); rim.position.set(1.1, 1.3, -2.2);
    const rim2 = new THREE.DirectionalLight(0x5fd4ff, 0.6); rim2.position.set(-1.4, 0.6, -1.8);
    const lights = new THREE.Group();
    lights.add(key, fill, rim, rim2);
    scene.add(lights, new THREE.HemisphereLight(0xdce6ff, 0x1a1512, 0.8));
    const camera = new THREE.PerspectiveCamera(FRAME.fov, 1, 0.05, 30);
    state.scene = scene; state.camera = camera; state.lights = lights;
    /* the desk is built later (prepareDesk), once the bust is on screen */
    await yieldTask();
    if (state.disposed) return;

    host.appendChild(canvas);
    measure(state);
    const ro = new ResizeObserver(() => { if (!state.disposed) { measure(state); state.dirty = true; } });
    ro.observe(host); if (still) ro.observe(still);
    state.ro = ro;
    state.cleanups.push(() => ro.disconnect());
    listen(state);
    applyShot(state);
    animate(state, performance.now(), 0);
    if (renderer.compileAsync && renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera);
    else { await yieldTask(); if (state.disposed) return; renderer.compile(scene, camera); }
    await yieldTask();
    /* a frame that is still collapsed or hidden (a preview panel opening) gets a real size before the check */
    while (state.view.w < 64 || state.view.h < 64) {
      await new Promise((r) => setTimeout(r, 250));
      if (state.disposed) return;
    }
    if (state.disposed) return;
    canvas.style.visibility = 'hidden';         // the test block is never shown
    if (!(await frameShowsBust(state))) { if (!state.disposed) abort('blank-frame'); return; }
    await yieldTask();
    if (state.disposed) return;
    draw(state);
    canvas.style.visibility = '';
    requestAnimationFrame(() => {
      if (state.disposed) return;
      clearTimeout(timer);
      state.ready = true;
      state.nextBlink = performance.now() + 2600;
      document.documentElement.classList.add('has-3d');
      document.dispatchEvent(new CustomEvent('avatar:ready', { detail: { lowPower: state.low } }));
      loop(state);
      settle(true);
      if (state.stageEl) setTimeout(() => prepareDesk(state), 600);
    });
  })().catch((err) => abort(err && err.message ? err.message : 'error'));

  return state.mounted;
}

/* After the bust is up: fetch the monitor picture, then tell the page the 3D desk can replace its flat monitor
   ('avatar:desk' with { on }). The page owns html.has-desk; without it (no picture, no WebGL) nothing changes. */
function prepareDesk(state) {
  if (state.disposed || !state.stageEl || !state.A) return;
  const tell = (on) => document.dispatchEvent(new CustomEvent('avatar:desk', { detail: { on, lowPower: state.low } }));
  if (!state.desk) {
    try {
      const D = buildDesk(state.A, screenAspect(screenImg(state.stageEl)));
      /* the desk fades in as he sits down (placeDesk), so its materials blend from the start */
      const mats = new Set();
      [D.group, D.chair].forEach((g) => g.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => mats.add(m)); }));
      D.mats = Array.from(mats);
      D.mats.forEach((m) => { m.userData.o0 = m.opacity; m.transparent = true; });
      D.fade = -1;
      state.desk = D;
      state.scene.add(D.group);
      state.A.rig.add(D.chair);
      if (state.ro) { state.ro.observe(state.stageEl); state.ro.observe(document.body); }
    } catch (e) {
      state.desk = null;                        // no desk: the "What I do" section keeps its flat monitor
      tell(false);
      return;
    }
  }
  loadScreen(state).then((ok) => {
    if (state.disposed) return;
    if (!ok) { tell(false); return; }
    measure(state);
    applyShot(state);
    loop(state);
    tell(true);
  }).catch(() => { if (!state.disposed) tell(false); });
}

/* True when a test frame really shows the bust. A driver that draws nothing, a shader that failed to compile or a
   starved context would otherwise swap the still for an empty canvas. The test uses the About framing, whose face
   is always inside the viewport (the hero bust can sit below the fold on a short landscape phone), reads back one
   small block around the face (the drawing buffer is still intact in this task), then restores the current shot. */
async function frameShowsBust(state) {
  const { renderer, canvas, view } = state, keep = state.shot, gl = renderer.getContext();
  let buf = null, sync = null, w = 0, h = 0;
  try {
    state.shot = { name: 'about', t: 0 };
    applyShot(state);
    const f = state.frame, head = state.A.headSpan * f.k;
    const sx = canvas.width / view.w, sy = canvas.height / view.h;
    const x0 = Math.max(0, Math.floor((f.x - 0.3 * head) * sx)), x1 = Math.min(canvas.width, Math.ceil((f.x + 0.3 * head) * sx));
    const y0 = Math.max(0, Math.floor(canvas.height - (f.y + 0.35 * head) * sy)), y1 = Math.min(canvas.height, Math.ceil(canvas.height - (f.y - 0.35 * head) * sy));
    w = x1 - x0; h = y1 - y0;
    if (w < 2 || h < 2 || gl.isContextLost()) return false;
    /* only the block that is read back is drawn (scissor); it is copied into a buffer on the GPU and read once a
       fence says the GPU is done, so the main thread never waits for the GPU here */
    const pr = renderer.getPixelRatio();
    renderer.setScissor(x0 / pr, y0 / pr, w / pr, h / pr);
    renderer.setScissorTest(true);
    try { renderer.render(state.scene, state.camera); } finally { renderer.setScissorTest(false); }
    buf = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, w * h * 4, gl.STREAM_READ);
    gl.readPixels(x0, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  } catch (e) {
    return false;
  } finally {
    state.shot = keep;
    applyShot(state);
  }
  try {
    for (const t0 = performance.now(); ;) {
      if (state.disposed || gl.isContextLost()) return false;
      const r = gl.clientWaitSync(sync, 0, 0);
      if (r === gl.ALREADY_SIGNALED || r === gl.CONDITION_SATISFIED) break;
      if (r === gl.WAIT_FAILED || performance.now() - t0 > 8000) return false;
      await new Promise((res) => setTimeout(res, 16));
    }
    const px = new Uint8Array(w * h * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, px);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    let seen = 0, solid = 0;
    const step = Math.max(1, Math.floor(Math.min(w, h) / 12));
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) { seen++; if (px[(y * w + x) * 4 + 3] > 127) solid++; }
    }
    return solid >= seen * 0.25;
  } catch (e) {
    return false;
  } finally {
    try { if (sync) gl.deleteSync(sync); if (buf) gl.deleteBuffer(buf); } catch (e) { /* context gone */ }
  }
}

/* Sizes, and the still's box at scroll 0 (the hero framing matches it so the crossfade is seamless). */
function measure(state) {
  const { host, renderer, still } = state;
  const r = host.getBoundingClientRect(), w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
  const resized = !state.view || state.view.w !== w || state.view.h !== h;
  state.view = { x: r.left, y: r.top, w, h };
  if (renderer && resized) renderer.setSize(w, h, false);  // a resize clears the canvas, so only when it changed
  let box = null;
  if (still && still.isConnected) {
    const b = still.getBoundingClientRect();
    if (b.width > 1 && b.height > 1) box = { x: b.left + window.scrollX - r.left, y: b.top + window.scrollY - r.top, w: b.width, h: b.height };
  }
  if (!box) { const bh = h * 0.8, bw = bh * 0.8; box = { x: (w - bw) / 2, y: h - bh, w: bw, h: bh }; }
  state.box = box;
  /* the desk stage, in document coordinates from the layout (transforms such as reveal offsets are ignored) */
  const el = state.stageEl, docXY = (n) => { let x = 0, y = 0; for (; n; n = n.offsetParent) { x += n.offsetLeft || 0; y += n.offsetTop || 0; } return [x, y]; };
  state.stage = null;
  if (el && el.isConnected && el.offsetWidth >= 80 && el.offsetHeight >= 80) {
    const [x, y] = docXY(el), cap = el.querySelector('figcaption');
    let sh = el.offsetHeight;
    /* the caption under the flat monitor stays readable: the scene sits above it */
    if (cap && cap.offsetHeight) sh = Math.max(sh * 0.6, docXY(cap)[1] - y - 8);
    state.stage = { x: x - r.left - window.scrollX, docY: y - r.top, w: el.offsetWidth, h: sh };
  }
}

const deskOn = (state) => !!(state.desk && state.desk.ready && state.stage);
/* Shots that move with the page: the desk follows its stage, so it is re-framed on every scroll step. */
const tracking = (state) => deskOn(state) && (state.shot.name === 'desk' || (state.shot.name === 'about' && state.shot.t > 0));

/* Each shot is: a target point (model units) placed at (x, y) on screen, its scale in px per model unit, body yaw,
   opacity, camera azimuth and elevation around the target, and how far into the seated desk pose he is. */
function shotParams(state, name) {
  const { w, h } = state.view, A = state.A, mobile = w <= FRAME.mobileMax;
  const base = { at: A.anchor, az: 0, el: 0, pose: 0 };
  if (name === 'hero') {
    const b = state.box;
    return { ...base, x: b.x + b.w / 2, y: b.y + b.h * FRAME.heroCentre, k: (b.h * FRAME.heroHead) / A.headSpan, yaw: 0, o: 1 };
  }
  const about = mobile
    ? { ...base, x: w * FRAME.aboutXM, y: h * FRAME.aboutYM, k: (h * FRAME.aboutHeadM) / A.headSpan, yaw: FRAME.aboutYawM, o: 1 }
    : { ...base, x: w * FRAME.aboutX, y: h * FRAME.aboutY, k: Math.min(h * FRAME.aboutHead, w * FRAME.aboutHeadMaxW) / A.headSpan, yaw: FRAME.aboutYaw, o: 1 };
  if (name === 'about') return about;
  if (!deskOn(state)) return { ...about, y: about.y - h * FRAME.awayLift, o: 0 };
  /* desk: the whole scene fitted into the stage box, wherever the stage is on screen right now */
  const D = state.desk, st = state.stage, top = st.docY - window.scrollY;
  const k = Math.min((st.w * DESK.fill) / D.extent.w, (st.h * DESK.fill) / D.extent.h);
  const exit = clamp((top + st.h + 0.1 * h) / (0.35 * h));   // fades out as the stage leaves through the top
  const desk = { at: D.centre, az: DESK.az, el: DESK.el, pose: 1, x: st.x + st.w / 2, y: top + st.h / 2, k, yaw: 0, o: exit };
  return name === 'desk' ? desk : { ...desk, o: 0 };
}

const _at = new THREE.Vector3(), _dir = new THREE.Vector3();
function applyShot(state) {
  if (!state.A) return;
  const { name, t } = state.shot, i = Math.max(0, SHOTS.indexOf(name));
  const next = state.shot.next || SHOTS[Math.min(SHOTS.length - 1, i + 1)];
  const a = shotParams(state, SHOTS[i]), b = shotParams(state, next), e = easeInOut(clamp(t)), lt = clamp(t);
  const { w, h } = state.view;
  let ef = e, ex = e, ey = e, ep = e, o = null;
  if (a.pose !== b.pose && a.pose * b.pose === 0) {
    const fwd = b.pose > 0, d = fwd ? lt : 1 - lt, dir = (v) => (fwd ? v : 1 - v); // d: 0 = about, 1 = desk
    if (state.stage.x > w * 0.22) {
      /* the stage has free space on its left: one camera move. It shrinks and slides towards the stage column
         early (clear of the heading on the left), drops to the stage late (still below the fold early on),
         and he sits down as the desk comes up once the shot is small. */
      ex = dir(1 - Math.pow(1 - d, 2.2));
      ey = dir(d * d * d);
      ep = dir(sstep(0.3, 1, d));
    } else {
      /* stacked layout (the stage sits under the section heading): the close-up fades out first, then the desk
         rises in place inside its stage as the stage scrolls in */
      const desk = b.pose ? b : a, cut = 0.4, enter = clamp((h - (desk.y - state.stage.h / 2)) / (0.3 * h));
      ef = ex = ey = dir(d < cut ? 0 : 1);
      ep = dir(sstep(cut, 1, d));
      o = d < cut ? 1 - sstep(0.05, cut, d) : desk.o * enter;
    }
  }
  /* Desk to away: the desk scrolls off with its stage; the fade only finishes the job. */
  const eo = a.pose && b.pose && !b.o ? sstep(0.5, 1, lt) : lt;
  const s = {
    x: lerp(a.x, b.x, ex), y: lerp(a.y, b.y, ey), k: Math.exp(lerp(Math.log(a.k), Math.log(b.k), ex)),
    yaw: lerp(a.yaw, b.yaw, ef), o: o === null ? lerp(a.o, b.o, eo) : o,
    az: lerp(a.az, b.az, ef), el: lerp(a.el, b.el, ef), pose: lerp(a.pose, b.pose, ep),
  };
  state.frame = s;
  const cam = state.camera, A = _at.lerpVectors(a.at, b.at, ef);
  const f = 1 / Math.tan((FRAME.fov * DEG) / 2), dist = ((h / 2) * f) / s.k;
  cam.aspect = w / h; cam.near = Math.max(0.02, dist * 0.2); cam.far = dist + 6;
  _dir.set(Math.sin(s.az) * Math.cos(s.el), Math.sin(s.el), Math.cos(s.az) * Math.cos(s.el));
  cam.position.copy(A).addScaledVector(_dir, dist);
  cam.lookAt(A);
  cam.updateProjectionMatrix();
  const pm = cam.projectionMatrix.elements;
  pm[8] = -((2 * s.x) / w - 1); pm[9] = -(1 - (2 * s.y) / h);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  cam.updateMatrixWorld(true);
  if (state.lights) state.lights.quaternion.copy(cam.quaternion);
  if (state.desk) placeDesk(state, s.pose);
  state.scrollY = window.scrollY;
  setOpacity(state, s.o);
}

/* The desk fades in where it stands as he sits down (rising from below would pass through his legs). */
function placeDesk(state, p) {
  const D = state.desk, f = sstep(0.3, 1, p), on = p > 0.001 && D.ready && f > 0.002;
  D.group.visible = on; D.chair.visible = on;
  if (D.mats && Math.abs(f - D.fade) > 0.001) { D.fade = f; for (const m of D.mats) m.opacity = m.userData.o0 * f; }
}

function setOpacity(state, o) {
  o = clamp(o);
  if (Math.abs(o - state.opacity) < 0.002 && o > 0 && o < 1) return;
  /* back from a parked loop the canvas still holds the last frame it drew: it stays hidden until the next draw */
  if (o > 0.001 && !(state.opacity > 0.001)) state.stale = true;
  state.opacity = o;
  if (!state.stale) state.canvas.style.opacity = o.toFixed(3);
  /* the flat monitor's caption fades with the 3D desk it labels (written on the stage only, not on <html>) */
  if (state.stageEl && deskOn(state)) {
    const f = o.toFixed(2);
    if (f !== state.deskFade) { state.deskFade = f; state.stageEl.style.setProperty('--desk-fade', f); }
  }
}

/* ------------------------------------------------------------------ input */

function listen(state) {
  const on = (target, type, fn, opts = { passive: true }) => {
    target.addEventListener(type, fn, opts);
    state.cleanups.push(() => target.removeEventListener(type, fn, opts));
  };
  state.bubble = document.getElementById('talk-bubble');
  state.hover = false; state.focused = false;
  document.querySelectorAll('[data-say-hi]').forEach((el) => {
    on(el, 'pointerenter', () => { state.hover = true; });
    on(el, 'pointerleave', () => { state.hover = false; });
    on(el, 'focus', () => { state.focused = true; });
    on(el, 'blur', () => { state.focused = false; });
  });
  on(window, 'pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    state.pointer = [e.clientX, e.clientY]; state.touchPoint = null; state.moveAt = performance.now(); state.idleAt = state.moveAt + 6000;
  });
  /* the desk scrolls with its stage: when the loop is parked (canvas faded out), a scroll can bring it back */
  on(window, 'scroll', () => {
    if (state.ready && !state.stop && tracking(state)) { applyShot(state); loop(state); }
  });
  on(document, 'mouseout', (e) => { if (!e.relatedTarget) state.pointer = null; });
  on(window, 'blur', () => { state.pointer = null; });
  const touch = (e) => {
    const t = e.touches && e.touches[0];
    if (!t) return;
    state.touch = state.touchPoint = [t.clientX, t.clientY]; state.pointer = null; state.idleAt = Infinity;
  };
  on(window, 'touchstart', touch);
  on(window, 'touchmove', touch);
  const release = () => { if (state.touch) { state.touch = null; state.idleAt = performance.now() + 1500; } };
  on(window, 'touchend', release);
  on(window, 'touchcancel', release);
  on(document, 'visibilitychange', () => loop(state));
}

const _v = new THREE.Vector3();
function toScreen(state, v) {
  _v.copy(v).project(state.camera);
  return [(_v.x + 1) * 0.5 * state.view.w + state.view.x, (1 - _v.y) * 0.5 * state.view.h + state.view.y];
}

/* Gaze target in viewport px, or null for the idle wander. */
function gazeTarget(state, now) {
  if (state.look) return state.look;
  if (state.touch) return state.touch;
  if (now >= state.idleAt) return null;          // idle after 6 s without the mouse, 1.5 s after a touch ends
  return state.pointer || state.touchPoint;
}

/* ------------------------------------------------------------------ animation */

/* At the desk: eyes on the monitor (small reading jumps), a glance at the cursor while it moves, and now and then a
   glance at the visitor. Returns yaw/pitch in rig terms (yaw 0 = straight ahead at the desk). */
const _g = new THREE.Vector3(), _m = new THREE.Vector3();
function deskGaze(state, now, sec, cursor) {
  const D = state.desk, A = state.A, f = state.frame, calm = state.low || state.reduced;
  let want = 0;
  if (state.look || state.touch || (state.pointer && now - state.moveAt < 1700)) want = 1;
  else if (!calm) {
    if (now > state.glanceAt + DESK.glanceFor) state.glanceAt = now + lerp(DESK.glanceEvery[0], DESK.glanceEvery[1], Math.random());
    else if (now >= state.glanceAt) want = 1;
  }
  if (state.reduced) want = 0;
  state.focus = damp(state.focus, want, 5, sec);
  if (!calm && now > state.readAt) {
    state.readAt = now + 450 + Math.random() * 1000;
    state.read = [(Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.45];
  }
  const [sw, sh] = D.monitorSize, turn = DESK.monitorTurn;
  _m.copy(D.monitor).add(_g.set(Math.cos(turn), 0, Math.sin(turn)).multiplyScalar(state.read[0] * sw));
  _m.y += state.read[1] * sh + D.group.position.y;
  _g.copy(A.gaze).applyMatrix4(A.rig.matrixWorld);
  _m.sub(_g);
  const monitor = [Math.atan2(_m.x, _m.z), clamp(Math.atan2(-_m.y, Math.hypot(_m.x, _m.z)), -0.3, 0.45)];
  const away = cursor || [f.az, -0.6 * f.el];       // no cursor: look out at the visitor
  return [lerp(monitor[0], away[0], state.focus), lerp(monitor[1], away[1], state.focus)];
}

function animate(state, now, dt) {
  const A = state.A, sec = Math.min(dt / 1000, 0.1), f = state.frame || {}, desk = f.pose || 0, still = state.reduced;
  state.time += sec;

  /* where to look: yaw/pitch (yaw 0 = the way the rig faces at rest; the camera sits at azimuth f.az), then
     split between torso and neck */
  const target = still ? null : gazeTarget(state, now), base = f.yaw || 0, az = f.az || 0;
  let yawT, pitchT, cursor = null;
  if (target) {
    _v.copy(A.gaze).applyMatrix4(A.rig.matrixWorld);
    const [hx, hy] = toScreen(state, _v);
    const dx = (target[0] - hx) / (0.5 * state.view.w), dy = (target[1] - hy) / (0.5 * state.view.h);
    yawT = az + clamp(Math.atan(dx * 1.7) * 0.72, -0.85, 0.85);
    pitchT = clamp(Math.atan(dy * 1.9) * 0.42, -0.3, 0.22);
    cursor = [yawT, pitchT];
  } else {
    /* nothing to follow: keep the last gaze (or face the way the shot turns the body), then wander */
    const hold = state.hold || [base, 0], t = state.time, amp = still ? 0 : sstep(0, 2, (now - state.idleAt) / 1000);
    yawT = lerp(hold[0], base + 0.22 * Math.sin(t * 0.31) + 0.08 * Math.sin(t * 0.83 + 1.3), amp);
    pitchT = lerp(hold[1], 0.05 * Math.sin(t * 0.47 + 0.6) - 0.02, amp);
  }
  if (target) state.hold = [yawT, pitchT];
  let torsoMax = 0.25, neckMax = 0.75;
  if (desk > 0 && state.desk) {
    const g = deskGaze(state, now, sec, cursor);
    yawT = lerp(yawT, g[0], desk); pitchT = lerp(pitchT, g[1], desk);
    torsoMax = lerp(0.25, 0.04 + 0.2 * state.focus, desk);   // the chair turns a little when he looks away
    neckMax = lerp(0.75, DESK.neckMax, desk);
  }
  state.torso = damp(state.torso, clamp((yawT - base) * 0.3, -torsoMax, torsoMax), 2.2, sec);
  const neckYaw = clamp(yawT - base - state.torso, -neckMax, neckMax);
  state.yaw = damp(state.yaw, neckYaw, 5.5, sec);
  state.pitch = damp(state.pitch, pitchT, 5.5, sec);
  pose(state, desk, sec);

  /* "hi": smile, two quick mouth opens and a small head tilt, about 900 ms */
  const hi = (now - state.hiAt) / 1000;
  let smile = 0.55, open = 0, tilt = 0, nod = 0;
  if (hi >= 0 && hi < 1.6) {
    smile = lerp(0.55, 1, sstep(0, 0.15, hi) * (1 - sstep(0.9, 1.6, hi)));
    const pulse = (c, wdt) => Math.max(0, 1 - Math.abs(hi - c) / wdt);
    open = 0.8 * pulse(0.16, 0.13) + 0.65 * pulse(0.48, 0.14);
    const env = Math.sin(Math.PI * clamp(hi / 0.9));
    tilt = 0.11 * env; nod = -0.04 * env;
  }
  state.roll = damp(state.roll, tilt - state.yaw * 0.08, 7, sec);
  A.mouth.shape(smile, open);

  /* blinks every 2 to 5.5 s, sometimes double */
  let blink = 1;
  if (now >= state.nextBlink && !still) {
    state.blinkQueue.push(now);
    if (Math.random() < 0.22) state.blinkQueue.push(now + 230);
    state.nextBlink = now + 2000 + Math.random() * 3500;
  }
  state.blinkQueue = state.blinkQueue.filter((b) => now - b < 200);
  for (const b of state.blinkQueue) {
    const p = (now - b) / 160;
    if (p >= 0 && p <= 1) blink = Math.min(blink, 1 - 0.92 * Math.sin(Math.PI * p));
  }
  A.U.uBlink.value.y = blink;

  /* apply: torso yaw + breathing on the rig, neck turn in the shader and on the head group */
  const breath = still ? 0 : Math.sin(state.time * (Math.PI * 2 / 4.6)) * 0.0035;
  A.rig.rotation.y = base + state.torso;
  A.rig.scale.set(1 + breath * 0.5, 1 + breath, 1 + breath * 0.5);
  const pitch = state.pitch + nod;
  A.U.uHeadRot.value.set(pitch, state.yaw, state.roll);
  A.headPivot.rotation.set(pitch, state.yaw, state.roll);
  A.rig.updateMatrixWorld(true);
}

/* Seated pose by `p` (0 standing, 1 seated at the keyboard), with light typing taps once he is at the desk.
   Low-power devices and reduced motion keep the seated pose still. */
function pose(state, p, sec) {
  const U = state.A.U, calm = state.low || state.reduced;
  state.typing = damp(state.typing, p > 0.98 && !calm ? 1 - state.focus : 0, 6, sec);
  let tl = 0, tr = 0;
  if (state.typing > 0.005) {
    const t = state.time, burst = sstep(-0.3, 0.5, Math.sin(t * 1.9) + 0.7 * Math.sin(t * 0.67 + 2));
    tl = Math.pow(Math.max(0, Math.sin(t * 16.5)), 6) * burst * state.typing;
    tr = Math.pow(Math.max(0, Math.sin(t * 16.5 + 2.3)), 6) * burst * state.typing;
  }
  const a = DESK.arm;
  U.uArmL.value.set(a[0] * p - 0.035 * tl, a[1] * p, a[2] * p, a[3] * p - 0.09 * tl);
  U.uArmR.value.set(a[0] * p - 0.035 * tr, a[1] * p, a[2] * p, a[3] * p - 0.09 * tr);
  U.uTwist.value.set(DESK.twist * p, DESK.twist * p);
  U.uLegs.value.set(DESK.legs[0] * p, DESK.legs[1] * p);
}

function draw(state) {
  const { renderer, scene, camera, A } = state;
  renderer.render(scene, camera);
  if (state.stale) { state.stale = false; state.canvas.style.opacity = state.opacity.toFixed(3); }
  /* the "Let's talk" bubble follows the point just above the cap as the body carries it (the neck turn, the nod and
     the "hi" tilt do not move it), stays put while it is hovered or focused, and is not updated once hidden */
  const b = state.bubble;
  if (!b || state.hover || state.focused || document.documentElement.classList.contains('hero-gone')) return;
  _v.copy(A.capTop).applyMatrix4(A.rig.matrixWorld);
  const [x, y] = toScreen(state, _v), st = b.style;
  if (!(Math.abs(x - state.headXY[0]) <= 0.5)) { st.setProperty('--head-x', x.toFixed(1) + 'px'); state.headXY[0] = x; }
  if (!(Math.abs(y - state.headXY[1]) <= 0.5)) { st.setProperty('--head-y', y.toFixed(1) + 'px'); state.headXY[1] = y; }
}

function shouldRun(state) {
  return state.ready && !state.disposed && !state.paused && !document.hidden && state.opacity > 0.001;
}

/* Starts or stops the frame subscription depending on whether anything needs drawing. */
function loop(state) {
  if (!state.ready) return;
  const run = shouldRun(state);
  if (run && !state.stop) {
    let prev = performance.now();
    const tick = (time, dt) => {
      const now = performance.now();
      if (dt === undefined) { dt = now - prev; }
      prev = now;
      if (!shouldRun(state)) { loop(state); return; }
      state.acc = (state.acc || 0) + dt;
      /* the desk moves with the page, so a scrolled frame is drawn at once, even in low-power mode */
      const scrolled = tracking(state) && window.scrollY !== state.scrollY;
      if (state.low && state.acc < 31 && !scrolled) return;       // about 30 fps in low-power mode
      const step = state.acc; state.acc = 0;
      try {
        if (state.dirty || scrolled) { state.dirty = false; applyShot(state); }
        animate(state, now, step);
        draw(state);
      } catch (err) {
        state.abort(err && err.message ? err.message : 'runtime');
      }
    };
    if (typeof state.onFrame === 'function') {
      const off = state.onFrame(tick);
      state.stop = () => { if (typeof off === 'function') off(); };
    } else {
      let id = 0;
      const raf = (t) => { id = requestAnimationFrame(raf); tick(t); };
      id = requestAnimationFrame(raf);
      state.stop = () => cancelAnimationFrame(id);
    }
  } else if (!run && state.stop) {
    state.stop(); state.stop = null;
  }
}

function teardown(state) {
  if (state.disposed) return;
  state.disposed = true;
  if (!state.ready && state.settle) state.settle(false);
  if (state.stop) { state.stop(); state.stop = null; }
  for (const fn of state.cleanups.splice(0)) { try { fn(); } catch (e) { /* ignore */ } }
  if (state.scene) {
    state.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
      if (o.isInstancedMesh) o.dispose();
    });
  }
  if (state.renderer) { state.renderer.dispose(); state.renderer.forceContextLoss?.(); }
  if (state.canvas) state.canvas.remove();
  const root = document.documentElement;
  root.classList.remove('has-3d', 'has-desk');
  ['--head-x', '--head-y', '--avatar-o'].forEach((p) => root.style.removeProperty(p));
  if (state.bubble) ['--head-x', '--head-y'].forEach((p) => state.bubble.style.removeProperty(p));
  if (state.stageEl) state.stageEl.style.removeProperty('--desk-fade');
  if (S === state) S = null;
}

/* ------------------------------------------------------------------ public API */

const ArthurAvatar = {
  SHOTS,
  mount,
  /* Blend from shot `name` towards `next` (default: the following entry of SHOTS) by t in 0..1. */
  setShot(name, t = 0, next = null) {
    if (!SHOTS.includes(name)) return;
    const v = clamp(+t || 0), to = SHOTS.includes(next) ? next : null;
    if (!S) { pendingShot = { name, t: v, next: to }; return; }
    if (S.shot.name === name && S.shot.next === to && Math.abs(S.shot.t - v) < 1e-4) return;
    S.shot = { name, t: v, next: to };
    if (!S.A) return;
    applyShot(S);
    loop(S);
  },
  /* True once the 3D desk can stand in for the page's flat monitor (built, stage found, picture loaded). */
  hasDesk() { return !!(S && S.ready && deskOn(S)); },
  /* The canvas opacity right now (0..1), or NaN before the first frame. */
  get opacity() { return S && S.ready ? S.opacity : NaN; },
  lookAt(x, y) {
    if (!S) return;
    S.look = x == null || y == null ? null : [+x, +y];
  },
  sayHi() { if (S && S.ready) S.hiAt = performance.now(); },
  pause() { if (S) { S.paused = true; loop(S); } },
  resume() { if (S) { S.paused = false; loop(S); } },
  dispose() { if (S) { const s = S; teardown(s); } },
};

window.ArthurAvatar = ArthurAvatar;
export default ArthurAvatar;
