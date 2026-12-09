// ── Sticker Creator ────────────────────────────────────────────
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('ffmpeg-static');

ffmpeg.setFfmpegPath(ffmpegPath);

function unwrapMessage(message) {
  if (!message) return null;
  return message.ephemeralMessage?.message
    || message.viewOnceMessageV2?.message
    || message.viewOnceMessage?.message
    || message.documentWithCaptionMessage?.message
    || message;
}

function findMediaMessage(rawMsg) {
  const direct = unwrapMessage(rawMsg);
  const quoted = unwrapMessage(
    rawMsg?.extendedTextMessage?.contextInfo?.quotedMessage
  );
  return {
    image: unwrapMessage(direct?.imageMessage) || unwrapMessage(quoted?.imageMessage),
    video: unwrapMessage(direct?.videoMessage) || unwrapMessage(quoted?.videoMessage),
  };
}

async function downloadMedia(sock, target, type) {
  const stream = await sock.downloadContentFromMessage(target, type);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function convertVideoToSticker(buffer) {
  const id = `${process.pid}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const input = path.join(os.tmpdir(), `apex_sticker_${id}.mp4`);
  const output = path.join(os.tmpdir(), `apex_sticker_${id}.webp`);

  fs.writeFileSync(input, buffer);
  try {
    await new Promise((resolve, reject) => {
      ffmpeg(input)
        .setDuration(6)
        .outputOptions([
          '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=12',
          '-loop', '0',
          '-an',
        ])
        .toFormat('webp')
        .save(output)
        .on('end', resolve)
        .on('error', reject);
    });
    return fs.readFileSync(output);
  } finally {
    if (fs.existsSync(input)) fs.unlinkSync(input);
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
}

module.exports = {
  name:    'sticker',
  aliases: ['s', 'stiker'],
  category: 'media',
  desc:    'Convert an image or video to a WhatsApp sticker',
  usage:   'Reply to image/video with .sticker',
  public:  true,

  async execute({ sock, msg, from, rawMsg }) {
    const media = findMediaMessage(rawMsg);
    const target = media.image || media.video;

    if (!target) {
      return sock.sendMessage(from, { text: '📸 Reply to an image or short video with .sticker' }, { quoted: msg });
    }

    await sock.sendMessage(from, { text: '⚙️ Creating sticker...' }, { quoted: msg });

    try {
      const input = await downloadMedia(sock, target, media.image ? 'image' : 'video');
      const sticker = media.image
        ? await sharp(input)
            .resize(512, 512, {
              fit: 'contain',
              withoutEnlargement: false,
              background: { r: 0, g: 0, b: 0, alpha: 0 },
            })
            .webp({ quality: 80 })
            .toBuffer()
        : await convertVideoToSticker(input);

      return sock.sendMessage(from, { sticker }, { quoted: msg });
    } catch (error) {
      return sock.sendMessage(from, {
        text: `❌ Could not create the sticker: ${error.message || 'conversion failed'}`,
      }, { quoted: msg });
    }
  },

  findMediaMessage,
};
