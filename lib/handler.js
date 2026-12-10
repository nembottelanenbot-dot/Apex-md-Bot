// ── Command Handler ───────────────────────────────────────────
const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('./logger');
const db = require('./database');
const NodeCache = require('node-cache');

const rateCache = new NodeCache({ stdTTL: config.RATE_WINDOW_MS / 1000 });

function isRateLimited(userId) {
  const key = `rl:${userId}`;
  const count = rateCache.get(key) || 0;
  if (count >= config.RATE_LIMIT) return true;
  rateCache.set(key, count + 1);
  return false;
}

function matchesOwnerNumber(ownerNumber, jid) {
  if (!ownerNumber || typeof jid !== 'string') return false;
  const [, server] = jid.split('@');
  if (server !== 's.whatsapp.net') return false;
  const configuredNumber = ownerNumber.replace(/\D/g, '');
  const senderNumber = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return Boolean(configuredNumber && senderNumber === configuredNumber);
}

const commands = new Map();
const aliases = new Map();

function register(command) {
  if (!command?.name || typeof command.execute !== 'function') return false;
  const name = String(command.name).trim().toLowerCase();
  if (!name) return false;

  commands.set(name, { ...command, name, category: command.category || 'plugin' });
  for (const rawAlias of command.aliases || []) {
    const alias = String(rawAlias).trim().toLowerCase();
    // Never let an alias shadow an actual command or an earlier alias.
    if (alias && alias !== name && !commands.has(alias) && !aliases.has(alias)) {
      aliases.set(alias, name);
    }
  }
  return true;
}

function unregister(commandName) {
  const name = String(commandName).trim().toLowerCase();
  const command = commands.get(name);
  if (!command) return false;

  for (const rawAlias of command.aliases || []) {
    const alias = String(rawAlias).trim().toLowerCase();
    if (aliases.get(alias) === name) aliases.delete(alias);
  }
  commands.delete(name);
  return true;
}

function loadCommands() {
  const base = path.join(__dirname, '../commands');
  const cats = fs.readdirSync(base);
  let total = 0;

  for (const cat of cats) {
    const catPath = path.join(base, cat);
    if (!fs.statSync(catPath).isDirectory()) continue;

    const files = fs.readdirSync(catPath).filter(file => file.endsWith('.js'));
    for (const file of files) {
      try {
        const mod = require(path.join(catPath, file));
        const modules = Array.isArray(mod) ? mod : [mod];
        for (const command of modules) {
          if (register({ ...command, category: cat })) total++;
        }
      } catch (err) {
        logger.warn(`[Handler] Failed to load ${file}: ${err.message}`);
      }
    }
  }
  logger.info(`[Handler] Loaded ${total} commands across ${cats.length} categories`);
}

async function handleMessage(sock, msg) {
  try {
    const { key, message: rawMsg } = msg;
    if (!rawMsg || key.fromMe) return;

    const from = key.remoteJid;
    const isGroup = from.endsWith('@g.us');
    const sender = isGroup ? key.participant : from;
    const body = (rawMsg.conversation || rawMsg.extendedTextMessage?.text || rawMsg.imageMessage?.caption || rawMsg.videoMessage?.caption || '').trim();

    if (config.AUTO_READ) await sock.readMessages([key]);
    if (config.AUTO_TYPING && body.startsWith(config.BOT_PREFIX)) await sock.sendPresenceUpdate('composing', from);

    const user = await db.getUser(sender);
    if (user.banned) return;

    if (isGroup && config.ANTI_LINK) {
      const groupData = await db.getGroup(from);
      if (groupData.antiLink && /https?:\/\/|wa\.me|chat\.whatsapp/i.test(body)) {
        const isAdmin = await isMemberAdmin(sock, from, sender);
        if (!isAdmin) {
          await handleAntiLink(sock, from, sender, key, groupData.antiLinkAction || config.ANTI_LINK_ACTION);
          return;
        }
      }
    }

    if (isGroup && config.ANTI_BAD_WORD) {
      const groupData = await db.getGroup(from);
      if (groupData.antiBadWord && containsBadWord(body)) {
        await sock.sendMessage(from, { delete: key });
        return;
      }
    }

    if (!body.startsWith(config.BOT_PREFIX)) {
      if (config.AI_ENABLED && !isGroup) {
        const { aiReply } = require('./ai');
        const reply = await aiReply(sender, body);
        if (reply) await sock.sendMessage(from, { text: reply }, { quoted: msg });
      }
      return;
    }

    const args = body.slice(config.BOT_PREFIX.length).trim().split(/\s+/);
    const commandName = args.shift().toLowerCase();
    // Exact command names win over aliases, so a plugin command can coexist
    // with an existing built-in alias (for example .gpt and built-in .ai).
    const command = commands.get(commandName) || commands.get(aliases.get(commandName));
    if (!command) return;

    if (isRateLimited(sender)) {
      return await sock.sendMessage(from, { text: '⏳ Slow down! You\'re sending commands too fast.' }, { quoted: msg });
    }

    const alternateSender = isGroup ? key.participantAlt : key.remoteJidAlt;
    const isOwner = [sender, alternateSender].some(jid => matchesOwnerNumber(config.OWNER_NUMBER, jid));

    if (command.ownerOnly && !isOwner) return await sock.sendMessage(from, { text: '🔒 This command is restricted to the bot owner.' }, { quoted: msg });
    if (command.groupOnly && !isGroup) return await sock.sendMessage(from, { text: '👥 This command only works in groups.' }, { quoted: msg });
    if (command.privateOnly && isGroup) return await sock.sendMessage(from, { text: '💬 This command only works in private chat.' }, { quoted: msg });

    if (command.adminOnly && isGroup) {
      const isAdmin = await isMemberAdmin(sock, from, sender);
      if (!isAdmin && !isOwner) return await sock.sendMessage(from, { text: '🛡️ Only group admins can use this command.' }, { quoted: msg });
    }

    if (!config.PUBLIC_MODE && !isOwner && !command.public) return;

    await command.execute({ sock, msg, from, sender, isGroup, isOwner, args, body, rawMsg, key, handler: module.exports });
    await db.incrementStat(sender, 'commandCount');
  } catch (err) {
    logger.error({ err }, '[Handler] Error processing message');
  }
}

async function isMemberAdmin(sock, groupId, jid) {
  try {
    const meta = await sock.groupMetadata(groupId);
    return Boolean(meta.participants?.find(member => member.id === jid && ['admin', 'superadmin'].includes(member.admin)));
  } catch {
    return false;
  }
}

async function handleAntiLink(sock, from, sender, key, action) {
  await sock.sendMessage(from, { delete: key });
  if (action === 'warn') {
    await sock.sendMessage(from, { text: `⚠️ @${sender.split('@')[0]} — No links allowed in this group!`, mentions: [sender] });
  } else if (action === 'kick') {
    await sock.groupParticipantsUpdate(from, [sender], 'remove');
    await sock.sendMessage(from, { text: `🚫 @${sender.split('@')[0]} was removed for posting links.`, mentions: [sender] });
  }
}

const BAD_WORDS = ['spam', 'scam', 'fuck', 'shit', 'nigga', 'bastard'];
function containsBadWord(text) {
  return BAD_WORDS.some(word => text.toLowerCase().includes(word));
}

module.exports = { handleMessage, loadCommands, register, unregister, commands, aliases, matchesOwnerNumber };
