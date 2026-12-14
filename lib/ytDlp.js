const { spawn } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const config = require('../config');

const MIME_TYPES = {
  '.3gp': 'video/3gpp',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.mp4': 'video/mp4',
  '.ts': 'video/mp2t',
  '.webm': 'video/webm',
};

const TIKTOK_SHORT_HOSTS = new Set(['vm.tiktok.com', 'vt.tiktok.com']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isPlatformUrl(value, domains) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && !url.username
      && !url.password
      && domains.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

async function resolveTikTokShortUrl(value) {
  let currentUrl = new URL(value);
  if (!TIKTOK_SHORT_HOSTS.has(currentUrl.hostname)) return currentUrl.href;

  for (let redirects = 0; redirects < 10; redirects++) {
    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: { Range: 'bytes=0-0' },
      signal: AbortSignal.timeout(10000),
    });
    const location = response.headers.get('location');
    await response.body?.cancel();

    if (!REDIRECT_STATUSES.has(response.status)) {
      if (TIKTOK_SHORT_HOSTS.has(currentUrl.hostname)) {
        throw new Error('TikTok short link did not resolve to a video URL.');
      }
      return currentUrl.href;
    }
    if (!location) throw new Error('TikTok short link returned a redirect without a destination.');

    const nextUrl = new URL(location, currentUrl);
    if (!isPlatformUrl(nextUrl.href, ['tiktok.com'])) {
      throw new Error('TikTok short link redirected outside TikTok.');
    }
    currentUrl = nextUrl;
  }

  throw new Error('TikTok short link redirected too many times.');
}

async function runYtDlp(args) {
  if (!config.YTDLP_PATH && process.platform !== 'win32') {
    const { resolveBinary } = await import('@involvex/yt-dlp');
    const binary = resolveBinary();
    if (binary.source === 'bundled' && !binary.needsPython) {
      const stats = await fs.stat(binary.path);
      // npm packages may not preserve the executable bit on native yt-dlp binaries.
      if ((stats.mode & 0o111) === 0) {
        await fs.chmod(binary.path, (stats.mode & 0o777) | 0o111);
      }
    }
  }

  return new Promise((resolve, reject) => {
    const command = config.YTDLP_PATH || process.execPath;
    const commandArgs = config.YTDLP_PATH
      ? args
      : [
          path.resolve(__dirname, '..', 'node_modules', '@involvex', 'yt-dlp', 'bin', 'yt-dlp.js'),
          ...args,
        ];
    const child = spawn(command, commandArgs, {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-6000);
    });
    child.once('error', error => {
      if (error.code === 'ENOENT') {
        reject(new Error('yt-dlp was not found. Install it and set YTDLP_PATH to its executable.'));
        return;
      }
      reject(error);
    });
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      const details = stderr.trim()
        .split(/\r?\n/)
        .slice(-2)
        .join(' ')
        .replace(/https?:\/\/[^\s]+/gi, '[URL]')
        .slice(0, 500);
      reject(new Error(`yt-dlp failed${signal ? ` (${signal})` : ` (exit ${code})`}${details ? `: ${details}` : ''}`));
    });
  });
}

async function downloadVideo(url) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'apex-ytdlp-'));
  try {
    const outputTemplate = path.join(tempDir, 'video.%(ext)s');
    const args = [
      '--ignore-config',
      '--no-playlist',
      '--no-progress',
      '--format', 'best[ext=mp4]/best',
      '--max-filesize', `${config.MAX_DOWNLOAD_SIZE_MB}M`,
      '--output', outputTemplate,
    ];
    if (config.YTDLP_COOKIES) args.push('--cookies', config.YTDLP_COOKIES);
    args.push(url);
    await runYtDlp(args);

    const entries = await fs.readdir(tempDir, { withFileTypes: true });
    const output = entries.find(entry => entry.isFile() && entry.name.startsWith('video.'));
    if (!output) throw new Error('yt-dlp completed without producing a video file.');

    const outputPath = path.join(tempDir, output.name);
    const extension = path.extname(output.name).toLowerCase();
    const mimetype = MIME_TYPES[extension];
    if (!mimetype) throw new Error(`yt-dlp produced an unsupported video format (${extension || 'unknown'}).`);

    const stats = await fs.stat(outputPath);
    const maxBytes = config.MAX_DOWNLOAD_SIZE_MB * 1024 * 1024;
    if (stats.size > maxBytes) {
      throw new Error(`Video exceeds the ${config.MAX_DOWNLOAD_SIZE_MB} MB upload limit.`);
    }

    return { buffer: await fs.readFile(outputPath), mimetype };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

module.exports = { downloadVideo, isPlatformUrl, resolveTikTokShortUrl };
