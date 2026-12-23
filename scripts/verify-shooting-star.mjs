import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { createRoot, extend } from '@react-three/fiber';
import { act, createElement } from 'react';

const require = createRequire(import.meta.url);
// Use the same Three.js constructors as the CommonJS build of BackgroundField for instanceof.
const { Line, LineBasicMaterial, Group, Points, PointsMaterial, BufferGeometry, BufferAttribute } = require('three');
const graphStore = require.resolve('./.verify-out/src/stores/graph-store.js');
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === '@/stores/graph-store' ? graphStore : specifier, context);
  },
});
const { BackgroundField } = require('./.verify-out/src/components/graph/BackgroundField.js');
hooks.deregister();
const { useGraphStore } = require(graphStore);

// Like KnowledgeGraph, keep the background mounted when the view changes.
function GraphView() {
  useGraphStore((s) => s.viewMode);
  return createElement(BackgroundField);
}

// Fiber builds the real scene and runs its frame callbacks. Only the canvas and GPU are stubbed.
extend({ Line, LineBasicMaterial, Group, Points, PointsMaterial, BufferGeometry, BufferAttribute });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.document = {
  createElement: () => ({
    getContext: () => ({
      createRadialGradient: () => ({ addColorStop() {} }),
      fillRect() {},
    }),
  }),
};
const root = createRoot({});
const random = Math.random;

try {
  // A fixed random value gives every shooting star a four-second start delay.
  Math.random = () => 0.5;
  await root.configure({
    frameloop: 'never',
    size: { width: 100, height: 100 },
    dpr: 1,
    gl: { render() {}, setSize() {}, setPixelRatio() {} },
  });
  let store;
  await act(async () => {
    store = root.render(createElement(GraphView));
  });

  const state = store.getState();
  const trails = [];
  state.scene.traverse((object) => {
    if (object instanceof Line) trails.push(object);
  });
  assert.ok(trails.length > 0, 'BackgroundField mounted a shooting-star trail');

  const [trail] = trails;
  assert.ok(trail.material instanceof LineBasicMaterial);
  assert.equal(trail.visible, false, 'trail starts hidden');
  state.advance(3, false);
  assert.equal(trail.visible, false, 'trail stays hidden during its delay');
  await act(async () => {
    useGraphStore.getState().setViewMode('terrain');
  });
  assert.equal(state.scene.getObjectById(trail.id), trail, 'view switch preserves the trail');
  state.advance(4, false);
  state.advance(4.25, false);
  assert.equal(trail.visible, true, 'trail becomes visible after its delay');
  const positions = trail.geometry.getAttribute('position');
  assert.notEqual(positions.getX(0), positions.getX(1), 'the active trail has distinct vertices');
  assert.ok(trail.geometry.getAttribute('color').getW(0) > 0, 'the trail head has nonzero alpha');
} finally {
  Math.random = random;
  await act(async () => root.unmount());
  delete globalThis.document;
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
}

console.log('Shooting-star trail verification passed');
