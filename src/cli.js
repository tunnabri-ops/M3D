#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const M = require('./m3d');

const HELP = `M3D — headless parametric 3D modelling for scripts and AI agents

Usage:
  m3d build   <scene.m3d|scene.json> [--out model.stl] [--format stl|stl-ascii|obj|ply|gltf|svg]
  m3d inspect <scene> [--json]
  m3d validate <scene>            exit 1 if any part is not watertight
  m3d preview <scene> [--out preview.svg] [--yaw -35] [--pitch 28]
  m3d example <bracket|mug|rocket> [--out scene.m3d]
  m3d serve   [--port 4173]       local web studio
  m3d mcp                         MCP stdio server (4 tools)

A scene is a text script (one part per line) or JSON. Example:

  box      base size=60,40,6 at=0,0,3 color=grey
  cylinder boss radius=9 height=14 at=0,0,13 color=teal

Part types: ${M.PRIMITIVE_TYPES.join(', ')}
Units are whatever you use; millimetres by convention. Z is up.
Parts are separate watertight shells — there is no CSG boolean fusion,
and interpenetrating parts are reported by "inspect" instead of hidden.
`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (key === 'json') flags.json = true;
      else flags[key] = argv[++i];
    } else positional.push(arg);
  }
  return { positional, flags };
}

function loadScene(file) {
  if (!file) throw new Error('give a scene file, e.g. m3d inspect examples/bracket.m3d');
  const text = fs.readFileSync(file, 'utf8');
  const name = path.basename(file).replace(/\.[^.]+$/, '');
  return M.buildScene(M.parseSceneInput(text, name));
}

const round = (n, places = 3) => Number(n.toFixed(places));

function printInspect(info) {
  console.log(`${info.name}: ${info.partCount} part(s), ${info.triangles} triangles, ${info.vertices} vertices`);
  console.log(`  bounds   ${info.bounds.size.map((v) => round(v, 2)).join(' x ')}` +
    `  (min ${info.bounds.min.map((v) => round(v, 2)).join(', ')})`);
  console.log(`  volume   ${round(info.volume, 2)}   surface area ${round(info.area, 2)}`);
  console.log(`  shells   ${info.watertight ? 'all watertight' : 'NOT watertight — see below'}`);
  for (const part of info.parts) {
    console.log(`  - ${part.name}: ${part.triangles} tris, volume ${round(part.volume, 2)}, ` +
      `size ${part.bounds.size.map((v) => round(v, 2)).join(' x ')}, ` +
      (part.validation.ok ? 'watertight' : `PROBLEMS: ${part.validation.problems.join('; ')}`));
  }
  for (const overlap of info.overlaps) {
    console.log(`  ! overlap ${overlap.a} / ${overlap.b}: ${overlap.note}`);
  }
}

function exportScene(built, format) {
  switch (format) {
    case 'stl': return { data: Buffer.from(M.toSTLBinary(built)), binary: true };
    case 'stl-ascii': return { data: M.toSTLAscii(built) };
    case 'obj': return { data: M.toOBJ(built) };
    case 'ply': return { data: M.toPLY(built) };
    case 'gltf': return { data: JSON.stringify(M.toGLTF(built), null, 2) + '\n' };
    case 'svg': return { data: M.toSVG(built) };
    default: throw new Error(`unknown format "${format}" — use stl, stl-ascii, obj, ply, gltf or svg`);
  }
}

function formatFromOut(out, fallback) {
  if (!out) return fallback;
  const ext = path.extname(out).slice(1).toLowerCase();
  return ['stl', 'obj', 'ply', 'gltf', 'svg'].includes(ext) ? ext : fallback;
}

function serve(port) {
  const root = path.join(__dirname, '..');
  const routes = {
    '/': ['public/index.html', 'text/html; charset=utf-8'],
    '/index.html': ['public/index.html', 'text/html; charset=utf-8'],
    '/m3d.js': ['src/m3d.js', 'text/javascript; charset=utf-8'],
  };
  const server = http.createServer((req, res) => {
    const route = routes[(req.url || '/').split('?')[0]];
    if (!route) { res.writeHead(404); res.end('not found'); return; }
    fs.readFile(path.join(root, route[0]), (err, data) => {
      if (err) { res.writeHead(500); res.end(String(err)); return; }
      res.writeHead(200, { 'content-type': route[1] });
      res.end(data);
    });
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`M3D studio at http://127.0.0.1:${port}/  (Ctrl+C to stop)`);
  });
}

function main(argv) {
  const [command, ...rest] = argv;
  const { positional, flags } = parseArgs(rest);
  switch (command) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return 0;
    case 'inspect': {
      const info = M.inspectScene(loadScene(positional[0]));
      if (flags.json) console.log(JSON.stringify(info, null, 2));
      else printInspect(info);
      return 0;
    }
    case 'validate': {
      const info = M.inspectScene(loadScene(positional[0]));
      printInspect(info);
      if (!info.ok) {
        console.error('validation FAILED');
        return 1;
      }
      console.log('validation passed: every part is a watertight, outward-wound shell');
      return 0;
    }
    case 'build': {
      const built = loadScene(positional[0]);
      const format = flags.format || formatFromOut(flags.out, 'stl');
      const { data } = exportScene(built, format);
      const info = M.inspectScene(built);
      if (flags.out) {
        fs.writeFileSync(flags.out, data);
        console.log(`wrote ${flags.out} (${format}, ${info.partCount} parts, ${info.triangles} triangles, ` +
          `volume ${round(info.volume, 2)}, ${info.watertight ? 'watertight' : 'NOT watertight'})`);
      } else if (Buffer.isBuffer(data)) {
        process.stdout.write(data);
      } else {
        process.stdout.write(data);
      }
      return info.ok ? 0 : 1;
    }
    case 'preview': {
      const built = loadScene(positional[0]);
      const svg = M.toSVG(built, {
        yaw: flags.yaw === undefined ? undefined : Number(flags.yaw),
        pitch: flags.pitch === undefined ? undefined : Number(flags.pitch),
      });
      if (flags.out) {
        fs.writeFileSync(flags.out, svg);
        console.log(`wrote ${flags.out}`);
      } else process.stdout.write(svg);
      return 0;
    }
    case 'example': {
      const name = positional[0];
      if (!M.EXAMPLES[name]) {
        throw new Error(`unknown example "${name}" — use one of: ${Object.keys(M.EXAMPLES).join(', ')}`);
      }
      const text = M.EXAMPLES[name] + '\n';
      if (flags.out) {
        fs.writeFileSync(flags.out, text);
        console.log(`wrote ${flags.out}`);
      } else process.stdout.write(text);
      return 0;
    }
    case 'serve':
      serve(Number(flags.port || 4173));
      return 0;
    case 'mcp':
      require('./mcp').start();
      return 0;
    default:
      console.error(`unknown command "${command}"\n`);
      console.log(HELP);
      return 2;
  }
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`m3d: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { main };
