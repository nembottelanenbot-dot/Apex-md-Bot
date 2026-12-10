// ── Live Plugin Loader — install commands without restart ──────
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const logger = require('./logger');

const PLUGINS_DIR = path.join(__dirname, '../plugins');
if (!fs.existsSync(PLUGINS_DIR)) fs.mkdirSync(PLUGINS_DIR, { recursive: true });

const registry = new Map();

function sanitizeName(name) {
  return String(name).replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
}

function getFetchUrl(input) {
  const parsed = new URL(input);
  if (parsed.hostname !== 'github.com') return input;

  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length >= 5 && parts[2] === 'blob') {
    const [owner, repo, , ...rest] = parts;
    const ref = rest.shift();
    return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${rest.join('/')}${parsed.search}`;
  }
  return input;
}

// Convert MEGA-MD ESM plugin syntax to CommonJS without changing command names.
function transpilePluginSource(source) {
  let code = source;

  code = code.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+(['"])([^'"]+)\2\s*;?\s*$/gm,
    (_match, localName, _quote, specifier) => {
      if (specifier !== 'axios') {
        throw new Error(`Unsupported plugin import "${specifier}". Only the default axios import is supported.`);
      }
      return `const ${localName} = require('axios');`;
    }
  );

  if (/^\s*import\s/m.test(code) || /\bimport\s*\(/.test(code)) {
    throw new Error('Unsupported plugin import syntax. Only: import axios from \'axios\';');
  }

  code = code.replace(/^\s*export\s+default\s+/m, 'module.exports = ');
  if (/^\s*export\s/m.test(code)) {
    throw new Error('Unsupported plugin export syntax. Use one `export default { ... }` command object.');
  }

  return code;
}

function normalizePluginModule(mod) {
  const modules = Array.isArray(mod) ? mod : [mod];

  return modules.map(command => {
    if (command?.name && typeof command.execute === 'function') {
      return {
        ...command,
        name: String(command.name).trim().toLowerCase(),
        aliases: (command.aliases || []).map(alias => String(alias).trim().toLowerCase()),
        category: command.category || 'plugin',
      };
    }

    if (command?.command && typeof command.handler === 'function') {
      const name = String(command.command).trim().toLowerCase();
      return {
        name,
        aliases: (command.aliases || []).map(alias => String(alias).trim().toLowerCase()),
        category: command.category || 'plugin',
        desc: command.description || 'Plugin command',
        usage: command.usage || `.${name}`,
        public: command.public !== false,
        async execute(context) {
          await command.handler(context.sock, context.msg, context.args, {
            ...context,
            chatId: context.from,
          });
        },
      };
    }

    return null;
  }).filter(Boolean);
}

function registerCommands(commands, handler) {
  if (!handler || typeof handler.register !== 'function') {
    throw new Error('Command handler is unavailable; cannot register plugin commands');
  }
  for (const command of commands) {
    if (!handler.register(command)) {
      throw new Error(`Invalid plugin command "${command?.name || 'unknown'}"`);
    }
  }
}

async function installPlugin(inputUrl, handler) {
  let fetchUrl;
  try {
    fetchUrl = getFetchUrl(inputUrl);
  } catch {
    throw new Error('Invalid plugin URL');
  }

  let protocol;
  try { protocol = new URL(fetchUrl).protocol; } catch { throw new Error('Invalid plugin URL'); }
  if (!['https:', 'http:'].includes(protocol)) throw new Error('Plugin URL must use HTTP or HTTPS');

  const res = await fetch(fetchUrl);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching plugin`);

  const downloadedSource = await res.text();
  if (!downloadedSource.trim()) throw new Error('Downloaded plugin is empty');
  if (downloadedSource.length > 1024 * 1024) throw new Error('Plugin exceeds the 1 MB limit');

  const banned = ['child_process', 'require("fs")', "require('fs')", '__dirname', 'process.exit'];
  for (const token of banned) {
    if (downloadedSource.includes(token)) throw new Error(`Plugin blocked: contains banned pattern "${token}"`);
  }

  const source = transpilePluginSource(downloadedSource);
  const urlPath = new URL(fetchUrl).pathname;
  const rawName = path.basename(urlPath).replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '-');
  const name = sanitizeName(rawName);
  if (!name) throw new Error('Could not derive a plugin name from the URL');

  const file = path.join(PLUGINS_DIR, `${name}.cjs`);
  const tempFile = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tempFile, source, 'utf8');

  let mod;
  try {
    delete require.cache[require.resolve(tempFile)];
    mod = require(tempFile);
  } catch (err) {
    if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    throw new Error(`Plugin load error: ${err.message}`);
  }

  const commands = normalizePluginModule(mod);
  if (!commands.length) {
    fs.unlinkSync(tempFile);
    throw new Error('Plugin must export a command object with command and handler fields');
  }

  try {
    registerCommands(commands, handler);
    fs.renameSync(tempFile, file);
  } catch (err) {
    for (const command of commands) handler?.unregister?.(command.name);
    if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    throw err;
  }

  registry.set(name, {
    file,
    url: inputUrl,
    commands: commands.map(command => command.name),
    loadedAt: new Date(),
  });
  logger.info(`[Plugins] Installed: ${name} (${commands.length} commands)`);
  return { name, commands: commands.map(command => command.name) };
}

function uninstallPlugin(name, handler) {
  const key = sanitizeName(name);
  const entry = registry.get(key);
  if (!entry) throw new Error(`Plugin "${name}" not found`);

  for (const command of entry.commands) handler?.unregister?.(command);
  if (fs.existsSync(entry.file)) fs.unlinkSync(entry.file);
  try { delete require.cache[require.resolve(entry.file)]; } catch {}
  registry.delete(key);
  logger.info(`[Plugins] Uninstalled: ${name}`);
}

function listPlugins() {
  return Array.from(registry.entries()).map(([name, entry]) => ({
    name,
    commands: entry.commands,
    loadedAt: entry.loadedAt,
  }));
}

async function loadPersistedPlugins(handler) {
  if (!fs.existsSync(PLUGINS_DIR)) return;
  const files = fs.readdirSync(PLUGINS_DIR).filter(file => /\.(?:cjs|js)$/.test(file));

  for (const file of files) {
    const fullPath = path.join(PLUGINS_DIR, file);
    try {
      delete require.cache[require.resolve(fullPath)];
      const mod = require(fullPath);
      const commands = normalizePluginModule(mod);
      if (!commands.length) throw new Error('No supported command export found');
      registerCommands(commands, handler);

      const name = path.basename(file).replace(/\.(?:cjs|js)$/, '');
      registry.set(name, {
        file: fullPath,
        url: 'local',
        commands: commands.map(command => command.name),
        loadedAt: new Date(),
      });
      logger.info(`[Plugins] Loaded persisted: ${name}`);
    } catch (err) {
      logger.warn(`[Plugins] Failed to load ${file}: ${err.message}`);
    }
  }
}

module.exports = {
  installPlugin,
  uninstallPlugin,
  listPlugins,
  loadPersistedPlugins,
  getFetchUrl,
  transpilePluginSource,
  normalizePluginModule,
};
