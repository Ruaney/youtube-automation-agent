// Text generation through a logged-in coding CLI (Claude Code, OpenAI Codex or Antigravity)
// instead of an API key. Uses the CLI's own subscription login.
//
// Security notes:
// - The prompt goes over stdin; nothing user-controlled is put on the command
//   line, and no shell is involved (spawn with an argv array).
// - The CLI runs in a fresh empty temp directory with tools off / read-only
//   sandbox, so a prompt-injected script can't read or change project files.
// - Output and run time are capped.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

const CLI_PRESETS = {
  claude: {
    name: 'Claude Code CLI (subscription)',
    bin: () => process.env.CLAUDE_CLI_BIN || 'claude',
    defaultModel: () => process.env.CLAUDE_CLI_MODEL || '',
    // -p: print mode, prompt read from stdin. No tools: the model only writes text.
    args: (model) => [
      '-p',
      '--output-format', 'text',
      '--max-turns', '1',
      '--disallowedTools', 'Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch,Task,Read,Glob,Grep',
      ...(model ? ['--model', model] : []),
    ],
  },
  codex: {
    name: 'OpenAI Codex CLI (subscription)',
    bin: () => process.env.CODEX_CLI_BIN || 'codex',
    defaultModel: () => process.env.CODEX_CLI_MODEL || '',
    // exec: non-interactive; '-' reads the prompt from stdin; read-only sandbox, no approvals.
    args: (model, outFile) => [
      'exec',
      '--skip-git-repo-check',
      '--sandbox', 'read-only',
      '--color', 'never',
      '--output-last-message', outFile,
      ...(model ? ['--model', model] : []),
      '-',
    ],
  },
  agy: {
    name: 'Antigravity CLI (Gemini)',
    bin: () => process.env.AGY_CLI_BIN || 'agy',
    defaultModel: () => process.env.AGY_CLI_MODEL || '',
    // agy print mode takes the prompt as a flag value (no plain-stdin mode), so it
    // goes in one argv entry with '=' (never parsed as other flags; no shell).
    // No --dangerously-skip-permissions: any tool call is soft-denied, and the
    // terminal sandbox is on.
    promptInArgs: true,
    args: (model, _outFile, prompt) => [
      `--prompt=${prompt}`,
      '--output-format', 'text',
      '--sandbox',
      '--print-timeout', `${Math.ceil(Number(process.env.AI_CLI_TIMEOUT_MS || 300000) / 1000)}s`,
      ...(model ? ['--model', model] : []),
    ],
  },
};

class CliTextProvider {
  constructor(kind, options = {}) {
    const preset = CLI_PRESETS[kind];
    if (!preset) throw new Error(`Unknown AI CLI: ${kind}`);
    this.kind = kind;
    this.preset = preset;
    this.name = preset.name;
    this.model = options.model || preset.defaultModel();
    this.timeoutMs = Number(process.env.AI_CLI_TIMEOUT_MS || options.timeoutMs || 300000);
  }

  async generate(prompt, options = {}) {
    const model = options.model && options.model !== 'cli-default' ? options.model : this.model;
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `ai-cli-${this.kind}-`));
    const outFile = path.join(workDir, 'last-message.txt');
    try {
      const text0 = String(prompt);
      const stdout = this.preset.promptInArgs
        ? await this._run(this.preset.args(model, outFile, text0), '', workDir)
        : await this._run(this.preset.args(model, outFile), text0, workDir);
      let text = stdout;
      if (this.kind === 'codex' && fs.existsSync(outFile)) text = fs.readFileSync(outFile, 'utf8');
      text = String(text || '').trim();
      if (!text) throw new Error(`${this.name} returned an empty response. Is the CLI logged in? (run: docker exec -it youtube-automation-agent ${this.preset.bin()} login)`);
      return text;
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }

  _run(args, input, cwd) {
    return new Promise((resolve, reject) => {
      const child = spawn(this.preset.bin(), args, {
        cwd,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, NO_COLOR: '1', CI: '1' },
      });
      let out = '';
      let err = '';
      let killed = false;
      const timer = setTimeout(() => { killed = true; child.kill('SIGKILL'); }, this.timeoutMs);
      child.stdout.on('data', (d) => {
        out += d;
        if (out.length > MAX_OUTPUT_BYTES) { killed = true; child.kill('SIGKILL'); }
      });
      child.stderr.on('data', (d) => { if (err.length < 20000) err += d; });
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(new Error(e.code === 'ENOENT'
          ? `${this.preset.bin()} not found. Install it in the container (see Dockerfile) or set ${this.kind.toUpperCase()}_CLI_BIN.`
          : e.message));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (killed) return reject(new Error(`${this.name} timed out or produced too much output`));
        if (code !== 0) {
          // Some CLIs (claude -p) print the real reason on stdout, not stderr.
          const detail = [err.trim(), out.trim()].filter(Boolean).join(' | ').replace(/\s+/g, ' ');
          return reject(new Error(`${this.name} exited with code ${code}: ${detail.slice(-500) || '(no output)'}`));
        }
        resolve(out);
      });
      child.stdin.end(input);
    });
  }
}

module.exports = { CliTextProvider, CLI_PRESETS };
