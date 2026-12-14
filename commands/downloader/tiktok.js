const { downloadVideo, isPlatformUrl, resolveTikTokShortUrl } = require('../../lib/ytDlp');

module.exports = {
  name: 'tiktok', aliases: ['tt', 'tik'], category: 'downloader',
  desc: 'Download a public TikTok video with yt-dlp', usage: '.tiktok [URL]',
  public: true,
  async execute({ sock, msg, from, args }) {
    const url = args[0];
    if (!isPlatformUrl(url, ['tiktok.com'])) {
      return sock.sendMessage(from, { text: '🎵 Provide a public HTTPS TikTok URL.' }, { quoted: msg });
    }
    await sock.sendMessage(from, { text: '⬇️ Downloading TikTok video...' }, { quoted: msg });
    try {
      const { buffer, mimetype } = await downloadVideo(await resolveTikTokShortUrl(url));
      return sock.sendMessage(from, {
        video: buffer,
        mimetype,
        caption: '🎵 Downloaded with the help of the KING NEMBOT 💻🖥️📲',
      }, { quoted: msg });
    } catch (err) {
      return sock.sendMessage(from, { text: `❌ TikTok download failed: ${err.message}` }, { quoted: msg });
    }
  },
};
