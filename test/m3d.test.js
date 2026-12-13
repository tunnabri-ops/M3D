'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/m3d');
const { handle } = require('../src/mcp');

const near = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${what}: expected ~${expected}, got ${actual}`);

function part(spec) {
  const mesh = M.buildPart({ name: 'p', ...spec }, 0);
  const validation = M.validateMesh(mesh);
  assert.equal(validation.ok, true, `${spec.type}: ${validation.problems.join('; ')}`);
  return { mesh, stats: M.meshStats(mesh), validation };
}

test('box volume, area and bounds are exact', () => {
  const { stats, validation } = part({ type: 'box', size: [2, 3, 4] });
  assert.equal(stats.volume, 24);
  assert.equal(stats.area, 2 * (2 * 3 + 3 * 4 + 2 * 4));
  assert.deepEqual(stats.bounds.size, [2, 3, 4]);
  assert.equal(validation.eulerCharacteristic, 2);
  assert.equal(stats.triangles, 12);
});

test('cylinder volume approaches pi r^2 h as segments rise', () => {
  const coarse = part({ type: 'cylinder', radius: 2, height: 5, segments: 12 }).stats.volume;
  const fine = part({ type: 'cylinder', radius: 2, height: 5, segments: 256 }).stats.volume;
  const exact = Math.PI * 4 * 5;
  assert.ok(coarse < fine && fine < exact);
  near(fine, exact, 0.01, 'cylinder volume');
});

test('cone and pyramid volumes match their formulas', () => {
  near(part({ type: 'cone', radius: 2, height: 5, segments: 256 }).stats.volume,
    Math.PI * 4 * 5 / 3, 0.01, 'cone');
  assert.equal(part({ type: 'pyramid', size: [6, 4, 3] }).stats.volume, 6 * 4 * 3 / 3);
  assert.equal(part({ type: 'wedge', size: [6, 4, 3] }).stats.volume, 6 * 4 * 3 / 2);
});

test('sphere volume approaches 4/3 pi r^3', () => {
  near(part({ type: 'sphere', radius: 3, segments: 128 }).stats.volume,
    4 / 3 * Math.PI * 27, 0.5, 'sphere');
});

test('torus and tube are genus-1 shells with the right volume', () => {
  const torus = part({ type: 'torus', radius: 5, tube: 1.5, segments: 128, tubeSegments: 64 });
  near(torus.stats.volume, 2 * Math.PI ** 2 * 5 * 2.25, 1.5, 'torus');
  assert.equal(torus.validation.eulerCharacteristic, 0);
  const tube = part({ type: 'tube', outer: 3, inner: 2, height: 4, segments: 256 });
  near(tube.stats.volume, Math.PI * (9 - 4) * 4, 0.02, 'tube');
  assert.equal(tube.validation.eulerCharacteristic, 0);
});

test('extrude handles a concave L profile and either winding', () => {
  const points = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]];
  near(part({ type: 'extrude', depth: 2, points }).stats.volume, 24, 1e-9, 'extrude');
  near(part({ type: 'extrude', depth: 2, points: points.slice().reverse() }).stats.volume, 24, 1e-9, 'extrude reversed');
  // A repeated closing point is accepted.
  near(part({ type: 'extrude', depth: 1, points: [...points, points[0]] }).stats.volume, 12, 1e-9, 'extrude closed');
});

test('extrude rejects a self-crossing outline', () => {
  assert.throws(
    () => M.buildPart({ type: 'extrude', name: 'x', depth: 1, points: [[0, 0], [4, 4], [4, 0], [0, 4]] }, 0),
    /crosses itself/);
});

test('lathe builds a closed vessel profile and a plain cylinder profile', () => {
  near(part({ type: 'lathe', profile: [[0, 0], [2, 0], [2, 5], [0, 5]], segments: 256 }).stats.volume,
    Math.PI * 4 * 5, 0.02, 'lathe cylinder');
  const vessel = part({ type: 'lathe', profile: [[0, 0], [10, 0], [12, 8], [12, 30], [0, 34]], segments: 64 });
  assert.ok(vessel.stats.volume > 0);
  assert.throws(() => M.buildPart({ type: 'lathe', name: 'x', profile: [[2, 5], [2, 0]] }, 0),
    /bottom to top/);
});

test('transforms move, rotate and scale without breaking the shell', () => {
  const moved = part({ type: 'box', size: [2, 2, 2], at: [10, 0, 0] });
  assert.deepEqual(moved.stats.centroid, [10, 0, 0]);
  const rotated = part({ type: 'box', size: [4, 2, 2], rot: [0, 0, 90] });
  near(rotated.stats.bounds.size[0], 2, 1e-9, 'rotated x size');
  near(rotated.stats.bounds.size[1], 4, 1e-9, 'rotated y size');
  assert.equal(part({ type: 'box', size: [1, 1, 1], scale: 3 }).stats.volume, 27);
  // A mirroring (negative) scale keeps faces outward.
  assert.equal(part({ type: 'box', size: [2, 3, 4], scale: [-1, 1, 1] }).stats.volume, 24);
});

test('bad part specs fail with a useful message', () => {
  assert.throws(() => M.buildPart({ type: 'blob', name: 'x' }, 0), /unknown part type/);
  assert.throws(() => M.buildPart({ type: 'box', name: 'x', size: [1, -1, 1] }, 0), /> 0/);
  assert.throws(() => M.buildPart({ type: 'tube', name: 'x', outer: 2, inner: 3, height: 1 }, 0),
    /smaller than the outer/);
  assert.throws(() => M.buildPart({ type: 'box', name: 'x', size: [1, 1, 1], color: 'mauve-ish' }, 0),
    /unknown colour/);
});

test('DSL parses comments, hex colours and every key kind', () => {
  const scene = M.parseDSL([
    '# a comment line',
    'box base size=10,10,2 at=0,0,1 color=#3aa79c # trailing comment',
    'sphere knob radius=3 at=0,0,5 scale=1,1,0.5 color=amber',
    'extrude plate depth=2 points=0,0;8,0;8,8;0,8 at=-4,-4,0',
  ].join('\n'));
  assert.equal(scene.parts.length, 3);
  assert.equal(scene.parts[0].color, '#3aa79c');
  const info = M.inspectScene(M.buildScene(scene));
  assert.equal(info.ok, true);
});

test('DSL errors name the line', () => {
  assert.throws(() => M.parseDSL('box base size=1,1,1\nblob thing radius=2'), /line 2: unknown part type/);
  assert.throws(() => M.parseDSL('box base size=1,1'), /line 1: size must be x,y,z/);
  assert.throws(() => M.parseDSL('box base weight=3'), /line 1: box has no "weight" key/);
  assert.throws(() => M.parseDSL('  \n# only a comment\n'), /empty/);
});

test('JSON scenes and duplicate names', () => {
  const built = M.buildScene(M.parseSceneInput(
    '{"name":"json-scene","parts":[{"type":"box","name":"a","size":[1,2,3]}]}'));
  assert.equal(built.name, 'json-scene');
  assert.throws(() => M.buildScene({ parts: [
    { type: 'box', name: 'a', size: [1, 1, 1] },
    { type: 'box', name: 'a', size: [2, 2, 2] },
  ] }), /duplicate part name/);
});

test('inspect reports interpenetration instead of hiding it', () => {
  const info = M.inspectScene(M.buildScene(M.parseDSL([
    'box a size=10,10,10 at=0,0,0',
    'box b size=10,10,10 at=5,0,0',
    'box c size=2,2,2 at=100,0,0',
  ].join('\n'))));
  assert.equal(info.ok, true);
  assert.equal(info.overlaps.length, 1);
  assert.equal(info.overlaps[0].interpenetrating, true);
  assert.match(info.overlaps[0].note, /no CSG fusion/);
});

test('pointInMesh answers inside and outside', () => {
  const { mesh } = part({ type: 'box', size: [10, 10, 10] });
  assert.equal(M.pointInMesh(mesh, [0, 0, 0]), true);
  assert.equal(M.pointInMesh(mesh, [20, 0, 0]), false);
});

test('a deliberately broken mesh fails validation', () => {
  const { mesh } = part({ type: 'box', size: [2, 2, 2] });
  const broken = { ...mesh, faces: mesh.faces.slice(1) };
  const validation = M.validateMesh(broken);
  assert.equal(validation.ok, false);
  assert.equal(validation.watertight, false);
  assert.ok(validation.openEdges > 0);
});

test('OBJ, PLY and ASCII STL exports carry every triangle', () => {
  const built = M.buildScene(M.parseDSL(M.EXAMPLES.bracket));
  const info = M.inspectScene(built);
  const obj = M.toOBJ(built);
  assert.equal((obj.match(/^f /gm) || []).length, info.triangles);
  assert.equal((obj.match(/^o /gm) || []).length, info.partCount);
  const ply = M.toPLY(built);
  assert.match(ply, new RegExp(`element face ${info.triangles}`));
  const stl = M.toSTLAscii(built);
  assert.equal((stl.match(/facet normal/g) || []).length, info.triangles);
  assert.match(stl, /^solid /);
});

test('binary STL has the exact expected size and count', () => {
  const built = M.buildScene(M.parseDSL(M.EXAMPLES.rocket));
  const info = M.inspectScene(built);
  const bytes = M.toSTLBinary(built);
  assert.equal(bytes.length, 84 + info.triangles * 50);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(80, true), info.triangles);
});

test('glTF export is structurally sound', () => {
  const built = M.buildScene(M.parseDSL(M.EXAMPLES.mug));
  const gltf = M.toGLTF(built);
  assert.equal(gltf.asset.version, '2.0');
  assert.equal(gltf.meshes.length, 2);
  assert.equal(gltf.accessors.length, 6);
  assert.match(gltf.buffers[0].uri, /^data:application\/octet-stream;base64,/);
  const decoded = Buffer.from(gltf.buffers[0].uri.split(',')[1], 'base64');
  assert.equal(decoded.length, gltf.buffers[0].byteLength);
  for (const view of gltf.bufferViews) {
    assert.ok(view.byteOffset + view.byteLength <= decoded.length);
  }
});

test('SVG preview renders one polygon per triangle', () => {
  const built = M.buildScene(M.parseDSL(M.EXAMPLES.bracket));
  const info = M.inspectScene(built);
  const svg = M.toSVG(built);
  assert.match(svg, /^<svg /);
  assert.equal((svg.match(/<polygon/g) || []).length, info.triangles);
});

test('all bundled examples build watertight', () => {
  for (const [name, source] of Object.entries(M.EXAMPLES)) {
    const info = M.inspectScene(M.buildScene(M.parseDSL(source)));
    assert.equal(info.ok, true, name);
    assert.ok(info.volume > 0, name);
  }
});

test('MCP tools list and call round-trip', () => {
  const list = handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(list.result.tools.length, 4);
  const call = handle({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'build_scene', arguments: { scene: 'box a size=2,3,4' } },
  });
  const info = JSON.parse(call.result.content[0].text);
  assert.equal(info.volume, 24);
  assert.equal(info.watertight, true);
  const bad = handle({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'build_scene', arguments: { scene: 'blob a radius=1' } },
  });
  assert.equal(bad.result.isError, true);
});
