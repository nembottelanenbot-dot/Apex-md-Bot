const { downloadVideo, isPlatformUrl } = require('../../lib/ytDlp');

module.exports = {
  name: 'twitter', aliases: ['tw', 'xvideo'], category: 'downloader',
  desc: 'Download a public Twitter/X video with yt-dlp', usage: '.twitter [URL]',
  public: true,
  async execute({ sock, msg, from, args }) {
    const url = args[0];
    if (!isPlatformUrl(url, ['twitter.com', 'x.com'])) {
      return sock.sendMessage(from, { text: '🐦 Provide a public HTTPS Twitter/X video URL.' }, { quoted: msg });
    }
    await sock.sendMessage(from, { text: '⬇️ Downloading Twitter/X video...' }, { quoted: msg });
    try {
      const { buffer, mimetype } = await downloadVideo(url);
      return sock.sendMessage(from, {
        video: buffer,
        mimetype,
        caption: '🐦 Downloaded via yt-dlp',
      }, { quoted: msg });
    } catch (err) {
      return sock.sendMessage(from, { text: `❌ Twitter/X download failed: ${err.message}` }, { quoted: msg });
    }
  },
};
