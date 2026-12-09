const fetch = require('node-fetch');
const cheerio = require('cheerio');
const { downloadVideo, isPlatformUrl } = require('../../lib/ytDlp');
module.exports = {
  name: 'threads', aliases: ['thread'], category: 'downloader',
  desc: 'Download video from Threads (Meta)', usage: '.threads [url]', public: true,
  async execute({ sock, msg, from, sender, args }) {
    const url = args[0];
    if (!isPlatformUrl(url, ['threads.net'])) return sock.sendMessage(from, { text: 'Usage: .threads [public HTTPS threads.net URL]' }, { quoted: msg });
    await sock.sendMessage(from, { text: '🧵 Fetching Threads media...' }, { quoted: msg });
    try {
      let videoError;
      try {
        const { buffer, mimetype } = await downloadVideo(url);
        return sock.sendMessage(from, { video: buffer, mimetype, caption: '🧵 Threads Video' }, { quoted: msg });
      } catch (err) {
        videoError = err;
      }

      const res  = await fetch(url, { headers: { 'User-Agent': 'facebookexternalhit/1.1' } });
      const html = await res.text();
      const $    = cheerio.load(html);
      const img  = $('meta[property="og:image"]').attr('content');
      if (img) {
        const buf = await (await fetch(img)).buffer();
        return sock.sendMessage(from, { image: buf, caption: '🧵 Threads Image' }, { quoted: msg });
      }
      throw videoError;
    } catch (err) {
      await sock.sendMessage(from, { text: `❌ Threads error: ${err.message}` }, { quoted: msg });
    }
  },
};
