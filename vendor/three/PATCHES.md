# vendor/three

Files copied from the npm package `three@0.164.1` (MIT, see `LICENSE`), keeping the package paths:

| File | Changed |
|---|---|
| `build/three.module.min.js` | no |
| `examples/jsm/loaders/GLTFLoader.js` | yes, import path |
| `examples/jsm/utils/BufferGeometryUtils.js` | yes, import path (imported by GLTFLoader) |
| `examples/jsm/libs/meshopt_decoder.module.js` | no |
| `LICENSE` | no |

The only change: the bare import `from 'three';` was rewritten to the relative path of the build, so the site
needs no import map and every module shares one copy of three.js:

```
examples/jsm/loaders/GLTFLoader.js          from 'three';  ->  from '../../../build/three.module.min.js';
examples/jsm/utils/BufferGeometryUtils.js   from 'three';  ->  from '../../../build/three.module.min.js';
```

Command used (from the package root of `three@0.164.1`, copied files only):

```sh
sed -i "s#from 'three';#from '../../../build/three.module.min.js';#" \
  examples/jsm/loaders/GLTFLoader.js examples/jsm/utils/BufferGeometryUtils.js
```

`js/avatar3d.js` imports `../vendor/three/build/three.module.min.js`,
`../vendor/three/examples/jsm/loaders/GLTFLoader.js` and
`../vendor/three/examples/jsm/libs/meshopt_decoder.module.js`.
