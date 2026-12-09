const express = require('express');
const cron = require('node-cron');
const db = require('./db');
const { scanCycle } = require('./scanner');

const app = express();

// Cho phép GitHub Pages gọi API
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  next();
});

cron.schedule('*/5 * * * * *', () => {
  scanCycle().catch(e => console.error('scan:', e.message));
});

app.get('/api/lives', (req, res) => {
  const q = (req.query.q || '').trim();
  const onlyChest = req.query.chest === '1';

  let sql = 'SELECT * FROM lives WHERE title LIKE ?';
  const params = [`%${q}%`];
  if (onlyChest) sql += ' AND has_chest = 1';
  sql += ' ORDER BY has_chest DESC, viewer_count ASC LIMIT 200';

  res.json(db.prepare(sql).all(...params));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('listening ' + PORT));
