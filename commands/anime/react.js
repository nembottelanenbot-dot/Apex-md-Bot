// ── Anime Reactions (26 types via GIPHY API) ──────────────────
const config = require('../../config');

const REACTIONS = {
  hug:      { text: 'hugs', emoji: '🤗', query: 'anime hug' },
  kiss:     { text: 'kisses', emoji: '😘', query: 'anime kiss' },
  slap:     { text: 'slaps', emoji: '👋', query: 'anime slap' },
  pat:      { text: 'pats', emoji: '😊', query: 'anime headpat' },
  bite:     { text: 'bites', emoji: '😈', query: 'anime bite' },
  cry:      { text: 'cries', emoji: '😢', query: 'anime cry' },
  bonk:     { text: 'bonks', emoji: '🔨', query: 'anime bonk' },
  wave:     { text: 'waves at', emoji: '👋', query: 'anime wave' },
  dance:    { text: 'dances with', emoji: '💃', query: 'anime dance' },
  poke:     { text: 'pokes', emoji: '👉', query: 'anime poke' },
  cuddle:   { text: 'cuddles', emoji: '🥰', query: 'anime cuddle' },
  blush:    { text: 'blushes at', emoji: '😳', query: 'anime blush' },
  wink:     { text: 'winks at', emoji: '😉', query: 'anime wink' },
  laugh:    { text: 'laughs at', emoji: '😂', query: 'anime laugh' },
  stare:    { text: 'stares at', emoji: '👀', query: 'anime stare' },
  punch:    { text: 'punches', emoji: '👊', query: 'anime punch' },
  lick:     { text: 'licks', emoji: '👅', query: 'anime lick' },
  nom:      { text: 'noms', emoji: '😋', query: 'anime nom' },
  yeet:     { text: 'yeets', emoji: '🚀', query: 'anime yeet' },
  nuzzle:   { text: 'nuzzles', emoji: '😌', query: 'anime nuzzle' },
  smug:     { text: 'smug face at', emoji: '😏', query: 'anime smug' },
  pout:     { text: 'pouts at', emoji: '😤', query: 'anime pout' },
  shrug:    { text: 'shrugs at', emoji: '🤷', query: 'anime shrug' },
  facepalm: { text: 'facepalms at', emoji: '🤦', query: 'anime facepalm' },
  highfive: { text: 'high-fives', emoji: '🙌', query: 'anime high five' },
  confused: { text: 'is confused by', emoji: '😵', query: 'anime confused' },
};

async function fetchGif(query) {
  if (!config.GIPHY_API_KEY) return null;
  const fetch = require('node-fetch');
  const url = new URL('https://api.giphy.com/v1/gifs/search');
  url.searchParams.set('api_key', config.GIPHY_API_KEY);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '20');
  url.searchParams.set('rating', 'pg-13');
  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`GIPHY API returned HTTP ${res.status}`);
  const data = await res.json();
  const results = data?.data;
  if (!results?.length) return null;
  const pick = results[Math.floor(Math.random() * results.length)];
  return pick?.images?.original?.url || pick?.images?.fixed_height?.url || null;
}

// Generate a module for each reaction type
const names = Object.keys(REACTIONS);

module.exports = names.map(name => {
  const r = REACTIONS[name];
  return {
    name,
    aliases: [],
    category: 'anime',
    desc: `Send an anime ${name} reaction GIF`,
    usage: `.${name} [@mention]`,
    public: true,
    async execute({ sock, msg, from, sender, mentions }) {
      const target = mentions?.[0]
        ? `@${mentions[0].split('@')[0]}`
        : '';
      const senderName = sender.split('@')[0];
      const caption = target
        ? `${r.emoji} *${senderName}* ${r.text} *${target}*`
        : `${r.emoji} *${senderName}* ${r.text}`;

      let gifUrl;
      try {
        gifUrl = await fetchGif(r.query);
      } catch {
        return sock.sendMessage(from, {
          text: `${caption}\n\n_(GIPHY lookup failed. Check GIPHY_API_KEY and the network connection.)_`,
          mentions: mentions || [],
        }, { quoted: msg });
      }

      if (gifUrl) {
        const fetch = require('node-fetch');
        const buf = await (await fetch(gifUrl)).buffer();
        await sock.sendMessage(from, {
          video:    buf,
          mimetype: 'image/gif',
          caption: `${caption}\n\nPowered by GIPHY`,
          gifPlayback: true,
          mentions: mentions || [],
        }, { quoted: msg });
      } else {
        const keyHint = config.GIPHY_API_KEY ? '' : '\n\n_(Set GIPHY_API_KEY in .env to enable GIFs.)_';
        await sock.sendMessage(from, {
          text: `${caption}${keyHint}`,
          mentions: mentions || [],
        }, { quoted: msg });
      }
    },
  };
});
