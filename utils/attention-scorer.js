'use strict';
// Optional advisory attention check using the TRIBE v2 sidecar (tribe/).
// Enabled only when TRIBE_URL is set. Never blocks a production.
const axios = require('axios');

class AttentionScorer {
  constructor(options = {}) {
    this.url = (options.url || process.env.TRIBE_URL || '').replace(/\/+$/, '');
    this.timeoutMs = Number(options.timeoutMs || process.env.TRIBE_TIMEOUT_MS || 20 * 60 * 1000);
  }

  isEnabled() { return Boolean(this.url); }

  async scoreProduction(productionData) {
    if (!this.isEnabled()) return null;
    const video = productionData?.assets?.finalVideo;
    if (!video?.path || video.simulated) return { status: 'unavailable', error: 'no rendered video' };
    try {
      const { data } = await axios.post(`${this.url}/score`, { path: video.path }, { timeout: this.timeoutMs });
      return { status: 'scored', scoredAt: new Date().toISOString(), ...data };
    } catch (error) {
      const reason = error.response?.data?.error || error.message;
      return { status: 'unavailable', error: String(reason).slice(0, 300) };
    }
  }
}

module.exports = { AttentionScorer };
