'use strict';
/* Minimal MCP stdio server: newline-delimited JSON-RPC 2.0, no dependencies. */
const M = require('./m3d');

const TOOLS = [
  {
    name: 'build_scene',
    description: 'Build a parametric 3D scene from a text script or JSON and return measurements: parts, triangles, volume, bounds, watertight status and overlap warnings. Part types: ' + M.PRIMITIVE_TYPES.join(', ') + '. One part per line, e.g. "box base size=60,40,6 at=0,0,3 color=grey".',
    inputSchema: {
      type: 'object',
      properties: {
        scene: { type: 'string', description: 'Scene script (one part per line) or JSON with a parts list' },
        name: { type: 'string', description: 'Scene name' },
      },
      required: ['scene'],
    },
  },
  {
    name: 'validate_scene',
    description: 'Check every part of a scene is a watertight, outward-wound shell (edge-manifold check) and report any problems per part.',
    inputSchema: {
      type: 'object',
      properties: { scene: { type: 'string' } },
      required: ['scene'],
    },
  },
  {
    name: 'export_mesh',
    description: 'Export a scene as OBJ, ASCII STL, PLY or glTF text. Binary STL is available from the CLI (m3d build).',
    inputSchema: {
      type: 'object',
      properties: {
        scene: { type: 'string' },
        format: { type: 'string', enum: ['obj', 'stl-ascii', 'ply', 'gltf'] },
      },
      required: ['scene', 'format'],
    },
  },
  {
    name: 'preview_svg',
    description: 'Render an isometric SVG preview of a scene (no GPU needed) so an agent or human can eyeball the shape.',
    inputSchema: {
      type: 'object',
      properties: {
        scene: { type: 'string' },
        yaw: { type: 'number', description: 'Degrees, default -35' },
        pitch: { type: 'number', description: 'Degrees, default 28' },
      },
      required: ['scene'],
    },
  },
];

function callTool(name, args) {
  const built = M.buildScene(M.parseSceneInput(args.scene, args.name));
  switch (name) {
    case 'build_scene':
      return JSON.stringify(M.inspectScene(built), null, 2);
    case 'validate_scene': {
      const info = M.inspectScene(built);
      return JSON.stringify({
        ok: info.ok,
        watertight: info.watertight,
        parts: info.parts.map((p) => p.validation),
        overlaps: info.overlaps,
      }, null, 2);
    }
    case 'export_mesh':
      if (args.format === 'obj') return M.toOBJ(built);
      if (args.format === 'stl-ascii') return M.toSTLAscii(built);
      if (args.format === 'ply') return M.toPLY(built);
      if (args.format === 'gltf') return JSON.stringify(M.toGLTF(built));
      throw new Error(`unknown format "${args.format}"`);
    case 'preview_svg':
      return M.toSVG(built, { yaw: args.yaw, pitch: args.pitch });
    default:
      throw new Error(`unknown tool "${name}"`);
  }
}

function handle(message) {
  const { id, method, params } = message;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const error = (code, text) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
  try {
    switch (method) {
      case 'initialize':
        return reply({
          protocolVersion: (params && params.protocolVersion) || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'm3d', version: '1.0.0' },
        });
      case 'notifications/initialized':
        return null;
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: TOOLS });
      case 'tools/call': {
        try {
          const text = callTool(params.name, params.arguments || {});
          return reply({ content: [{ type: 'text', text }] });
        } catch (err) {
          return reply({ content: [{ type: 'text', text: `error: ${err.message}` }], isError: true });
        }
      }
      default:
        return id === undefined ? null : error(-32601, `method not found: ${method}`);
    }
  } catch (err) {
    return id === undefined ? null : error(-32603, err.message);
  }
}

function start(input = process.stdin, output = process.stdout) {
  let buffer = '';
  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const response = handle(message);
      if (response) output.write(JSON.stringify(response) + '\n');
    }
  });
}

module.exports = { start, handle, TOOLS };
if (require.main === module) start();
