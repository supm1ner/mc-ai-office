const mineflayer = require('mineflayer');
const WebSocket = require('ws');
const axios = require('axios');

const SERVER_URL = process.env.OFFICE_SERVER || 'http://localhost:3000';
const WS_URL = process.env.OFFICE_WS || 'ws://localhost:3000';
const MC_HOST = process.env.MC_HOST || 'localhost';
const MC_PORT = parseInt(process.env.MC_PORT || '25565');

class AgentBase {
  constructor(name, role, prompt) {
    this.name = name;
    this.role = role;
    this.systemPrompt = prompt;
    this.bot = null;
    this.ws = null;
    this.memory = {};
    this.messageQueue = [];
    this.busy = false;
  }

  async start() {
    await this.loadMemory();
    this.connectOfficeServer();
    this.connectMinecraft();
  }

  connectMinecraft() {
    this.bot = mineflayer.createBot({
      host: MC_HOST,
      port: MC_PORT,
      username: this.name,
      version: '1.20.1',
    });

    this.bot.on('spawn', () => {
      console.log(`[${this.name}] Spawned in Minecraft`);
      this.bot.chat(`/me [${this.role}] подключился к офису`);
    });

    this.bot.on('chat', async (username, message) => {
      if (username === this.name) return;
      await this.onMinecraftChat(username, message);
    });

    this.bot.on('error', (err) => console.error(`[${this.name}] MC error:`, err.message));
    this.bot.on('kicked', (reason) => console.log(`[${this.name}] Kicked:`, reason));
    this.bot.on('end', () => {
      console.log(`[${this.name}] Disconnected, reconnecting in 5s...`);
      setTimeout(() => this.connectMinecraft(), 5000);
    });
  }

  connectOfficeServer() {
    this.ws = new WebSocket(WS_URL);

    this.ws.on('open', () => {
      this.ws.send(JSON.stringify({ type: 'register', agent: this.name }));
      console.log(`[${this.name}] Connected to office server`);
    });

    this.ws.on('message', async (raw) => {
      const msg = JSON.parse(raw);
      await this.onOfficeMessage(msg);
    });

    this.ws.on('close', () => {
      setTimeout(() => this.connectOfficeServer(), 3000);
    });
  }

  // Override in subclasses
  async onMinecraftChat(username, message) {
    // Check if message is directed at this agent or is a broadcast
    const isDirected = message.toLowerCase().startsWith(this.name.toLowerCase()) ||
                       message.toLowerCase().startsWith('@' + this.name.toLowerCase()) ||
                       message.toLowerCase().startsWith('all ') ||
                       message.toLowerCase().startsWith('все ');

    if (!isDirected) return;

    const cleanMsg = message.replace(new RegExp(`^@?${this.name}\\s*`, 'i'), '').replace(/^all\s*/i, '').replace(/^все\s*/i, '');
    await this.processMessage({ from: username, content: cleanMsg, source: 'minecraft' });
  }

  async onOfficeMessage(msg) {
    if (msg.type === 'new_task' && msg.task?.assigned_to === this.name) {
      await this.processMessage({ from: 'system', content: `Новая задача: ${msg.task.title}\n${msg.task.description || ''}`, taskId: msg.task.id, source: 'task' });
    }
    if (msg.type === 'chat' && msg.to === this.name) {
      await this.processMessage({ from: msg.from, content: msg.content, source: 'office' });
    }
  }

  // Main AI processing — override or extend
  async processMessage(msg) {
    throw new Error('processMessage must be implemented');
  }

  // Send message to Minecraft chat
  say(text) {
    if (!this.bot) return;
    // Split long messages
    const chunks = text.match(/.{1,256}/g) || [];
    chunks.forEach((chunk, i) => {
      setTimeout(() => this.bot.chat(chunk), i * 500);
    });
  }

  // Send to office chat
  sendToOffice(content, to = null, type = 'chat') {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ from: this.name, to, content, type }));
    }
  }

  // HTTP helpers
  async api(method, path, data) {
    const res = await axios({ method, url: `${SERVER_URL}${path}`, data });
    return res.data;
  }

  async getTasks(status) {
    return this.api('get', `/tasks?agent=${this.name}${status ? '&status=' + status : ''}`);
  }

  async updateTask(id, updates) {
    return this.api('patch', `/tasks/${id}`, updates);
  }

  async readFile(filePath) {
    return this.api('get', `/files/read?path=${encodeURIComponent(filePath)}`);
  }

  async writeFile(filePath, content) {
    return this.api('post', '/files/write', { path: filePath, content, agent: this.name });
  }

  async saveMemory(key, value) {
    this.memory[key] = value;
    await this.api('post', `/memory/${this.name}`, { key, value: JSON.stringify(value) });
  }

  async loadMemory() {
    try {
      const mem = await this.api('get', `/memory/${this.name}`);
      for (const [k, v] of Object.entries(mem)) {
        try { this.memory[k] = JSON.parse(v); } catch { this.memory[k] = v; }
      }
    } catch {}
  }
}

module.exports = AgentBase;
