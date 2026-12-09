const { downloadVideo, isPlatformUrl } = require('../../lib/ytDlp');

module.exports = {
  name: 'fb', aliases: ['facebook', 'fbvideo'], category: 'downloader',
  desc: 'Download a public Facebook video with yt-dlp', usage: '.fb [URL]',
  public: true,
  async execute({ sock, msg, from, args }) {
    const url = args[0];
    if (!isPlatformUrl(url, ['facebook.com', 'fb.watch'])) {
      return sock.sendMessage(from, { text: '📘 Provide a public HTTPS Facebook video URL.' }, { quoted: msg });
    }
    await sock.sendMessage(from, { text: '⬇️ Downloading Facebook video...' }, { quoted: msg });
    try {
      const { buffer, mimetype } = await downloadVideo(url);
      return sock.sendMessage(from, {
        video: buffer,
        mimetype,
        caption: '📘 Downloaded via yt-dlp',
      }, { quoted: msg });
    } catch (err) {
      return sock.sendMessage(from, { text: `❌ Facebook download failed: ${err.message}` }, { quoted: msg });
    }
  },
};
