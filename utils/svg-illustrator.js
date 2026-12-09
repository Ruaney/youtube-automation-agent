'use strict';
// Free scene artwork when no image API is available: the text AI (Claude/Codex/
// Antigravity CLI chain) draws a 1920x1080 SVG illustration, which is sanitized
// and rasterized locally with sharp (librsvg: no scripts, no network fetches).
const fs = require('fs').promises;
const path = require('path');

const STYLE = process.env.SVG_ART_STYLE ||
  'dark investigative documentary look: near-black background (#0b0b10), deep shadows, red (#C42420) and amber (#E0A030) accent light, ' +
  'silhouettes and simple geometric props, soft radial-gradient glows and light beams, layered foreground/midground/background for depth, cinematic wide composition';

function sanitizeSvg(raw) {
  let svg = String(raw || '');
  const fence = svg.match(/```(?:svg|xml)?\s*([\s\S]*?)```/i);
  if (fence) svg = fence[1];
  const start = svg.search(/<svg[\s>]/i);
  const end = svg.toLowerCase().lastIndexOf('</svg>');
  if (start < 0 || end < 0) throw new Error('AI response did not contain an <svg> document');
  svg = svg.slice(start, end + 6);
  svg = svg
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script[^>]*\/>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/<image\b[^>]*>(?:[\s\S]*?<\/image>)?/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/url\(\s*(['"]?)(?!#)[^)]*\)/gi, 'none');
  if (!/xmlns=/.test(svg.slice(0, 300))) svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (svg.length > 400000) throw new Error('SVG too large');
  return svg;
}

class SvgIllustrator {
  constructor(aiTextService, logger = console) {
    this.ai = aiTextService;
    this.logger = logger;
  }

  isAvailable() {
    return String(process.env.SVG_ILLUSTRATIONS ?? 'true').toLowerCase() !== 'false' && Boolean(this.ai?.isAvailable?.());
  }

  async illustrate(scenePrompt, outPath) {
    const prompt = `You are the illustrator for a faceless investigative YouTube documentary channel.
Draw ONE scene as a complete SVG document, viewBox="0 0 1920 1080", width="1920" height="1080".
Scene: ${String(scenePrompt).replace(/\s+/g, ' ').slice(0, 800)}
Style: ${STYLE}.
Rules: no <script>, no external images or fonts, no real logos or brand marks, no recognizable real faces (use silhouettes).
Text: at most 2 short labels (3 words max each), only if they help the story; otherwise no text.
Make it rich: at least 25 shapes, gradients and a vignette. Output ONLY the SVG, starting with <svg and ending with </svg>.`;
    const response = await this.ai.generateText(prompt, { maxTokens: 12000, temperature: 0.8 });
    const svg = sanitizeSvg(response);
    const sharp = require('sharp');
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await sharp(Buffer.from(svg), { density: 72 }).resize(1920, 1080, { fit: 'cover' }).png().toFile(outPath);
    return outPath;
  }
}

module.exports = { SvgIllustrator, sanitizeSvg };
