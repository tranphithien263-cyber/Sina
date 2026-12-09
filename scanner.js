const { TikTokLiveConnection, WebcastEvent } = require('tiktok-live-connector');
const axios = require('axios');
const db = require('./db');

const USE_MOCK = true;              // true = test giao diện bằng dữ liệu giả
const API_KEY = 'DAN_KEY_THAT_VAO_DAY';  // Apify / ToolzerHub / EulerStream
const MAX_CONCURRENT = 30;
const WATCH_MINUTES = 5;

const active = new Map();   // room_id -> connection
let current = 0;

// ---------- Lấy danh sách live ----------
async function fetchLiveList() {
  if (USE_MOCK) return mockLives();

  // Ví dụ Apify TikTok Live Search Scraper (thay actor id nếu cần)
  const res = await axios.post(
    'https://api.apify.com/v2/acts/khadinakbar~tiktok-live-search-scraper/run-sync-get-dataset-items',
    { keywords: ['live', 'rương', 'treasure'], maxResultsPerKeyword: 50, minViewers: 0 },
    { params: { token: API_KEY }, timeout: 30000 }
  );
  return res.data.map(r => ({
    room_id: String(r.roomId || r.id),
    username: r.username,
    title: r.title || '',
    viewer_count: r.viewerCount || 0,
    live_url: r.liveUrl || `https://www.tiktok.com/@${r.username}/live`,
  }));
}

// Dữ liệu giả để test UI — xóa khi lắp API thật
function mockLives() {
  const out = [];
  for (let i = 0; i < 40; i++) {
    const has = Math.random() < 0.4;
    out.push({
      room_id: 'mock_' + i,
      username: 'user_' + i,
      title: 'Live rương xu #' + i,
      viewer_count: Math.floor(Math.random() * 5000),
      live_url: 'https://www.tiktok.com/@user_' + i + '/live',
      has_chest: has ? 1 : 0,
      chest_coins: has ? Math.floor(Math.random() * 10000) : 0,
      chest_slots: has ? Math.floor(Math.random() * 50) : 0,
      chest_opened_at: has ? Date.now() : null,
    });
  }
  return out;
}

// ---------- Kết nối WebSocket 1 phòng ----------
async function watchRoom(room) {
  if (active.has(room.room_id)) return;
  if (current >= MAX_CONCURRENT) return;

  current++;
  const conn = new TikTokLiveConnection(room.username, {
    processInitialData: false,
    fetchRoomInfoOnConnect: false,
  });
  active.set(room.room_id, conn);

  try {
    await conn.connect();

    conn.on(WebcastEvent.ENVELOPE, (data) => {
      const coins = data.coins || 0;
      const slots = data.canOpen || 0;
      if (coins > 0) {
        db.prepare(`UPDATE lives SET has_chest=1, chest_coins=?, chest_slots=?, chest_opened_at=? WHERE room_id=?`)
          .run(coins, slots, Date.now(), room.room_id);
        console.log(`[CHEST] ${room.username}: ${coins} xu / ${slots} slot`);
      }
    });

    conn.on(WebcastEvent.ROOM_USER_SEQ, (d) => {
      if (d.viewerCount) {
        db.prepare('UPDATE lives SET viewer_count=? WHERE room_id=?').run(d.viewerCount, room.room_id);
      }
    });

    setTimeout(() => {
      try { conn.disconnect(); } catch (e) {}
      active.delete(room.room_id);
      current--;
    }, WATCH_MINUTES * 60 * 1000);

  } catch (e) {
    active.delete(room.room_id);
    current--;
  }
}

// ---------- Chu kỳ quét 5 giây ----------
async function scanCycle() {
  let rooms;
  try { rooms = await fetchLiveList(); }
  catch (e) { console.error('fetchLiveList:', e.message); return; }

  const now = Date.now();

  if (USE_MOCK) {
    // Mock: ghi đè luôn has_chest/coins từ dữ liệu giả
    const up = db.prepare(`
      INSERT INTO lives (room_id, username, title, viewer_count, live_url, last_seen,
                         has_chest, chest_coins, chest_slots, chest_opened_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(room_id) DO UPDATE SET
        viewer_count=excluded.viewer_count,
        title=excluded.title,
        live_url=excluded.live_url,
        last_seen=excluded.last_seen,
        has_chest=excluded.has_chest,
        chest_coins=excluded.chest_coins,
        chest_slots=excluded.chest_slots,
        chest_opened_at=excluded.chest_opened_at
    `);
    for (const r of rooms) {
      up.run(r.room_id, r.username, r.title, r.viewer_count, r.live_url, now,
             r.has_chest, r.chest_coins, r.chest_slots, r.chest_opened_at);
    }
  } else {
    // Thật: chỉ update thông tin cơ bản, rương do WebSocket điền
    const up = db.prepare(`
      INSERT INTO lives (room_id, username, title, viewer_count, live_url, last_seen)
      VALUES (?,?,?,?,?,?)
      ON CONFLICT(room_id) DO UPDATE SET
        viewer_count=excluded.viewer_count,
        title=excluded.title,
        live_url=excluded.live_url,
        last_seen=excluded.last_seen
    `);
    for (const r of rooms) {
      up.run(r.room_id, r.username, r.title, r.viewer_count, r.live_url, now);
    }

    // Ưu tiên watch phòng chưa biết rương, view thấp
    const skip = [...active.keys()];
    const placeholders = skip.length ? skip.map(() => '?').join(',') : 'NULL';
    const candidates = db.prepare(`
      SELECT * FROM lives
      WHERE last_seen > ? AND has_chest = 0
        AND room_id NOT IN (${placeholders})
      ORDER BY viewer_count ASC LIMIT 10
    `).all(now - 30000, ...skip);

    for (const r of candidates) watchRoom(r);
  }

  db.prepare('DELETE FROM lives WHERE last_seen < ?').run(now - 60000);
}

module.exports = { scanCycle, watchRoom };
