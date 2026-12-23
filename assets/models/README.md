# assets/models

## arthur.glb

The 3D avatar on the home page is built on this model:

- **Title:** BONECO
- **Author:** DAPENHA, https://sketchfab.com/dapenha
- **Source:** https://sketchfab.com/3d-models/boneco-2dd8e66fe41f4a5090a35cdb320b89bf
- **Licence:** Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/

The original credit metadata is kept inside the file (`asset.extras`: `title`, `author`, `license`, `source`),
with an added `modified` note. The site credits the model in the "Credits" panel of the Contact section.
DAPENHA does not endorse this site or its owner.

### What was changed

In the file (`arthur.glb`):

1. The two shorts-hem meshes (98,816 of the 164,032 triangles) were simplified to about 4% of their triangles
   (45,312 to 1,812 and 53,504 to 2,140).
2. Duplicate vertices were welded.
3. The eight parts were renamed by position: `head_arms`, `face_details`, `eyes`, `torso_hands`, `shorts`,
   `hem_front`, `hem_back`, `boots`.
4. Geometry was quantised and compressed with meshopt (`EXT_meshopt_compression`, `KHR_mesh_quantization`).
   Size: 3,973,132 bytes to 311,044 bytes.

At runtime, in `js/avatar3d.js` (original code for this site):

- recoloured with vertex paint (skin, black tee, hair, brows), new materials and lights;
- the model's shorts, its belt ring, the legs under them and the boots are no longer drawn (the shorts and boots
  still fit the chair and desk to the seated pose). In their place, built in code: light-wash straight-leg jeans
  (each leg lofted from keyframed sections, the two legs meeting in the centre seams, the hem resting on the shoe),
  a waistband with belt loops, a leather belt with a plain buckle, and white low-top sneakers (cupsole, bar laces,
  padded tongue, an open collar) with mustard socks. The denim (fades on the thighs and knees, seams, pockets,
  stitching) and the sneaker leather (a plain dark side panel, a black heel tab) are drawn on canvases at load:
  no image files, no logos or wordmarks;
- the body is reshaped before anything is built on it: a slimmer waist, flat belly, fuller chest, shoulders and arms;
- added sleeves with rolled hems, a lower tee that hangs straight from the chest to the belt, and a crew-neck rib
  for the tee, a six-panel cap with a curved brim, a hair layer with curls, soft-square clear glasses, and a mouth that smiles
  and says "hi";
- the head turns in the vertex shader (the model has no skeleton), the eyes blink by scaling the eye mesh;
- for the "What I do" section he sits and types: per-vertex joint weights (shoulders, elbows, hips, knees) are
  computed from the rest pose and the vertex shader bends around fixed pivots, so the file itself is unchanged.

The desk scene in that section (desk, monitor, keyboard, mouse, mug, office chair, floor light) is built in code from
boxes and cylinders; it adds no model file. The monitor shows the page's own Ads Manager screenshot (the image marked
`data-desk-screen` inside `[data-desk-anchor]`) as a texture.

### How it was made

Input: `models/avatar.glb` from the reference portfolio checkout (the unmodified Sketchfab export of BONECO),
sha256 `6e29b296d215b66b72760efa3c93d68e415e40fe07def94ddc9934ca4a82a762`.
Output: `assets/models/arthur.glb`, sha256 `e2b4c36de10fffe292b306e687526d70676d80e88e3ff5a1758ddd07e98393dc`.

Tools: Node.js 22.24.0, npm packages `@gltf-transform/cli@4.5.1`, `@gltf-transform/core@4.5.1`,
`@gltf-transform/functions@4.5.1`, `@gltf-transform/extensions@4.5.1`, `meshoptimizer@1.3.0`.

```sh
mkdir glb-tools && cd glb-tools && npm init -y
npm install @gltf-transform/cli@4.5.1 @gltf-transform/core@4.5.1 @gltf-transform/functions@4.5.1 \
  @gltf-transform/extensions@4.5.1 meshoptimizer@1.3.0
# save the script below as process-glb.mjs, then:
node process-glb.mjs path/to/avatar.glb ../assets/models/arthur.glb 0.04
npx gltf-transform inspect ../assets/models/arthur.glb   # 8 meshes, EXT_meshopt_compression + KHR_mesh_quantization
```

`process-glb.mjs`:

```js
// Processes DAPENHA's "BONECO" (CC BY 4.0) into assets/models/arthur.glb.
// Usage: node process-glb.mjs <in.glb> <out.glb> [hemRatio]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplifyPrimitive, meshopt, prune, dedup } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const [, , input, output, ratioArg] = process.argv;
const HEM_RATIO = Number(ratioArg || 0.04);
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const root = doc.getRoot();

// World-space bounds of every mesh node, used to give each part a stable name.
function worldBounds(node) {
  const M = node.getWorldMatrix();
  const pos = node.getMesh().listPrimitives()[0].getAttribute('POSITION');
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], e = [0, 0, 0];
  for (let i = 0; i < pos.getCount(); i++) {
    pos.getElement(i, e);
    const w = [0, 1, 2].map((r) => M[r] * e[0] + M[4 + r] * e[1] + M[8 + r] * e[2] + M[12 + r]);
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], w[k]); max[k] = Math.max(max[k], w[k]); }
  }
  return { min, max };
}

const parts = root.listNodes().filter((n) => n.getMesh()).map((node) => ({ node, b: worldBounds(node) }));
const top = Math.max(...parts.map((p) => p.b.max[1]));
const bottom = Math.min(...parts.map((p) => p.b.min[1]));
const H = top - bottom;
const yf = (v) => (v - bottom) / H; // 0 at the soles, 1 at the crown

function classify({ b }) {
  const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1];
  if (yf(b.max[1]) > 0.99) return 'head_arms';
  if (yf(b.min[1]) > 0.8 && h / H < 0.1) return 'eyes';
  if (yf(b.max[1]) < 0.25) return 'boots';
  if (w / H > 0.5) return 'torso_hands';
  if (yf(b.max[1]) > 0.85) return 'face_details';
  if (h / H > 0.2) return 'shorts';
  // the two thin rings at the bottom of the shorts: front half and back half
  return (b.min[2] + b.max[2]) / 2 > 0 ? 'hem_front' : 'hem_back';
}

const seen = new Set();
for (const p of parts) {
  const name = classify(p);
  if (seen.has(name)) throw new Error('ambiguous part ' + name);
  seen.add(name);
  p.node.setName(name);
  p.node.getMesh().setName(name);
  p.name = name;
}
console.log('parts', parts.map((p) => p.name).join(', '));

await doc.transform(dedup(), weld());

for (const p of parts) {
  const prim = p.node.getMesh().listPrimitives()[0];
  const before = prim.getIndices().getCount() / 3;
  if (p.name.startsWith('hem_')) {
    simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: HEM_RATIO, error: 0.01, lockBorder: false });
  }
  console.log(p.name, before, '->', prim.getIndices().getCount() / 3, 'tris,', prim.getAttribute('POSITION').getCount(), 'verts');
}

const asset = root.getAsset();
asset.extras = {
  ...(asset.extras || {}),
  modified: 'Modified for arthur ruckert portfolio: shorts hem simplified, vertices welded, meshopt compressed, parts renamed. Recoloured and accessorised at runtime.',
};
asset.generator = 'glTF-Transform v4.5.1';

await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
await io.write(output, doc);
console.log('extras', JSON.stringify(root.getAsset().extras));
```

The meshopt decoder that reads the file at runtime is the one shipped with three.js 0.164.1
(`vendor/three/examples/jsm/libs/meshopt_decoder.module.js`). `meshoptimizer@1.3.0` writes the version 0 vertex
codec required by `EXT_meshopt_compression`, which that decoder reads.

## arthur-plain.glb

The same geometry as `arthur.glb` without `EXT_meshopt_compression` (`KHR_mesh_quantization` is kept, so three.js
reads it with no decoder), and the `modified` note extended. `js/avatar3d.js` loads it only when the meshopt
WebAssembly decoder cannot start: a page whose Content Security Policy forbids WebAssembly (some sandboxed
previews) or iOS Lockdown Mode. Everyone else downloads `arthur.glb`.
Size 849,756 bytes, sha256 `cdc77c8dca8fc8fd91da3f276beac05c6a47e5d165b525a6155cf09de8ecccd0`.
Made with the same tools from `arthur.glb` (`node make-plain.mjs ../assets/models/arthur.glb ../assets/models/arthur-plain.glb`):

```js
// make-plain.mjs: arthur.glb without EXT_meshopt_compression, for pages where WebAssembly is off.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
const [, , input, output] = process.argv;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(input);
for (const ext of doc.getRoot().listExtensionsUsed()) if (ext.extensionName === 'EXT_meshopt_compression') ext.dispose();
for (const mesh of doc.getRoot().listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const idx = prim.getIndices();
    if (!idx) continue;
    const a = idx.getArray();
    let max = 0; for (const v of a) if (v > max) max = v;
    if (max < 65535 && !(a instanceof Uint16Array)) idx.setArray(Uint16Array.from(a));
  }
}
const asset = doc.getRoot().getAsset();
asset.extras = { ...(asset.extras || {}), modified: asset.extras.modified + ' Plain copy without meshopt compression for pages without WebAssembly.' };
await io.write(output, doc);
```

## Stills

`assets/avatar-still.webp` (960 x 1200) and `assets/avatar-still-640.webp` (640 x 800) are renders of the same
dressed model in the hero pose, made with `js/avatar3d.js` itself: a 1920 x 2400 transparent render (headless
Chromium, the still's box filling the viewport, no pointer input, before the first blink), scaled down with
Pillow (Lanczos, premultiplied alpha) and saved as WebP with alpha (quality 90, alpha quality 88).
They are the first paint, and what visitors see with reduced motion, Save-Data, `?no3d` or without WebGL.
