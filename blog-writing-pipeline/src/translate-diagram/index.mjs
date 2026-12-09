#!/usr/bin/env node
/**
 * Translates a Draw.io diagram (.drawio.svg or .drawio) between Korean (ko) and English (en)
 * using ONLY the Gemini API Free Tier (gemini-4-hydrogen, thinkingLevel: HIGH),
 * then re-exports the translated diagram with the official Draw.io CLI and validates it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGeminiApiKey } from '../config/index.mjs';
import { decodeXmlEntities, encodeXmlEntities, extractMxfile, parseAttributes } from '../diagram-tool/mxfile.mjs';
import { renderDrawio } from '../diagram-tool/render.mjs';
import { validateDiagram } from '../diagram-tool/validate.mjs';

const GEMINI_MODEL = 'gemini-4-hydrogen';

export function counterpartDiagramUrl(url, sourceLang, targetLang) {
  const langSuffixRe = new RegExp(`\\.${sourceLang}\\.drawio\\.svg$`, 'i');
  if (langSuffixRe.test(url)) {
    return url.replace(langSuffixRe, `.${targetLang}.drawio.svg`);
  }
  const otherSuffixRe = new RegExp(`\\.${targetLang}\\.drawio\\.svg$`, 'i');
  if (otherSuffixRe.test(url)) {
    return url;
  }
  return url.replace(/\.drawio\.svg$/i, `.${targetLang}.drawio.svg`);
}

function isTranslatableLabel(text) {
  const plain = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!plain) return false;
  // Skip purely numeric/symbolic tokens or bare URLs
  if (/^[\d\s.,:%+-/→←↔↺↻×()[\]{}]+$/.test(plain)) return false;
  if (/^https?:\/\/\S+$/i.test(plain)) return false;
  return true;
}

function collectLabels(graphModelXml) {
  const labels = [];
  const seen = new Set();

  // <object id="..." label="..."> / <UserObject ...>
  const objRe = /<(?:object|UserObject)\b([^>]*)>/g;
  let om;
  while ((om = objRe.exec(graphModelXml)) !== null) {
    const attrs = parseAttributes(om[1]);
    if (attrs.id && attrs.label !== undefined && isTranslatableLabel(attrs.label) && !seen.has(`obj:${attrs.id}`)) {
      seen.add(`obj:${attrs.id}`);
      labels.push({ key: `obj:${attrs.id}`, text: attrs.label });
    }
  }

  // <mxCell id="..." value="...">
  const cellRe = /<mxCell\b([^>]*?)\/?>/g;
  let cm;
  while ((cm = cellRe.exec(graphModelXml)) !== null) {
    const attrs = parseAttributes(cm[1]);
    if (attrs.id && attrs.value !== undefined && isTranslatableLabel(attrs.value) && !seen.has(`cell:${attrs.id}`)) {
      seen.add(`cell:${attrs.id}`);
      labels.push({ key: `cell:${attrs.id}`, text: attrs.value });
    }
  }

  return labels;
}

function applyTranslatedLabels(graphModelXml, translations) {
  let updated = graphModelXml;

  updated = updated.replace(/<((?:object|UserObject)\b)([^>]*?)>/g, (full, tag, attrStr) => {
    const attrs = parseAttributes(attrStr);
    const key = attrs.id ? `obj:${attrs.id}` : null;
    if (!key || !(key in translations)) return full;
    const nextVal = encodeXmlEntities(translations[key]);
    const nextAttrs = attrStr.replace(/\blabel=(?:"[^"]*"|'[^']*')/, `label="${nextVal}"`);
    return `<${tag}${nextAttrs}>`;
  });

  updated = updated.replace(/<mxCell\b([^>]*?)(\/?>)/g, (full, attrStr, close) => {
    const attrs = parseAttributes(attrStr);
    const key = attrs.id ? `cell:${attrs.id}` : null;
    if (!key || !(key in translations)) return full;
    const nextVal = encodeXmlEntities(translations[key]);
    const nextAttrs = attrStr.replace(/\bvalue=(?:"[^"]*"|'[^']*')/, `value="${nextVal}"`);
    return `<mxCell${nextAttrs}${close}`;
  });

  return updated;
}

async function translateLabelMap(labels, sourceLang, targetLang) {
  if (labels.length === 0) return {};

  const apiKey = loadGeminiApiKey();
  const targetStyle =
    targetLang === 'en'
      ? 'crisp, concise technical English suitable for architecture and workflow diagram labels'
      : 'natural, concise Korean suitable for technical diagram labels (short noun phrases, zero stiff translationese)';

  const systemPrompt = [
    `You translate Draw.io diagram labels from ${sourceLang.toUpperCase()} to ${targetStyle}.`,
    'Rules:',
    '- Return strictly a JSON object mapping each exact input key to its translated string.',
    '- Keep every HTML tag (<br>, <b>, <span>, <div>, inline styles) intact if present in the input string.',
    '- Keep translations concise so they fit cleanly inside the existing diagram node boxes without overflowing.',
    '- Preserve brand names, technical acronyms, library names, and CLI flags verbatim (e.g. AWS, VPC, Astro, Lucide, Draw.io, Vercel).',
    '- Do not omit or rename any key.',
  ].join('\n');

  const inputMap = Object.fromEntries(labels.map((l) => [l.key, l.text]));
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const reqBody = JSON.stringify({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(inputMap, null, 2) }] }],
    generationConfig: {
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: 'HIGH',
      },
    },
  });

  let response;
  for (let attempt = 1; attempt <= 3; attempt++) {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: reqBody,
    });
    if (response.ok || (response.status !== 429 && response.status !== 503) || attempt === 3) {
      break;
    }
    await new Promise((r) => setTimeout(r, attempt * 2000));
  }

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API diagram translation error (${response.status}): ${errText.slice(0, 400)}`);
  }

  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const textPart = parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');

  if (!textPart) {
    throw new Error('Gemini API returned an empty diagram translation payload.');
  }

  let parsed;
  try {
    parsed = JSON.parse(textPart);
  } catch {
    const cleaned = textPart.replace(/^```json\s*/i, '').replace(/\s*```$/, '').trim();
    parsed = JSON.parse(cleaned);
  }

  const result = {};
  for (const { key, text } of labels) {
    result[key] = typeof parsed[key] === 'string' && parsed[key].trim() ? decodeXmlEntities(parsed[key]) : text;
  }
  return result;
}

export async function translateDiagram({ sourcePath, targetPath, sourceLang, targetLang }) {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source diagram not found: ${sourcePath}`);
  }

  const extracted = extractMxfile(sourcePath, { isFilePath: true });
  if (!extracted.graphModelXml) {
    throw new Error(`Could not extract <mxGraphModel> from ${sourcePath}`);
  }

  const labels = collectLabels(extracted.graphModelXml);
  const translations = await translateLabelMap(labels, sourceLang, targetLang);
  const translatedGraphModel = applyTranslatedLabels(extracted.graphModelXml, translations);

  const translatedMxfile = `<mxfile host="Electron" modified="${new Date().toISOString()}" agent="blog-diagram-tool" version="32.8.0"><diagram id="page-1" name="Page-1">${translatedGraphModel}</diagram></mxfile>`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'translate-diagram-'));
  const tmpDrawio = path.join(tmpDir, 'translated.drawio');
  fs.writeFileSync(tmpDrawio, translatedMxfile, 'utf8');

  try {
    const rendered = renderDrawio(tmpDrawio, targetPath);
    const validation = validateDiagram(targetPath);
    return {
      sourcePath,
      targetPath,
      labelsTranslated: labels.length,
      dims: rendered.dims,
      validation,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  const args = process.argv.slice(2);
  const getFlag = (name) => {
    const idx = args.indexOf(name);
    return idx >= 0 ? args[idx + 1] : null;
  };
  const inPath = getFlag('--in');
  const outPath = getFlag('--out');
  const from = getFlag('--from') || 'ko';
  const to = getFlag('--to') || (from === 'ko' ? 'en' : 'ko');

  if (!inPath || !outPath) {
    console.error('Usage: node src/translate-diagram/index.mjs --in <src.drawio.svg> --out <dst.drawio.svg> --from ko --to en');
    process.exit(1);
  }

  translateDiagram({
    sourcePath: path.resolve(inPath),
    targetPath: path.resolve(outPath),
    sourceLang: from,
    targetLang: to,
  })
    .then((res) => {
      console.log(
        `Translated diagram (${from} -> ${to}): ${res.targetPath} (${res.labelsTranslated} labels, ${res.dims?.width ?? '?'}x${res.dims?.height ?? '?'}, valid=${res.validation.ok})`,
      );
      for (const w of res.validation.warnings) console.warn(`  WARN: ${w}`);
      for (const e of res.validation.errors) console.error(`  ERROR: ${e}`);
      if (!res.validation.ok) process.exit(1);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
