const express = require('express');
const path = require('path');
const documentRoutes = require('./routes/documentRoutes');
const { rpc } = require('./config/database');
const { createAuth, createLogout } = require('./auth');

const app = express();
app.disable('x-powered-by');
app.post('/api/logout', createLogout()); // before auth: it must answer even with stale credentials
app.use(createAuth());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, '..', 'frontend')));
app.use('/api/documents', documentRoutes);

app.get('/api/health', async (req, res) => {
  try {
    await rpc('ffs_ping');
    res.json({ ok: true, database: 'connected' });
  } catch (error) {
    console.error('Health check failed:', error.message);
    res.status(500).json({ ok: false, message: 'Database connection failed', detail: error.message });
  }
});

app.use('/api', (req, res) => res.status(404).json({ message: 'Not found.' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'index.html')));

module.exports = app;
