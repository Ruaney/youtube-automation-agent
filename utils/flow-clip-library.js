'use strict';
// Local clip library for clips made by hand (e.g. in Google Flow) and dropped
// into a folder. Clips are matched to scenes by the words in their file names:
//   data/flow-clips/dark-server-room-blinking-lights.mp4
// Least-used clips win ties, so the library rotates across videos.
const fs = require('fs').promises;
const path = require('path');

const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'shot', 'clip', 'video', 'image', 'flow', 'veo', 'a', 'an', 'of', 'in', 'on', 'at', 'to']);

function words(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w));
}

class FlowClipLibrary {
  constructor(dir = process.env.FLOW_CLIPS_DIR || path.join(process.cwd(), 'data', 'flow-clips')) {
    this.dir = path.resolve(dir);
    this.usagePath = path.join(this.dir, '.usage.json');
  }

  async list() {
    let names = [];
    try { names = await fs.readdir(this.dir); } catch (_e) { return []; }
    const clips = [];
    for (const name of names) {
      const ext = path.extname(name).toLowerCase();
      const type = VIDEO_EXT.has(ext) ? 'video' : IMAGE_EXT.has(ext) ? 'image' : null;
      if (!type || name.startsWith('.')) continue;
      const full = path.join(this.dir, name);
      // Only plain files inside the folder (no symlinks pointing elsewhere).
      const st = await fs.lstat(full).catch(() => null);
      if (!st || !st.isFile()) continue;
      clips.push({ name, path: full, type, tags: new Set(words(path.basename(name, ext))) });
    }
    return clips;
  }

  async usage() {
    try { return JSON.parse(await fs.readFile(this.usagePath, 'utf8')); } catch (_e) { return {}; }
  }

  // prompts: one text per scene. Returns [{ sceneIndex, prompt, clip }] for scenes that matched.
  async match(prompts = [], { maxClips = 6, minScore = 1 } = {}) {
    const clips = await this.list();
    if (!clips.length) return [];
    const used = await this.usage();
    const taken = new Set();
    const picks = [];
    prompts.forEach((prompt, sceneIndex) => {
      if (picks.length >= maxClips) return;
      const want = new Set(words(prompt));
      let best = null;
      for (const clip of clips) {
        if (taken.has(clip.name)) continue;
        let score = 0;
        for (const tag of clip.tags) if (want.has(tag)) score++;
        if (score < minScore) continue;
        const rank = score * 100 - (used[clip.name] || 0) + (clip.type === 'video' ? 1 : 0);
        if (!best || rank > best.rank) best = { clip, rank };
      }
      if (best) {
        taken.add(best.clip.name);
        picks.push({ sceneIndex, prompt, clip: best.clip });
      }
    });
    return picks;
  }

  async markUsed(picks = []) {
    if (!picks.length) return;
    const used = await this.usage();
    for (const p of picks) used[p.clip.name] = (used[p.clip.name] || 0) + 1;
    await fs.writeFile(this.usagePath, JSON.stringify(used, null, 2)).catch(() => {});
  }

  // Writes the scenes that found no clip, so the next Flow session knows what to make.
  async writeWishlist(title, prompts = [], picks = []) {
    const matched = new Set(picks.map(p => p.sceneIndex));
    const missing = prompts.map((p, i) => ({ p, i })).filter(x => !matched.has(x.i));
    if (!missing.length) return;
    await fs.mkdir(this.dir, { recursive: true }).catch(() => {});
    const lines = [`\n## ${new Date().toISOString().slice(0, 10)} — ${title || 'untitled'}`]
      .concat(missing.map(x => `- scene ${x.i + 1}: ${String(x.p).replace(/\s+/g, ' ').slice(0, 300)}`));
    await fs.appendFile(path.join(this.dir, 'WISHLIST.md'), lines.join('\n') + '\n').catch(() => {});
  }
}

module.exports = { FlowClipLibrary, words };
