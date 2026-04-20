const express = require('express');
const { WebSocketServer } = require('ws');
const http = require('http');
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());

const db = new Database('office.db');
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Init DB
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_agent TEXT NOT NULL,
    to_agent TEXT,
    content TEXT NOT NULL,
    type TEXT DEFAULT 'chat',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    assigned_to TEXT,
    status TEXT DEFAULT 'pending',
    result TEXT,
    created_by TEXT DEFAULT 'player',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS memory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(agent, key)
  );
`);

// Connected agents
const clients = new Map(); // agentName -> ws

wss.on('connection', (ws) => {
  let agentName = null;

  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);

    if (msg.type === 'register') {
      agentName = msg.agent;
      clients.set(agentName, ws);
      console.log(`[+] Agent connected: ${agentName}`);
      broadcast({ type: 'agent_joined', agent: agentName });
      return;
    }

    // Save to DB
    db.prepare(`INSERT INTO messages (from_agent, to_agent, content, type) VALUES (?, ?, ?, ?)`)
      .run(msg.from || agentName, msg.to || null, msg.content, msg.type || 'chat');

    // Route message
    if (msg.to && clients.has(msg.to)) {
      clients.get(msg.to).send(JSON.stringify(msg));
    } else {
      broadcast(msg, ws);
    }
  });

  ws.on('close', () => {
    if (agentName) {
      clients.delete(agentName);
      console.log(`[-] Agent disconnected: ${agentName}`);
      broadcast({ type: 'agent_left', agent: agentName });
    }
  });
});

function broadcast(msg, exclude = null) {
  const data = JSON.stringify(msg);
  for (const [, client] of clients) {
    if (client !== exclude && client.readyState === 1) {
      client.send(data);
    }
  }
}

// REST API

// Get chat history
app.get('/messages', (req, res) => {
  const limit = req.query.limit || 50;
  const rows = db.prepare(`SELECT * FROM messages ORDER BY created_at DESC LIMIT ?`).all(limit);
  res.json(rows.reverse());
});

// Create task
app.post('/tasks', (req, res) => {
  const { title, description, assigned_to, created_by } = req.body;
  const result = db.prepare(`INSERT INTO tasks (title, description, assigned_to, created_by) VALUES (?, ?, ?, ?)`)
    .run(title, description, assigned_to, created_by || 'player');
  const task = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(result.lastInsertRowid);
  broadcast({ type: 'new_task', task });
  res.json(task);
});

// Get tasks
app.get('/tasks', (req, res) => {
  const status = req.query.status;
  const agent = req.query.agent;
  let query = `SELECT * FROM tasks WHERE 1=1`;
  const params = [];
  if (status) { query += ` AND status = ?`; params.push(status); }
  if (agent) { query += ` AND assigned_to = ?`; params.push(agent); }
  res.json(db.prepare(query).all(...params));
});

// Update task
app.patch('/tasks/:id', (req, res) => {
  const { status, result, assigned_to } = req.body;
  const task = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(req.params.id);
  if (!task) return res.status(404).json({ error: 'Not found' });
  db.prepare(`UPDATE tasks SET status=COALESCE(?,status), result=COALESCE(?,result), assigned_to=COALESCE(?,assigned_to), updated_at=CURRENT_TIMESTAMP WHERE id=?`)
    .run(status, result, assigned_to, req.params.id);
  const updated = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(req.params.id);
  broadcast({ type: 'task_updated', task: updated });
  res.json(updated);
});

// Agent memory (key-value store)
app.get('/memory/:agent', (req, res) => {
  const rows = db.prepare(`SELECT key, value FROM memory WHERE agent = ?`).all(req.params.agent);
  const mem = {};
  rows.forEach(r => mem[r.key] = r.value);
  res.json(mem);
});

app.post('/memory/:agent', (req, res) => {
  const { key, value } = req.body;
  db.prepare(`INSERT INTO memory (agent, key, value) VALUES (?, ?, ?) ON CONFLICT(agent, key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP`)
    .run(req.params.agent, key, value);
  res.json({ ok: true });
});

// File operations (for developer agent)
const WORKSPACE = process.env.WORKSPACE_PATH || './workspace';
if (!fs.existsSync(WORKSPACE)) fs.mkdirSync(WORKSPACE, { recursive: true });

app.get('/files', (req, res) => {
  const dir = req.query.path ? path.join(WORKSPACE, req.query.path) : WORKSPACE;
  if (!dir.startsWith(WORKSPACE)) return res.status(403).json({ error: 'Forbidden' });
  const items = fs.readdirSync(dir, { withFileTypes: true }).map(d => ({
    name: d.name, type: d.isDirectory() ? 'dir' : 'file'
  }));
  res.json(items);
});

app.get('/files/read', (req, res) => {
  const filePath = path.join(WORKSPACE, req.query.path);
  if (!filePath.startsWith(WORKSPACE)) return res.status(403).json({ error: 'Forbidden' });
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Not found' });
  res.json({ content: fs.readFileSync(filePath, 'utf8') });
});

app.post('/files/write', (req, res) => {
  const filePath = path.join(WORKSPACE, req.body.path);
  if (!filePath.startsWith(path.resolve(WORKSPACE))) return res.status(403).json({ error: 'Forbidden' });
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, req.body.content, 'utf8');
  broadcast({ type: 'file_written', path: req.body.path, by: req.body.agent });
  res.json({ ok: true });
});

app.delete('/files', (req, res) => {
  const filePath = path.join(WORKSPACE, req.body.path);
  if (!filePath.startsWith(path.resolve(WORKSPACE))) return res.status(403).json({ error: 'Forbidden' });
  fs.rmSync(filePath, { recursive: true, force: true });
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Office backend running on :${PORT}`));
