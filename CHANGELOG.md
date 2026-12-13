# Changelog

## 1.0.0

- Parametric scene scripts (text DSL and JSON) with ten part types: box,
  cylinder, cone, sphere, torus, tube, pyramid, wedge, extruded polygon
  (concave outlines included) and lathe profile.
- Every part is a watertight, outward-wound shell; edge-manifold validation
  with per-part problems, plus interpenetration warnings between parts.
- Measurements: volume, surface area, bounds, centroid, triangle counts.
- Exporters: binary and ASCII STL, OBJ, PLY, glTF 2.0 (embedded buffer),
  shaded isometric SVG preview.
- CLI (`build`, `inspect`, `validate`, `preview`, `example`, `serve`, `mcp`),
  a local web studio with orbit/zoom and downloads, and an MCP stdio server
  with four tools. Zero dependencies, Node.js 18+.
