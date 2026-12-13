# M3D

Headless parametric 3D modelling for scripts and AI agents. Describe a model
as a short text script — one part per line — and get watertight meshes you can
measure, validate and export as STL, OBJ, PLY, glTF or an SVG preview. No
Blender install, no GPU, no dependencies: one small Node.js program with a
CLI, a local web studio and an MCP server.

```text
# bracket.m3d  (units: mm, Z is up)
box      base  size=60,40,6   at=0,0,3    color=grey
box      wall  size=60,6,44   at=0,17,25  color=grey
cylinder boss  radius=9 height=14 at=0,-6,13 color=teal
wedge    rib   size=6,30,34   at=0,2,23   color=orange
```

```sh
node src/cli.js inspect  examples/bracket.m3d
node src/cli.js validate examples/bracket.m3d
node src/cli.js build    examples/bracket.m3d --out bracket.stl
node src/cli.js preview  examples/bracket.m3d --out bracket.svg
node src/cli.js serve            # web studio at http://127.0.0.1:4173/
node src/cli.js mcp              # MCP stdio server for coding agents
```

Requires Node.js 18 or newer. There is nothing to install.

## Why

Agents and scripts that need a 3D part usually end up driving a heavyweight
desktop modeller through a scripting API, or hand-writing triangle soup that
nothing can print. M3D takes the opposite trade: a tiny declarative language
over parametric primitives, where every part is a watertight, outward-wound
shell by construction — and a validator that proves it edge by edge before
you export.

## The scene script

One part per line; `#` starts a comment. Each part is centred on the origin
and then placed with `at`, `rot` (degrees, X then Y then Z) and `scale`.

| Part | Keys | Notes |
| --- | --- | --- |
| `box` | `size=w,d,h` | |
| `cylinder` | `radius`, `height`, `segments` | capped, axis along Z |
| `cone` | `radius`, `height`, `segments` | |
| `sphere` | `radius`, `segments`, `rings` | |
| `torus` | `radius` (ring), `tube`, `segments`, `tubeSegments` | |
| `tube` | `outer`, `inner`, `height`, `segments` | hollow pipe with a real bore |
| `pyramid` | `size=w,d,h` | |
| `wedge` | `size=w,d,h` | ramp, full height at the back (+Y) |
| `extrude` | `depth`, `points=x,y;x,y;...` | any simple polygon, concave included |
| `lathe` | `profile=r,z;r,z;...`, `segments` | revolved profile, bottom to top |

Common keys on every part: `at=x,y,z`, `rot=x,y,z`, `scale=s` or
`scale=sx,sy,sz`, and `color=` a name (`teal`, `amber`, `indigo`, …) or
`#rrggbb`.

JSON works too, with the same field names:

```json
{ "name": "knob", "parts": [
  { "type": "lathe", "name": "body", "profile": [[0,0],[16,0],[18,6],[18,20],[0,24]] },
  { "type": "torus", "name": "grip", "radius": 18, "tube": 2.5, "at": [0,0,12], "color": "amber" }
] }
```

## What you get back

`inspect` reports part count, triangles, bounds, total volume and surface
area, per-part measurements, and two kinds of honesty checks:

- **Watertight validation** — every edge must be shared by exactly two
  oppositely wound faces, with no degenerate triangles and a positive signed
  volume. `validate` exits non-zero if any part fails, so it can gate CI.
- **Overlap warnings** — parts are separate shells (see Limits). When two
  shells interpenetrate, `inspect` says so by name instead of letting you
  discover it in a slicer.

Exports: binary STL (default), ASCII STL, OBJ with per-part groups and vertex
normals, PLY with vertex colours, glTF 2.0 with an embedded buffer and a
material per part (rotated to glTF's Y-up convention), and a shaded isometric
SVG preview rendered without a GPU.

## Web studio

`node src/cli.js serve` opens a local studio: edit the script, watch the
model rebuild, drag to orbit, scroll to zoom, and download STL/OBJ/glTF/SVG.
It runs the exact same core as the CLI in the browser — a small software
renderer, so it works without WebGL.

## MCP server

`node src/cli.js mcp` speaks MCP over stdio with four tools:

- `build_scene` — script/JSON in, measurements and validation out
- `validate_scene` — watertight report per part
- `export_mesh` — OBJ, ASCII STL, PLY or glTF text
- `preview_svg` — isometric SVG an agent can attach or a human can open

Point any MCP client at `node /path/to/M3D/src/cli.js mcp`. `SKILL.md` in
this repo describes the workflow for agent-skill loaders.

## Library use

```js
const M = require('./src/m3d');
const built = M.buildScene(M.parseDSL('box base size=60,40,6 at=0,0,3'));
console.log(M.inspectScene(built).volume); // 14400
require('node:fs').writeFileSync('base.stl', M.toSTLBinary(built));
```

## Limits, stated plainly

- **No CSG booleans.** There is no union/subtract/intersect engine. Parts
  merge as separate watertight shells; interpenetration is detected and
  reported. Most slicers union overlapping shells when printing, but other
  tools may treat them as distinct solids — design parts to touch rather
  than sink into each other when that matters.
- **Faceted curves.** Cylinders, spheres and lathes are polygonal; raise
  `segments` for smoother prints. Volumes converge to the analytic value as
  segments rise (the tests check this).
- **Extrude outlines must be simple** (non-self-intersecting); crossing
  outlines are rejected with the offending edges named. Holes in an outline
  are not supported — model a hole with a `tube` or a lathe profile instead.
- **Units are yours.** Millimetres by convention; nothing is scaled for you.
- The SVG preview and studio use a painter's-algorithm renderer: correct for
  opaque convex-ish parts, occasionally imperfect where shells interpenetrate.

## Examples

`examples/` holds three ready scenes — `bracket.m3d`, `mug.m3d` (lathe body
plus torus handle) and `rocket.m3d` — also available via
`node src/cli.js example mug`.

## Tests

```sh
npm test   # node --test, 22 tests
```

The suite checks analytic volumes for every primitive, manifold/Euler
properties, concave extrusion, transform behaviour (including mirroring),
DSL error messages, overlap detection, every exporter, and the MCP tools.

## Licence

MIT — see `LICENSE`.

Inspired by [wrong-nebula/sculta](https://github.com/wrong-nebula/sculta),
the headless 3D modelling engine for AI agents that was trending when this
was built. M3D is an independent implementation with its own language and
scope; no code or assets are shared.
