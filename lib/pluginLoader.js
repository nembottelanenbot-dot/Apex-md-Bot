// ── Live Plugin Loader — install commands without restart ──────
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const logger = require('./logger');

const PLUGINS_DIR = path.join(__dirname, '../plugins');
if (!fs.existsSync(PLUGINS_DIR)) fs.mkdirSync(PLUGINS_DIR, { recursive: true });

// Registry: name -> { file, commands[] }
const registry = new Map();

function sanitizeName(name) {
  return name.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
}

function getFetchUrl(url) {
  // GitHub blob links cannot be fetched as JavaScript; convert them to raw URLs.
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'github.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 5 && parts[2] === 'blob') {
        const owner = parts[0];
        const repo = parts[1];
        const branchAndPath = parts.slice(3);
        const branch = branchAndPath.shift();
        return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${branchAndPath.join('/')}${parsed.search}`;
      }
    }
  } catch {}
  return url;
}

function normalizeESModule(code) {
  let transformed = code;

  // Support named imports used by common plugins.
  transformed = transformed.replace(
    /^\s*import\s*\{([^}]*)\}\s*from\s*['"]@whiskeysockets\/baileys['"]\s*;?\s*$/gm,
    (_match, names) => {
      const namesList = names.split(',').map(n => n.trim()).filter(Boolean);
      return `const { ${namesList.join(', ')} } = require('@whiskeysockets/baileys');`;
    }
  );

  // Support simple default exports used by MEGA-MD plugins.
  transformed = transformed.replace(
    /^\s*export\s+default\s+/gm,
    'module.exports = '
  );

  return transformed;
}

function normalizePluginModule(mod) {
  const modules = Array.isArray(mod) ? mod : [mod];
  return modules.map(command => {
    // Already compatible with APEX-MD.
    if (command?.name && command?.execute) return command;

    // Adapt MEGA-MD style plugins:
    // { command, aliases, description, usage, handler(sock, message, args, context) }
    if (command?.command && typeof command?.handler === 'function') {
      return {
        name: command.command,
        aliases: command.aliases || [],
        category: command.category || 'plugin',
        desc: command.description || 'Live plugin command',
        usage: command.usage || `.${command.command}`,
        public: command.public !== false,
        async execute(context) {
          const chatId = context.from;
          await command.handler(context.sock, context.msg, context.args, {
            ...context,
            chatId,
          });
        },
      };
    }

    return null;
  }).filter(Boolean);
}

async function installPlugin(url, handler) {
  const fetchUrl = getFetchUrl(url);
  const res = await fetch(fetchUrl);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching plugin`);
  let code = await res.text();
  code = normalizeESModule(code);

  // Basic safety check — no exec/eval/child_process
  const BANNED = ['child_process', 'require("fs")', "require('fs')", '__dirname', 'process.exit'];
  for (const b of BANNED) {
    if (code.includes(b)) throw new Error(`Plugin blocked: contains banned pattern "${b}"`);
  }

  // Derive plugin name from URL filename
  const urlPath = new URL(fetchUrl).pathname;
  const rawName = path.basename(urlPath, '.js').replace(/[^a-zA-Z0-9_-]/g, '-');
  const name = sanitizeName(rawName);
  if (!name) throw new Error('Could not derive a plugin name from the URL');
  const file = path.join(PLUGINS_DIR, `${name}.js`);

  fs.writeFileSync(file, code, 'utf8');

  // Load and register
  delete require.cache[require.resolve(file)];
  let mod;
  try {
    mod = require(file);
  } catch (err) {
    fs.unlinkSync(file);
    throw new Error(`Plugin load error: ${err.message}`);
  }

  const commands = normalizePluginModule(mod);
  if (!commands.length) {
    fs.unlinkSync(file);
    throw new Error('No valid commands exported by plugin');
  }

  for (const cmd of commands) {
    if (handler) handler.register(cmd);
  }

  const names = commands.map(c => c.name);
  registry.set(name, { file, url, commands: names, loadedAt: new Date() });
  logger.info(`[Plugins] Installed: ${name} (${commands.length} commands)`);
  return { name, commands: names };
}

function uninstallPlugin(name, handler) {
  const entry = registry.get(sanitizeName(name));
  if (!entry) throw new Error(`Plugin "${name}" not found`);
  if (handler) {
    for (const cmd of entry.commands) handler.unregister(cmd);
  }
  if (fs.existsSync(entry.file)) fs.unlinkSync(entry.file);
  delete require.cache[require.resolve(entry.file)];
  registry.delete(sanitizeName(name));
  logger.info(`[Plugins] Uninstalled: ${name}`);
}

function listPlugins() {
  return Array.from(registry.entries()).map(([name, e]) => ({
    name, commands: e.commands, loadedAt: e.loadedAt,
  }));
}

// Load all persisted plugins on startup
async function loadPersistedPlugins(handler) {
  if (!fs.existsSync(PLUGINS_DIR)) return;
  const files = fs.readdirSync(PLUGINS_DIR).filter(f => f.endsWith('.js'));
  for (const file of files) {
    const full = path.join(PLUGINS_DIR, file);
    try {
      delete require.cache[require.resolve(full)];
      const mod = require(full);
      const commands = normalizePluginModule(mod);
      const name = path.basename(file, '.js');
      for (const cmd of commands) {
        if (handler) handler.register(cmd);
      }
      if (commands.length) {
        registry.set(name, { file: full, url: 'local', commands: commands.map(c => c.name), loadedAt: new Date() });
        logger.info(`[Plugins] Loaded persisted: ${name}`);
      }
    } catch (err) {
      logger.warn(`[Plugins] Failed to load ${file}: ${err.message}`);
    }
  }
}

module.exports = { installPlugin, uninstallPlugin, listPlugins, loadPersistedPlugins, normalizePluginModule, getFetchUrl };
