'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Exercise the room's own Three.js implementation, tiling and box builder.
const room = fs.readFileSync('room/room.js', 'utf8').replace(/\r\n/g, '\n');
function section(start, end) {
  const from = room.indexOf(start), to = room.indexOf(end, from);
  assert(from >= 0 && to > from, 'Missing room section ' + start);
  return room.slice(from, to);
}
const state = vm.createContext({console});
vm.runInContext([
  section('var e = 1e3,', 'function ao(e, t, n, r)'),
  section('function ao(e, t, n, r)', '\n}') + '\n}',
  section('function Fl(', 'function Il('),
  section('function $(e,', 'function gf('),
  section('function batchRoomBoxes(', '\n}') + '\n}'
].join('\n'), state);

const root = new state.Nt(), paint = new state.Qn();
root.position.set(1, 2, 3);
const add = (name, x, material = paint, options) => state.$(root, name, [1, .1, .75], [x, .5, 0], material, options);
const a = add('floor-plank', 0), b = add('floor-plank', 1, paint, {rotation: [0, 0, .4]});
const lamp = add('atelier-frame', 2), post = add('atelier-post', 3);
const action = add('floor-plank', 4), hotspot = add('floor-plank', 5);
action.userData.action = 'toggleNight';
hotspot.userData.hotspot = {id: 'projects'};
const glass = new state.Qn({transparent: true});
const excluded = [action, hotspot, add('light-button', 6), add('light-button', 7),
  add('floor-plank', 8, glass), add('floor-plank', 9, glass), add('floor-plank', 10, new state.Qn()),
  add('floor-plank', 11, paint, {castShadow: false}), add('floor-plank', 12, paint, {receiveShadow: false})];
root.updateMatrixWorld();
const ray = new state.ro(new state.W(1, 8, 3), new state.W(0, -1, 0));
const hits = () => ray.intersectObject(root).map(hit => hit.object.id);
const before = hits();
assert(before.length && before.every(id => id === a.id));

const batch = state.batchRoomBoxes(root, { BufferGeometry: state.Ln, BufferAttribute: state.Sn, Mesh: state.ur });
root.updateMatrixWorld();
assert.equal(batch.stats.boxes, 4);
assert.equal(batch.stats.batches, 2);
assert([a, b, lamp, post].every(mesh => !mesh.visible));
assert(excluded.every(mesh => mesh.visible));
assert.deepEqual(hits(), before, 'Original names remain pickable without duplicate hits');

const merged = root.children.find(mesh => mesh.name === 'batch-floor-plank');
assert.equal(merged.material, paint);
assert.equal(merged.castShadow, true);
assert.equal(merged.receiveShadow, true);
const baked = b.geometry.clone().applyMatrix4(b.matrix);
for (const key of ['position', 'normal', 'uv']) {
  const source = baked.attributes[key].array;
  assert.deepEqual([...merged.geometry.attributes[key].array.slice(source.length)], [...source]);
}
assert.deepEqual([...merged.geometry.index.array.slice(a.geometry.index.count)],
  [...b.geometry.index.array].map(index => index + a.geometry.attributes.position.count));

const head = new state.Nt(), hat = new state.Nt();
hat.name = 'Hat_Layer';
head.add(hat);
const pixel = name => state.$(hat, name, [.1, .1, .1], [0, 1, 0], paint);
const hair = [pixel('px_north_1_0'), pixel('px_north_2_0')], eyelid = pixel('lid-left');
batch.addCharacter(head, [{tracks: [{name: 'px_north_1_0.position'}]}]);
assert(hair.every(mesh => mesh.visible), 'Individually animated pixels must remain independent');
batch.addCharacter(head, [{tracks: [{name: 'blink-lids.position'}]}]);
assert(eyelid.visible && hair.every(mesh => !mesh.visible));
const hatBatch = hat.children.find(mesh => mesh.userData.staticBatch);
assert.equal(hatBatch.material, paint);
head.rotation.y = .8;
head.updateMatrixWorld();
assert(hatBatch.matrixWorld.equals(head.matrixWorld), 'The hat inherits the head rotation');
let disposed = 0;
merged.geometry.addEventListener('dispose', () => disposed++);
batch.restore();
batch.restore();
assert.equal(disposed, 1);
assert(hair.every(mesh => mesh.visible) && !hatBatch.parent);
assert(root.children.every(mesh => mesh.visible && !mesh.userData.staticBatch));
assert.deepEqual(hits(), before);
console.log('PASS room batching: transforms, UVs, normals, materials, shadows, picking, character layers, restore');
