import fs from 'node:fs';
import zlib from 'node:zlib';

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeXmlEntities(str) {
  if (!str) return '';
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, code) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      return String.fromCodePoint(parseInt(code.slice(2), 16));
    }
    if (code.startsWith('#')) {
      return String.fromCodePoint(parseInt(code.slice(1), 10));
    }
    return NAMED_ENTITIES[code] ?? match;
  });
}

export function encodeXmlEntities(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function parseAttributes(attrText) {
  const attrs = {};
  const re = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

export function parseStyle(styleStr) {
  const map = {};
  if (!styleStr) return map;
  for (const part of styleStr.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) {
      map[trimmed] = true;
    } else {
      map[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  }
  return map;
}

export function parseSvgDimensions(svgText) {
  const svgTagMatch = svgText.match(/<svg\b([^>]*)>/i);
  if (!svgTagMatch) return null;
  const attrs = parseAttributes(svgTagMatch[1]);
  if (attrs.viewBox) {
    const parts = attrs.viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
      return {
        x: parts[0],
        y: parts[1],
        width: Math.round(parts[2]),
        height: Math.round(parts[3]),
        viewBox: attrs.viewBox.trim(),
      };
    }
  }
  const w = parseFloat(attrs.width);
  const h = parseFloat(attrs.height);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    return { x: 0, y: 0, width: Math.round(w), height: Math.round(h), viewBox: `0 0 ${w} ${h}` };
  }
  return null;
}

function inflateDiagramPayload(payload) {
  const cleaned = payload.trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('<mxGraphModel') || cleaned.includes('<mxGraphModel')) {
    return cleaned;
  }
  const buf = Buffer.from(cleaned, 'base64');
  const inflated = zlib.inflateRawSync(buf).toString('utf8');
  return decodeURIComponent(inflated);
}

/**
 * Extracts <mxfile> and <mxGraphModel> XML from a .drawio or .drawio.svg file (or raw text).
 */
export function extractMxfile(rawOrPath, { isFilePath = false } = {}) {
  const raw = isFilePath ? fs.readFileSync(rawOrPath, 'utf8') : String(rawOrPath);
  const trimmed = raw.trimStart();
  const isSvg = /<svg\b/i.test(trimmed.slice(0, 1024));

  let mxfileXml = null;
  let svgDims = null;

  if (isSvg) {
    svgDims = parseSvgDimensions(raw);
    const svgTagMatch = raw.match(/<svg\b([^>]*)>/i);
    if (svgTagMatch) {
      const attrs = parseAttributes(svgTagMatch[1]);
      if (attrs.content && attrs.content.includes('<mxfile')) {
        mxfileXml = attrs.content;
      }
    }
  } else if (raw.includes('<mxfile')) {
    const start = raw.indexOf('<mxfile');
    const end = raw.lastIndexOf('</mxfile>');
    mxfileXml = end !== -1 ? raw.slice(start, end + '</mxfile>'.length) : raw.slice(start);
  } else if (raw.includes('<mxGraphModel')) {
    const start = raw.indexOf('<mxGraphModel');
    const end = raw.lastIndexOf('</mxGraphModel>');
    const model = end !== -1 ? raw.slice(start, end + '</mxGraphModel>'.length) : raw.slice(start);
    mxfileXml = `<mxfile><diagram id="page-1" name="Page-1">${model}</diagram></mxfile>`;
  }

  let graphModelXml = null;
  if (mxfileXml) {
    const diagMatch = mxfileXml.match(/<diagram\b[^>]*>([\s\S]*?)<\/diagram>/i);
    if (diagMatch) {
      const inner = diagMatch[1].trim();
      if (inner.includes('<mxGraphModel')) {
        const mStart = inner.indexOf('<mxGraphModel');
        const mEnd = inner.lastIndexOf('</mxGraphModel>');
        graphModelXml = mEnd !== -1 ? inner.slice(mStart, mEnd + '</mxGraphModel>'.length) : inner.slice(mStart);
      } else {
        graphModelXml = inflateDiagramPayload(inner);
      }
    } else if (mxfileXml.includes('<mxGraphModel')) {
      const mStart = mxfileXml.indexOf('<mxGraphModel');
      const mEnd = mxfileXml.lastIndexOf('</mxGraphModel>');
      graphModelXml = mEnd !== -1 ? mxfileXml.slice(mStart, mEnd + '</mxGraphModel>'.length) : mxfileXml.slice(mStart);
    }
  }

  return { isSvg, svgDims, mxfileXml, graphModelXml };
}

function parseGeometry(cellBody) {
  if (!cellBody) return null;
  const geoMatch = cellBody.match(/<mxGeometry\b([^>]*?)(?:\/>|>([\s\S]*?)<\/mxGeometry>)/);
  if (!geoMatch) return null;
  const attrs = parseAttributes(geoMatch[1]);
  const inner = geoMatch[2] || '';

  const points = [];
  const arrayMatch = inner.match(/<Array\b[^>]*as="points"[^>]*>([\s\S]*?)<\/Array>/);
  if (arrayMatch) {
    const ptRe = /<mxPoint\b([^>]*)\/?>/g;
    let pm;
    while ((pm = ptRe.exec(arrayMatch[1])) !== null) {
      const pa = parseAttributes(pm[1]);
      if (pa.x !== undefined && pa.y !== undefined) {
        points.push({ x: Number(pa.x), y: Number(pa.y) });
      }
    }
  }

  let sourcePoint = null;
  let targetPoint = null;
  const namedPtRe = /<mxPoint\b([^>]*)\/?>/g;
  let npm;
  while ((npm = namedPtRe.exec(inner)) !== null) {
    const pa = parseAttributes(npm[1]);
    if (pa.as === 'sourcePoint' && pa.x !== undefined && pa.y !== undefined) {
      sourcePoint = { x: Number(pa.x), y: Number(pa.y) };
    } else if (pa.as === 'targetPoint' && pa.x !== undefined && pa.y !== undefined) {
      targetPoint = { x: Number(pa.x), y: Number(pa.y) };
    }
  }

  return {
    x: attrs.x !== undefined ? Number(attrs.x) : 0,
    y: attrs.y !== undefined ? Number(attrs.y) : 0,
    width: attrs.width !== undefined ? Number(attrs.width) : 0,
    height: attrs.height !== undefined ? Number(attrs.height) : 0,
    relative: attrs.relative === '1',
    points,
    sourcePoint,
    targetPoint,
  };
}

/**
 * Parses <mxGraphModel> into resolved vertices (with absolute coordinates) and edges.
 */
export function parseGraph(graphModelXml) {
  if (!graphModelXml) {
    return { cells: new Map(), vertices: [], edges: [] };
  }

  const cells = new Map();

  // First extract <object ...><mxCell ...>...</mxCell></object> wrappers and normalize them
  const normalizedXml = graphModelXml.replace(
    /<(?:object|UserObject)\b([^>]*)>([\s\S]*?)<\/(?:object|UserObject)>/g,
    (_, objAttrStr, inner) => {
      const objAttrs = parseAttributes(objAttrStr);
      return inner.replace(/<mxCell\b([^>]*?)(\/?>)/, (__, cellAttrStr, close) => {
        let injected = '';
        if (objAttrs.id && !/\bid=/.test(cellAttrStr)) {
          injected += ` id="${encodeXmlEntities(objAttrs.id)}"`;
        }
        if (objAttrs.label !== undefined && !/\bvalue=/.test(cellAttrStr)) {
          injected += ` value="${encodeXmlEntities(objAttrs.label)}"`;
        }
        return `<mxCell${cellAttrStr}${injected}${close}`;
      });
    },
  );

  const cellRe = /<mxCell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/mxCell>)/g;
  let m;
  let autoId = 0;
  while ((m = cellRe.exec(normalizedXml)) !== null) {
    const attrs = parseAttributes(m[1]);
    const body = m[2] || '';
    const id = attrs.id ?? `__auto_${autoId++}`;
    const style = parseStyle(attrs.style || '');
    const geometry = parseGeometry(body);

    cells.set(id, {
      id,
      value: attrs.value ?? '',
      parent: attrs.parent ?? null,
      vertex: attrs.vertex === '1',
      edge: attrs.edge === '1',
      source: attrs.source ?? null,
      target: attrs.target ?? null,
      rawStyle: attrs.style ?? '',
      style,
      geometry,
      children: [],
    });
  }

  for (const cell of cells.values()) {
    if (cell.parent && cells.has(cell.parent)) {
      cells.get(cell.parent).children.push(cell.id);
    }
  }

  const vertices = [];
  const edges = [];

  function resolveAbsPos(cell) {
    if (!cell.geometry || cell.geometry.relative) return null;
    let x = cell.geometry.x;
    let y = cell.geometry.y;
    let currParent = cell.parent ? cells.get(cell.parent) : null;
    const seen = new Set([cell.id]);
    while (currParent && !seen.has(currParent.id)) {
      seen.add(currParent.id);
      if (currParent.geometry && !currParent.geometry.relative) {
        x += currParent.geometry.x;
        y += currParent.geometry.y;
      }
      currParent = currParent.parent ? cells.get(currParent.parent) : null;
    }
    return {
      x,
      y,
      width: cell.geometry.width,
      height: cell.geometry.height,
    };
  }

  for (const cell of cells.values()) {
    if (cell.vertex) {
      const parentCell = cell.parent ? cells.get(cell.parent) : null;
      const isEdgeLabel =
        Boolean(cell.style.edgeLabel) ||
        Boolean(parentCell && parentCell.edge) ||
        Boolean(cell.geometry && cell.geometry.relative);

      const hasVertexChildren = cell.children.some((cid) => {
        const c = cells.get(cid);
        return c?.vertex && !(c.style.shape === 'image' && c.style.connectable === '0');
      });
      const isContainer =
        hasVertexChildren ||
        cell.style.container === '1' ||
        Boolean(cell.style.group) ||
        Boolean(cell.style.swimlane);

      const box = resolveAbsPos(cell);
      vertices.push({
        ...cell,
        isEdgeLabel,
        isContainer,
        box,
      });
    } else if (cell.edge) {
      edges.push(cell);
    }
  }

  return { cells, vertices, edges };
}

export function isAncestor(cells, maybeAncestorId, nodeId) {
  let curr = cells.get(nodeId);
  const seen = new Set();
  while (curr && curr.parent && !seen.has(curr.id)) {
    seen.add(curr.id);
    if (curr.parent === maybeAncestorId) return true;
    curr = cells.get(curr.parent);
  }
  return false;
}
