const { downloadVideo, isPlatformUrl } = require('../../lib/ytDlp');

module.exports = {
  name: 'ig', aliases: ['instagram', 'insta', 'reels'], category: 'downloader',
  desc: 'Download a public Instagram video or reel with yt-dlp', usage: '.ig [URL]',
  public: true,
  async execute({ sock, msg, from, args }) {
    const url = args[0];
    if (!isPlatformUrl(url, ['instagram.com'])) {
      return sock.sendMessage(from, { text: '📸 Provide a public HTTPS Instagram URL.' }, { quoted: msg });
    }
    await sock.sendMessage(from, { text: '⬇️ Downloading Instagram video...' }, { quoted: msg });
    try {
      const { buffer, mimetype } = await downloadVideo(url);
      return sock.sendMessage(from, {
        video: buffer,
        mimetype,
        caption: '📸 Downloaded via yt-dlp',
      }, { quoted: msg });
    } catch (err) {
      return sock.sendMessage(from, { text: `❌ Instagram download failed: ${err.message}` }, { quoted: msg });
    }
  },
};
