#!/usr/bin/env node
/**
 * Translates a blog post between Korean (ko) and English (en) using ONLY the
 * Gemini API Free Tier (gemini-4-hydrogen, thinkingLevel: HIGH).
 */
import fs from 'node:fs';
import path from 'node:path';
import { knownSeriesName, readPostPair, SITE_DIR, writePost } from '../post-io/index.mjs';
import { counterpartDiagramUrl, translateDiagram } from '../translate-diagram/index.mjs';

const DEFAULT_KEY_PATH = '/Users/taegyu/Workspace/gemini_api_key(free_tier).txt';
export const GEMINI_MODEL = 'gemini-4-hydrogen';
const DIAGRAM_REF_RE = /\/images\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.drawio\.svg/gi;

export function loadGeminiApiKey() {
  const fromEnv = process.env.GEMINI_API_KEY?.trim();
  if (fromEnv) return fromEnv;

  const keyPath = process.env.GEMINI_API_KEY_FILE?.trim() || DEFAULT_KEY_PATH;
  if (!fs.existsSync(keyPath)) {
    throw new Error(`Gemini API key file not found at ${keyPath}`);
  }
  const key = fs.readFileSync(keyPath, 'utf8').trim();
  if (!key) {
    throw new Error(`Gemini API key file is empty: ${keyPath}`);
  }
  return key;
}

export async function translatePostData({ sourceLang, targetLang, frontmatter, body }) {
  const apiKey = loadGeminiApiKey();
  const targetName = targetLang === 'en' ? 'natural, concise technical English' : 'natural, concise Korean (~합니다 tone, zero stiff translationese)';

  const systemPrompt = [
    `You are a senior software engineer translating a personal technical blog post from ${sourceLang.toUpperCase()} to ${targetName}.`,
    'Rules:',
    '- Preserve all Markdown structure, headings, lists, tables, code fences, KaTeX math, links, and image paths verbatim (including /images/.../*.drawio.svg paths).',
    '- Translate Markdown image alt/caption text naturally into the target language, while keeping file paths unchanged.',
    '- Write like a real developer sharing firsthand experience — crisp, natural, readable, zero AI-slop clichés.',
    '- Avoid LLM punctuation crutches like overusing em-dashes (—); prefer crisp standalone sentences, commas, or parentheses.',
    '- Return strictly a JSON object with keys: "title", "summary", "series" (empty string if input series is empty), and "body".',
  ].join('\n');

  const userPayload = JSON.stringify({
    title: frontmatter.title,
    summary: frontmatter.summary,
    series: frontmatter.series || '',
    body,
  });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPayload }] }],
      generationConfig: {
        maxOutputTokens: 16384,
        responseMimeType: 'application/json',
        thinkingConfig: {
          thinkingLevel: 'HIGH',
        },
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API error (${response.status}): ${errText.slice(0, 400)}`);
  }

  const data = await response.json();
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const textPart = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');

  if (!textPart) {
    throw new Error('Gemini API returned an empty translation payload.');
  }

  let parsed;
  try {
    parsed = JSON.parse(textPart);
  } catch {
    const cleaned = textPart.replace(/^```json\s*/i, '').replace(/\s*```$/, '').trim();
    parsed = JSON.parse(cleaned);
  }

  return {
    frontmatter: {
      ...frontmatter,
      title: parsed.title || frontmatter.title,
      summary: parsed.summary || frontmatter.summary,
      series: frontmatter.series ? parsed.series || frontmatter.series : '',
    },
    body: typeof parsed.body === 'string' ? parsed.body : body,
  };
}

export async function syncPostLanguage(slug, sourceLang) {
  const targetLang = sourceLang === 'ko' ? 'en' : 'ko';
  const pair = readPostPair(slug);
  const source = pair[sourceLang];
  if (!source) {
    throw new Error(`Source post ${sourceLang}/${slug}.mdx does not exist.`);
  }

  const translated = await translatePostData({
    sourceLang,
    targetLang,
    frontmatter: source.frontmatter,
    body: source.body,
  });

  // A series that already exists keeps its established name in the other language,
  // so one series never splits into two on the site.
  const known = knownSeriesName(source.frontmatter.series, sourceLang, targetLang, slug);
  if (known) translated.frontmatter.series = known;

  // Translate any referenced Draw.io diagrams (.drawio.svg) and rewrite links to target language files.
  const diagramRefs = [...new Set(source.body.match(DIAGRAM_REF_RE) ?? [])];
  const translatedDiagrams = [];
  for (const srcUrl of diagramRefs) {
    const srcAbs = path.join(SITE_DIR, 'public', srcUrl.slice(1));
    if (!fs.existsSync(srcAbs)) continue;
    const dstUrl = counterpartDiagramUrl(srcUrl, sourceLang, targetLang);
    if (dstUrl !== srcUrl) {
      const dstAbs = path.join(SITE_DIR, 'public', dstUrl.slice(1));
      const res = await translateDiagram({
        sourcePath: srcAbs,
        targetPath: dstAbs,
        sourceLang,
        targetLang,
      });
      translated.body = translated.body.replaceAll(srcUrl, dstUrl);
      translatedDiagrams.push({ srcUrl, dstUrl, warnings: res.validation.warnings });
    }
  }

  const { filePath: writtenPath } = writePost(targetLang, slug, translated.frontmatter, translated.body);
  return { targetLang, writtenPath, translatedDiagrams, ...translated };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const slugIdx = args.indexOf('--slug');
  const fromIdx = args.indexOf('--from');
  const slug = slugIdx >= 0 ? args[slugIdx + 1] : null;
  const from = fromIdx >= 0 ? args[fromIdx + 1] : 'ko';

  if (!slug || (from !== 'ko' && from !== 'en')) {
    console.error('Usage: npm run translate -- --slug <slug> --from <ko|en>');
    process.exit(1);
  }

  syncPostLanguage(slug, from)
    .then((res) => console.log(`Synced ${from} -> ${res.targetLang}: ${res.writtenPath}`))
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
