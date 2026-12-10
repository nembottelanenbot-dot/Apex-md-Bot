// ============================================================
//  APEX-MD  ·  Main Entry Point
// ============================================================

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  isJidBroadcast,
} = require('@whiskeysockets/baileys');

const pino = require('pino');
const fs = require('fs');
const qrcode = require('qrcode-terminal');
const config = require('./config');
const logger = require('./lib/logger');
const db = require('./lib/database');
const handlerModule = require('./lib/handler');
const { handleMessage, loadCommands } = handlerModule;
const { loadPersistedPlugins } = require('./lib/pluginLoader');

console.log(`
╔══════════════════════════════════════════╗
║       ⚡  APEX-MD  WhatsApp Bot  ⚡       ║
║         v${config.BOT_VERSION}  |  2026 Edition          ║
║   The most advanced MD bot ever built    ║
╚══════════════════════════════════════════╝
`);

async function startBot() {
  loadCommands();
  await loadPersistedPlugins(handlerModule);
  await db.connect();

  if (!fs.existsSync(config.SESSION_DIR)) fs.mkdirSync(config.SESSION_DIR, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(config.SESSION_DIR);
  const { version } = await fetchLatestBaileysVersion();
  logger.info(`[Boot] Using Baileys v${version.join('.')}`);

  const sock = makeWASocket({
    version,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })),
    },
    printQRInTerminal: false,
    logger: pino({ level: 'silent' }),
    browser: ['APEX-MD', 'Chrome', '120.0.0'],
    markOnlineOnConnect: true,
    syncFullHistory: false,
    generateHighQualityLinkPreview: true,
  });

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log('\n📱 Scan this QR code with WhatsApp (Linked Devices > Link Device):\n');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const reason = lastDisconnect?.error?.output?.payload?.error;
      const loggedOut = code === DisconnectReason.loggedOut;
      logger.warn(`[Connection] Closed. Code: ${code} | Reason: ${reason}`);

      if (loggedOut) {
        logger.error('[Connection] Logged out! Delete ./session folder and restart.');
        process.exit(1);
      } else {
        logger.info('[Connection] Reconnecting in 5s...');
        setTimeout(startBot, 5000);
      }
    }

    if (connection === 'open') {
      logger.info(`[Connection] ✅ APEX-MD is online! Logged in as ${sock.user?.id}`);
      await sock.sendMessage(config.OWNER_NUMBER + '@s.whatsapp.net', {
        text: `⚡ *APEX-MD Online!*\nVersion: ${config.BOT_VERSION}\nPrefix: ${config.BOT_PREFIX}\nMode: ${config.PUBLIC_MODE ? 'Public' : 'Private'}\n\nType ${config.BOT_PREFIX}help to see commands!`,
      }).catch(() => {});
    }
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      if (!msg.message || isJidBroadcast(msg.key.remoteJid || '') || msg.key.fromMe) continue;
      await handleMessage(sock, msg);
    }
  });

  sock.ev.on('messages.delete', async () => {
    if (config.ANTI_DELETE) logger.info('[AntiDelete] A message was deleted.');
  });

  return sock;
}

startBot().catch(err => {
  logger.error('[FATAL]', err);
  process.exit(1);
});
