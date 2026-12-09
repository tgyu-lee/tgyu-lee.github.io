import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLucideIcons } from './icons.mjs';
import { extractMxfile, parseGraph } from './mxfile.mjs';
import { captureDiagramPng, findDrawioBin, renderDrawio } from './render.mjs';
import { validateDiagram } from './validate.mjs';

export { extractMxfile, parseGraph, validateDiagram, findDrawioBin, renderDrawio, captureDiagramPng, resolveLucideIcons };

function printValidation(filePath, result) {
  const status = result.ok ? 'PASS' : 'FAIL';
  const dimLabel = result.svgDims ? `, ${result.svgDims.width}x${result.svgDims.height}` : '';
  console.log(
    `[diagram-tool] ${status} ${filePath} (nodes=${result.stats.leafVertices}, containers=${result.stats.containers}, edges=${result.stats.edges}${dimLabel})`,
  );
  for (const err of result.errors) {
    console.error(`  ERROR: ${err}`);
  }
  for (const warn of result.warnings) {
    console.warn(`  WARN:  ${warn}`);
  }
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`Usage:
  node src/diagram-tool/index.mjs check-cli
  node src/diagram-tool/index.mjs validate <file.drawio|file.drawio.svg> [--strict-crossings]
  node src/diagram-tool/index.mjs render <in.drawio> <out.drawio.svg> [--no-validate] [--transparent] [--border=16]
  node src/diagram-tool/index.mjs preview <file.drawio.svg> <out.png>`);
    process.exit(0);
  }

  if (cmd === 'check-cli') {
    const bin = findDrawioBin();
    if (!bin) {
      console.error('Draw.io CLI not found. Install with: brew install --cask drawio');
      process.exit(1);
    }
    console.log(`Draw.io CLI ready: ${bin}`);
    return;
  }

  if (cmd === 'validate') {
    const target = rest.find((a) => !a.startsWith('--'));
    if (!target) {
      console.error('Missing file path.');
      process.exit(1);
    }
    const strictCrossings = rest.includes('--strict-crossings');
    const result = validateDiagram(path.resolve(target), { strictCrossings });
    printValidation(target, result);
    if (!result.ok) process.exit(1);
    return;
  }

  if (cmd === 'render') {
    const positional = rest.filter((a) => !a.startsWith('--'));
    const [inputArg, outputArg] = positional;
    if (!inputArg || !outputArg) {
      console.error('Usage: render <in.drawio> <out.drawio.svg>');
      process.exit(1);
    }
    const inputPath = path.resolve(inputArg);
    const outputPath = path.resolve(outputArg);
    const skipValidate = rest.includes('--no-validate');
    const transparent = rest.includes('--transparent');
    const borderFlag = rest.find((a) => a.startsWith('--border='));
    const border = borderFlag ? Number(borderFlag.split('=')[1]) : 16;

    if (!skipValidate) {
      const preCheck = validateDiagram(inputPath);
      printValidation(inputArg, preCheck);
      if (!preCheck.ok) {
        console.error('Aborting render because source diagram failed validation.');
        process.exit(1);
      }
    }

    let renderSource = inputPath;
    let tmpDir = null;
    try {
      const rawXml = fs.readFileSync(inputPath, 'utf8');
      const resolved = await resolveLucideIcons(rawXml);
      if (resolved.resolvedCount > 0) {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-icons-'));
        renderSource = path.join(tmpDir, path.basename(inputPath));
        fs.writeFileSync(renderSource, resolved.xml, 'utf8');
        console.log(`[diagram-tool] Embedded ${resolved.resolvedCount} Lucide icon(s): ${resolved.icons.join(', ')}`);
      }

      const rendered = renderDrawio(renderSource, outputPath, { border, transparent });
      console.log(
        `[diagram-tool] Rendered ${outputArg} (${rendered.bytes} bytes, ${rendered.dims?.width ?? '?'}x${rendered.dims?.height ?? '?'})`,
      );
    } finally {
      if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    if (!skipValidate) {
      const postCheck = validateDiagram(outputPath);
      printValidation(outputArg, postCheck);
      if (!postCheck.ok) {
        process.exit(1);
      }
    }
    return;
  }

  if (cmd === 'preview') {
    const [svgArg, pngArg] = rest.filter((a) => !a.startsWith('--'));
    if (!svgArg || !pngArg) {
      console.error('Usage: preview <file.drawio.svg> <out.png>');
      process.exit(1);
    }
    const res = captureDiagramPng(path.resolve(svgArg), path.resolve(pngArg));
    console.log(`[diagram-tool] Preview saved: ${res.pngPath} (${res.viewport.width}x${res.viewport.height})`);
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  process.exit(1);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(`[diagram-tool] ${err.message}`);
    process.exit(1);
  });
}
