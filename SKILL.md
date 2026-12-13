---
name: m3d
description: Build parametric 3D models from a short text script and export watertight STL/OBJ/PLY/glTF meshes, with measurements and validation. Use when a user or agent needs a 3D part, bracket, enclosure, knob or printable shape without a desktop modeller.
---

# M3D — parametric 3D from a text script

## When to use

- A printable part, bracket, enclosure, knob, stand or toy shape is needed.
- A model must be measured (volume, bounds) or checked watertight before use.
- An agent needs an SVG preview of a shape it designed.

## How

Write one part per line (`#` comments allowed), Z up, units of your choice
(millimetres by convention). Parts are centred on the origin, then placed
with `at=x,y,z`, `rot=x,y,z` (degrees) and `scale=s`.

```text
box      base size=60,40,6 at=0,0,3 color=grey
cylinder boss radius=9 height=14 at=0,0,13 color=teal
```

Part types: `box` (size), `cylinder`/`cone` (radius, height, segments),
`sphere` (radius), `torus` (radius, tube), `tube` (outer, inner, height),
`pyramid`/`wedge` (size), `extrude` (depth, points=x,y;x,y;...),
`lathe` (profile=r,z;r,z;... bottom to top).

Then, from this repo:

```sh
node src/cli.js inspect  scene.m3d          # measurements + overlap warnings
node src/cli.js validate scene.m3d          # exits 1 if a shell is not watertight
node src/cli.js build    scene.m3d --out scene.stl
node src/cli.js preview  scene.m3d --out scene.svg
```

Or run the MCP server (`node src/cli.js mcp`) and call `build_scene`,
`validate_scene`, `export_mesh` or `preview_svg`.

## Rules that keep models printable

- There is no CSG boolean fusion: parts are separate watertight shells.
  `inspect` reports interpenetrating parts by name — prefer parts that touch
  over parts that sink into each other when the consumer is not a slicer.
- Raise `segments` on curved parts for smoother prints (48-96 is typical).
- Extrude outlines must be simple polygons; model holes with `tube` or a
  `lathe` profile instead of outline holes.
- Always `validate` before handing over an STL, and state the bounds and
  volume you measured rather than estimating them.
