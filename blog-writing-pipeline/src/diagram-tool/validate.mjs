import fs from 'node:fs';
import { decodeXmlEntities, extractMxfile, isAncestor, parseGraph } from './mxfile.mjs';

function boxOverlap(a, b, tolerance = 2) {
  const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (ox >= tolerance && oy >= tolerance) {
    return { ox: Math.round(ox), oy: Math.round(oy) };
  }
  return null;
}

/**
 * Liang-Barsky line segment vs axis-aligned rectangle intersection test.
 * Inset slightly (inset px) so touching a boundary does not false-positive.
 */
function segmentIntersectsBox(p1, p2, box, inset = 1.5) {
  const minX = box.x + inset;
  const maxX = box.x + box.width - inset;
  const minY = box.y + inset;
  const maxY = box.y + box.height - inset;
  if (minX >= maxX || minY >= maxY) return false;

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  let t0 = 0;
  let t1 = 1;

  const checks = [
    [-dx, p1.x - minX],
    [dx, maxX - p1.x],
    [-dy, p1.y - minY],
    [dy, maxY - p1.y],
  ];

  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

/**
 * Strict interior segment-segment intersection test (excludes shared endpoints).
 */
function segmentsCross(a1, a2, b1, b2) {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-6) return false;

  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / denom;
  const u = ((b1.x - a1.x) * day - (b1.y - a1.y) * dax) / denom;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}

function boxCenter(box) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function anchorPoint(box, fracX, fracY, towardsPoint) {
  if (fracX !== undefined && fracY !== undefined) {
    return {
      x: box.x + Number(fracX) * box.width,
      y: box.y + Number(fracY) * box.height,
    };
  }
  const c = boxCenter(box);
  if (!towardsPoint) return c;
  const dx = towardsPoint.x - c.x;
  const dy = towardsPoint.y - c.y;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return c;
  const scaleX = dx !== 0 ? (box.width / 2) / Math.abs(dx) : Infinity;
  const scaleY = dy !== 0 ? (box.height / 2) / Math.abs(dy) : Infinity;
  const scale = Math.min(scaleX, scaleY);
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}

function buildEdgePolyline(edge, vertexMap) {
  const srcVertex = edge.source ? vertexMap.get(edge.source) : null;
  const tgtVertex = edge.target ? vertexMap.get(edge.target) : null;
  const waypoints = edge.geometry?.points ?? [];

  const firstRef = waypoints[0] ?? (tgtVertex?.box ? boxCenter(tgtVertex.box) : edge.geometry?.targetPoint);
  const lastRef = waypoints[waypoints.length - 1] ?? (srcVertex?.box ? boxCenter(srcVertex.box) : edge.geometry?.sourcePoint);

  let start = edge.geometry?.sourcePoint ?? null;
  if (!start && srcVertex?.box) {
    start = anchorPoint(srcVertex.box, edge.style.exitX, edge.style.exitY, firstRef);
  }

  let end = edge.geometry?.targetPoint ?? null;
  if (!end && tgtVertex?.box) {
    end = anchorPoint(tgtVertex.box, edge.style.entryX, edge.style.entryY, lastRef);
  }

  if (!start || !end) return [];

  const rawPoints = [start, ...waypoints, end];
  const isOrtho =
    edge.style.edgeStyle === 'orthogonalEdgeStyle' ||
    edge.style.edgeStyle === 'elbowEdgeStyle' ||
    edge.style.edgeStyle === 'entityRelationEdgeStyle';

  // If orthogonal edge has 2 points that are diagonal with no waypoints, approximate standard mid-step
  if (isOrtho && rawPoints.length === 2) {
    const [a, b] = rawPoints;
    if (Math.abs(a.x - b.x) > 4 && Math.abs(a.y - b.y) > 4) {
      const midX = (a.x + b.x) / 2;
      return [a, { x: midX, y: a.y }, { x: midX, y: b.y }, b];
    }
  }
  return rawPoints;
}

export function stripHtmlToLines(html) {
  if (!html) return [];
  const withBreaks = String(html)
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(?:div|p|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeXmlEntities(withBreaks)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function estimateLineWidthPx(line, fontSize) {
  let width = 0;
  for (const ch of line) {
    const code = ch.codePointAt(0);
    if (
      (code >= 0xac00 && code <= 0xd7af) || // Hangul Syllables
      (code >= 0x3131 && code <= 0x318e) || // Hangul Compat Jamo
      (code >= 0x4e00 && code <= 0x9fff) || // CJK Unified
      (code >= 0x3000 && code <= 0x30ff)
    ) {
      width += fontSize * 1.02;
    } else if (ch === ' ' || ch === '.' || ch === ',' || ch === ':' || ch === ';' || ch === '|' || ch === '·') {
      width += fontSize * 0.32;
    } else if (/[A-ZWM@]/.test(ch)) {
      width += fontSize * 0.68;
    } else {
      width += fontSize * 0.56;
    }
  }
  return width;
}

function summarizeLabel(value, fallbackId) {
  const lines = stripHtmlToLines(value);
  if (!lines.length) return `#${fallbackId}`;
  const joined = lines.join(' / ');
  return joined.length > 36 ? `${joined.slice(0, 35)}…` : joined;
}

/**
 * Validates a .drawio or .drawio.svg file for structural integrity, node overlap,
 * edge-to-obstacle collisions, edge crossings, and text overflow.
 */
export function validateDiagram(filePath, options = {}) {
  const errors = [];
  const warnings = [];
  const stats = { vertices: 0, leafVertices: 0, containers: 0, edges: 0 };

  if (!fs.existsSync(filePath)) {
    return { ok: false, errors: [`File not found: ${filePath}`], warnings, stats };
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const expectSvg = filePath.endsWith('.drawio.svg') || filePath.endsWith('.svg');

  let extracted;
  try {
    extracted = extractMxfile(raw);
  } catch (err) {
    return {
      ok: false,
      errors: [`Failed to parse mxfile/diagram XML: ${err.message}`],
      warnings,
      stats,
    };
  }

  if (expectSvg) {
    if (!extracted.isSvg) {
      errors.push('Expected an SVG file (<svg> root missing).');
    }
    if (!extracted.svgDims) {
      errors.push('SVG is missing a valid viewBox or positive width/height.');
    }
    if (!extracted.mxfileXml) {
      errors.push('SVG does not contain embedded Draw.io XML (content="<mxfile..."). Re-export with --embed-diagram.');
    }
  }

  if (!extracted.graphModelXml) {
    errors.push('Missing <mxGraphModel> inside diagram.');
    return { ok: false, errors, warnings, stats };
  }

  const { cells, vertices, edges } = parseGraph(extracted.graphModelXml);
  const vertexMap = new Map(vertices.map((v) => [v.id, v]));

  const drawableVertices = vertices.filter((v) => v.box && v.box.width > 0 && v.box.height > 0 && !v.isEdgeLabel);
  const leafVertices = drawableVertices.filter((v) => !v.isContainer);
  const containers = drawableVertices.filter((v) => v.isContainer);

  stats.vertices = drawableVertices.length;
  stats.leafVertices = leafVertices.length;
  stats.containers = containers.length;
  stats.edges = edges.length;

  if (drawableVertices.length === 0) {
    errors.push('Diagram has 0 positioned vertices.');
  }

  // 1. Node-to-node overlap check (leaf vs leaf, and sibling container vs sibling container)
  const overlapTol = options.overlapTolerance ?? 2;
  for (let i = 0; i < leafVertices.length; i++) {
    for (let j = i + 1; j < leafVertices.length; j++) {
      const a = leafVertices[i];
      const b = leafVertices[j];
      if (isAncestor(cells, a.id, b.id) || isAncestor(cells, b.id, a.id)) continue;
      // Allow an explicit decorative icon/badge placed inside a same-parent card only if explicitly marked connectable=0 + shape=image
      const aIsInlineIcon = a.style.shape === 'image' && a.style.connectable === '0';
      const bIsInlineIcon = b.style.shape === 'image' && b.style.connectable === '0';
      if (aIsInlineIcon !== bIsInlineIcon) continue;

      const ov = boxOverlap(a.box, b.box, overlapTol);
      if (ov) {
        errors.push(
          `Node overlap (${ov.ox}x${ov.oy}px): "${summarizeLabel(a.value, a.id)}" (${a.id}) overlaps "${summarizeLabel(b.value, b.id)}" (${b.id}).`,
        );
      }
    }
  }

  for (let i = 0; i < containers.length; i++) {
    for (let j = i + 1; j < containers.length; j++) {
      const a = containers[i];
      const b = containers[j];
      if (a.parent !== b.parent) continue;
      const ov = boxOverlap(a.box, b.box, overlapTol);
      if (ov) {
        errors.push(
          `Container overlap (${ov.ox}x${ov.oy}px): "${summarizeLabel(a.value, a.id)}" (${a.id}) overlaps "${summarizeLabel(b.value, b.id)}" (${b.id}).`,
        );
      }
    }
  }

  // 2. Edge integrity, edge-to-obstacle collision & edge-to-edge crossing checks
  const edgePolylines = [];
  for (const edge of edges) {
    if (edge.source && !cells.has(edge.source)) {
      errors.push(`Dangling edge: edge ${edge.id} references missing source cell "${edge.source}".`);
      continue;
    }
    if (edge.target && !cells.has(edge.target)) {
      errors.push(`Dangling edge: edge ${edge.id} references missing target cell "${edge.target}".`);
      continue;
    }
    const pts = buildEdgePolyline(edge, vertexMap);
    if (pts.length < 2) continue;
    edgePolylines.push({ edge, pts });

    for (let s = 0; s < pts.length - 1; s++) {
      const p1 = pts[s];
      const p2 = pts[s + 1];
      for (const node of leafVertices) {
        if (node.id === edge.source || node.id === edge.target) continue;
        if (edge.source && isAncestor(cells, node.id, edge.source)) continue;
        if (edge.target && isAncestor(cells, node.id, edge.target)) continue;
        if (edge.source && isAncestor(cells, edge.source, node.id)) continue;
        if (edge.target && isAncestor(cells, edge.target, node.id)) continue;
        // Skip transparent free-floating caption notes that have no box fill/stroke? No—edges crossing text also looks bad!
        if (segmentIntersectsBox(p1, p2, node.box, 1.5)) {
          errors.push(
            `Edge collision: edge ${edge.id} (${edge.source ?? 'pt'} -> ${edge.target ?? 'pt'}) passes through node "${summarizeLabel(node.value, node.id)}" (${node.id}).`,
          );
          break;
        }
      }
    }
  }

  for (let i = 0; i < edgePolylines.length; i++) {
    for (let j = i + 1; j < edgePolylines.length; j++) {
      const ea = edgePolylines[i];
      const eb = edgePolylines[j];
      let crossed = false;
      for (let sa = 0; sa < ea.pts.length - 1 && !crossed; sa++) {
        for (let sb = 0; sb < eb.pts.length - 1; sb++) {
          if (segmentsCross(ea.pts[sa], ea.pts[sa + 1], eb.pts[sb], eb.pts[sb + 1])) {
            crossed = true;
            const msg = `Edge crossing: edge ${ea.edge.id} crosses edge ${eb.edge.id}.`;
            if (options.strictCrossings) {
              errors.push(msg);
            } else {
              warnings.push(msg);
            }
            break;
          }
        }
      }
    }
  }

  // 3. Container boundary clipping check (children must stay inside parent container)
  for (const container of containers) {
    for (const childId of container.children) {
      const child = vertexMap.get(childId);
      if (!child?.box || child.isEdgeLabel) continue;
      if (child.style.shape === 'image' && child.style.connectable === '0') continue;
      const c = child.box;
      const p = container.box;
      if (c.x < p.x - 1 || c.y < p.y - 1 || c.x + c.width > p.x + p.width + 1 || c.y + c.height > p.y + p.height + 1) {
        errors.push(
          `Container overflow: "${summarizeLabel(child.value, child.id)}" (${child.id}) extends outside parent container "${summarizeLabel(container.value, container.id)}" (${container.id}).`,
        );
      }
    }
  }

  // 4. Sibling alignment jitter check (flags 1..10px unintentional misalignment on same row/col)
  const contentCards = leafVertices.filter((v) => !(v.style.shape === 'image' && v.style.connectable === '0'));
  for (let i = 0; i < contentCards.length; i++) {
    for (let j = i + 1; j < contentCards.length; j++) {
      const a = contentCards[i];
      const b = contentCards[j];
      if (a.parent !== b.parent) continue;
      const aCy = a.box.y + a.box.height / 2;
      const bCy = b.box.y + b.box.height / 2;
      const aCx = a.box.x + a.box.width / 2;
      const bCx = b.box.x + b.box.width / 2;
      const dy = Math.abs(aCy - bCy);
      const dx = Math.abs(aCx - bCx);
      const horizOverlap = Math.min(a.box.x + a.box.width, b.box.x + b.box.width) - Math.max(a.box.x, b.box.x);
      const vertOverlap = Math.min(a.box.y + a.box.height, b.box.y + b.box.height) - Math.max(a.box.y, b.box.y);

      if (horizOverlap < 0 && dy >= 2 && dy <= 10) {
        warnings.push(
          `Row alignment jitter (${Math.round(dy)}px): "${summarizeLabel(a.value, a.id)}" and "${summarizeLabel(b.value, b.id)}" are nearly on the same row.`,
        );
      }
      if (vertOverlap < 0 && dx >= 2 && dx <= 10) {
        warnings.push(
          `Column alignment jitter (${Math.round(dx)}px): "${summarizeLabel(a.value, a.id)}" and "${summarizeLabel(b.value, b.id)}" are nearly on the same column.`,
        );
      }
    }
  }

  // 5. Text overflow estimation
  for (const node of leafVertices) {
    if (!node.value) continue;
    // Skip SVG/icon-only nodes whose label sits below the shape (verticalLabelPosition=bottom)
    if (node.style.verticalLabelPosition === 'bottom') continue;

    const lines = stripHtmlToLines(node.value);
    if (!lines.length) continue;

    const fontSize = Number(node.style.fontSize) || 12;
    const isWrapped = node.style.whiteSpace === 'wrap';
    const spacingLeft = Number(node.style.spacingLeft) || 0;
    const spacingRight = Number(node.style.spacingRight) || 0;
    const availWidth = Math.max(20, node.box.width - 10 - spacingLeft - spacingRight);

    if (isWrapped) {
      let wrappedLines = 0;
      for (const line of lines) {
        const w = estimateLineWidthPx(line, fontSize);
        wrappedLines += Math.max(1, Math.ceil(w / availWidth));
      }
      const neededHeight = wrappedLines * fontSize * 1.38;
      if (neededHeight > node.box.height + 6) {
        warnings.push(
          `Text height risk on "${summarizeLabel(node.value, node.id)}" (${node.id}): ~${Math.round(neededHeight)}px needed vs ${node.box.height}px box height.`,
        );
      }
    } else {
      const maxLineW = Math.max(...lines.map((l) => estimateLineWidthPx(l, fontSize)));
      if (maxLineW > availWidth * 1.18) {
        warnings.push(
          `Text width risk on "${summarizeLabel(node.value, node.id)}" (${node.id}): ~${Math.round(maxLineW)}px wide vs ${Math.round(availWidth)}px available.`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats,
    svgDims: extracted.svgDims,
  };
}
