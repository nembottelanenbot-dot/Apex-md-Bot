const ytSearch = require('yt-search');
const { downloadVideo, isPlatformUrl } = require('../../lib/ytDlp');

module.exports = {
  name: 'ytmp4', aliases: ['video', 'ytvideo'], category: 'downloader',
  desc: 'Download a public YouTube video with yt-dlp', usage: '.ytmp4 [URL or title]',
  public: true,
  async execute({ sock, msg, from, args }) {
    const query = args.join(' ');
    if (!query) return sock.sendMessage(from, { text: '🎬 .ytmp4 [YouTube URL or title]' }, { quoted: msg });

    await sock.sendMessage(from, { text: '🔍 Finding video...' }, { quoted: msg });
    try {
      let url = isPlatformUrl(query, ['youtube.com', 'youtu.be']) ? query : null;
      let title = '';
      if (!url) {
        const result = await ytSearch(query);
        url = result.videos[0]?.url;
        title = result.videos[0]?.title || '';
      }
      if (!url) return sock.sendMessage(from, { text: '❌ Video not found.' }, { quoted: msg });

      await sock.sendMessage(from, { text: `⬇️ Downloading${title ? `: *${title}*` : ''}...` }, { quoted: msg });
      const { buffer, mimetype } = await downloadVideo(url);

      return sock.sendMessage(from, {
        video: buffer,
        caption: `🎬 ${title || 'Downloaded via yt-dlp'}`,
        mimetype,
      }, { quoted: msg });
    } catch (err) {
      return sock.sendMessage(from, { text: `❌ Failed: ${err.message}` }, { quoted: msg });
    }
  },
};
