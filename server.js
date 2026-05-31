const express = require('express');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3100;
const DB_FILE = path.join(__dirname, 'transformer.db');

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let db;

async function initDb() {
  const SQL = await initSqlJs();
  let fileBuffer = null;
  if (fs.existsSync(DB_FILE)) {
    fileBuffer = fs.readFileSync(DB_FILE);
  }
  db = new SQL.Database(fileBuffer);

  db.run(`
    CREATE TABLE IF NOT EXISTS load_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      load_factor REAL NOT NULL,
      ambient_temp REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS temperature_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id INTEGER,
      timestamp TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      ambient_temp REAL NOT NULL,
      load_factor REAL NOT NULL,
      top_oil_temp REAL NOT NULL,
      avg_winding_temp REAL NOT NULL,
      hot_spot_temp REAL NOT NULL,
      hot_spot_pos REAL,
      aging_rate REAL NOT NULL,
      viscosity_corr REAL,
      winding_temps TEXT,
      oil_temps TEXT,
      flow_rates TEXT,
      blockage TEXT,
      FOREIGN KEY(profile_id) REFERENCES load_profiles(id)
    )
  `);

  const cols = db.exec("PRAGMA table_info(temperature_snapshots)");
  const existingCols = cols.length ? cols[0].values.map(v => v[1]) : [];
  const addCols = [
    ['hot_spot_pos', 'REAL'],
    ['viscosity_corr', 'REAL'],
    ['winding_temps', 'TEXT'],
    ['oil_temps', 'TEXT'],
    ['flow_rates', 'TEXT'],
    ['blockage', 'TEXT']
  ];
  for (const [name, type] of addCols) {
    if (!existingCols.includes(name)) {
      try { db.run(`ALTER TABLE temperature_snapshots ADD COLUMN ${name} ${type}`); }
      catch (e) { console.log('[DB] 列已存在:', name); }
    }
  }

  console.log('[DB] SQLite 初始化完成');
}

function saveDb() {
  try {
    const data = db.export();
    fs.writeFileSync(DB_FILE, Buffer.from(data));
  } catch (e) {
    console.error('[DB] 保存失败:', e.message);
  }
}

app.get('/api/profiles', (req, res) => {
  const rows = db.exec('SELECT * FROM load_profiles ORDER BY id DESC LIMIT 50');
  res.json(rows.length ? rows[0].values.map(v => ({
    id: v[0], name: v[1], load_factor: v[2], ambient_temp: v[3], created_at: v[4]
  })) : []);
});

app.post('/api/profiles', (req, res) => {
  const { name, load_factor, ambient_temp } = req.body || {};
  if (!name || typeof load_factor !== 'number' || typeof ambient_temp !== 'number') {
    return res.status(400).json({ error: '参数不完整' });
  }
  const stmt = db.prepare('INSERT INTO load_profiles (name, load_factor, ambient_temp) VALUES (?, ?, ?)');
  stmt.run([name, load_factor, ambient_temp]);
  stmt.free();
  const r = db.exec('SELECT last_insert_rowid() AS id');
  scheduleSave();
  res.json({ id: r[0].values[0][0], name, load_factor, ambient_temp });
});

app.delete('/api/profiles/:id', (req, res) => {
  const id = Number(req.params.id);
  const stmt = db.prepare('DELETE FROM load_profiles WHERE id = ?');
  stmt.run([id]);
  stmt.free();
  const stmt2 = db.prepare('DELETE FROM temperature_snapshots WHERE profile_id = ?');
  stmt2.run([id]);
  stmt2.free();
  scheduleSave();
  res.json({ ok: true });
});

app.get('/api/snapshots', (req, res) => {
  const rows = db.exec('SELECT * FROM temperature_snapshots ORDER BY id DESC LIMIT 200');
  res.json(rows.length ? rows[0].values.map(v => {
    const obj = {
      id: v[0], profile_id: v[1], timestamp: v[2],
      ambient_temp: v[3], load_factor: v[4], top_oil_temp: v[5],
      avg_winding_temp: v[6], hot_spot_temp: v[7], hot_spot_pos: v[8],
      aging_rate: v[9], viscosity_corr: v[10],
      winding_temps: v[11], oil_temps: v[12], flow_rates: v[13], blockage: v[14]
    };
    try { if (obj.winding_temps) obj.winding_temps = JSON.parse(obj.winding_temps); } catch (e) {}
    try { if (obj.oil_temps) obj.oil_temps = JSON.parse(obj.oil_temps); } catch (e) {}
    try { if (obj.flow_rates) obj.flow_rates = JSON.parse(obj.flow_rates); } catch (e) {}
    try { if (obj.blockage) obj.blockage = JSON.parse(obj.blockage); } catch (e) {}
    return obj;
  }) : []);
});

app.post('/api/snapshots', (req, res) => {
  const s = req.body || {};
  if (typeof s.hot_spot_temp !== 'number') {
    return res.status(400).json({ error: '缺少温度数据' });
  }
  const stmt = db.prepare(
    `INSERT INTO temperature_snapshots
     (profile_id, ambient_temp, load_factor, top_oil_temp, avg_winding_temp, hot_spot_temp,
      hot_spot_pos, aging_rate, viscosity_corr, winding_temps, oil_temps, flow_rates, blockage)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run([
    s.profile_id ?? null,
    s.ambient_temp ?? 25,
    s.load_factor ?? 1,
    s.top_oil_temp ?? 40,
    s.avg_winding_temp ?? 60,
    s.hot_spot_temp,
    s.hot_spot_pos ?? null,
    s.aging_rate ?? 1,
    s.viscosity_corr ?? null,
    Array.isArray(s.winding_temps) ? JSON.stringify(s.winding_temps) : null,
    Array.isArray(s.oil_temps) ? JSON.stringify(s.oil_temps) : null,
    Array.isArray(s.flow_rates) ? JSON.stringify(s.flow_rates) : null,
    s.blockage ? JSON.stringify(s.blockage) : null
  ]);
  stmt.free();
  scheduleSave();
  res.json({ ok: true });
});

app.get('/api/snapshots/:id', (req, res) => {
  const id = Number(req.params.id);
  const stmt = db.prepare('SELECT * FROM temperature_snapshots WHERE id = ?');
  const result = stmt.getAsObject([id]);
  stmt.free();
  if (!result || !result.id) return res.status(404).json({ error: '快照不存在' });
  const v = [result.id, result.profile_id, result.timestamp, result.ambient_temp,
             result.load_factor, result.top_oil_temp, result.avg_winding_temp,
             result.hot_spot_temp, result.hot_spot_pos, result.aging_rate,
             result.viscosity_corr, result.winding_temps, result.oil_temps,
             result.flow_rates, result.blockage];
  const obj = {
    id: v[0], profile_id: v[1], timestamp: v[2],
    ambient_temp: v[3], load_factor: v[4], top_oil_temp: v[5],
    avg_winding_temp: v[6], hot_spot_temp: v[7], hot_spot_pos: v[8],
    aging_rate: v[9], viscosity_corr: v[10],
    winding_temps: v[11], oil_temps: v[12], flow_rates: v[13], blockage: v[14]
  };
  try { if (obj.winding_temps) obj.winding_temps = JSON.parse(obj.winding_temps); } catch (e) {}
  try { if (obj.oil_temps) obj.oil_temps = JSON.parse(obj.oil_temps); } catch (e) {}
  try { if (obj.flow_rates) obj.flow_rates = JSON.parse(obj.flow_rates); } catch (e) {}
  try { if (obj.blockage) obj.blockage = JSON.parse(obj.blockage); } catch (e) {}
  res.json(obj);
});

app.get('/api/health', (req, res) => res.json({ ok: true, db: !!db }));

app.get('/api/snapshots/:id/profile', (req, res) => {
  const id = Number(req.params.id);
  const stmt = db.prepare('SELECT id, timestamp, hot_spot_pos, winding_temps, oil_temps, flow_rates, load_factor, ambient_temp FROM temperature_snapshots WHERE id = ?');
  const result = stmt.getAsObject([id]);
  stmt.free();
  if (!result || !result.id) return res.status(404).json({ error: '快照不存在' });
  try { if (result.winding_temps) result.winding_temps = JSON.parse(result.winding_temps); } catch (e) {}
  try { if (result.oil_temps) result.oil_temps = JSON.parse(result.oil_temps); } catch (e) {}
  try { if (result.flow_rates) result.flow_rates = JSON.parse(result.flow_rates); } catch (e) {}
  const n = result.winding_temps ? result.winding_temps.length : 0;
  const profile = {
    id: result.id,
    timestamp: result.timestamp,
    load_factor: result.load_factor,
    ambient_temp: result.ambient_temp,
    hot_spot_pos: result.hot_spot_pos,
    height_points: n,
    winding_temps: result.winding_temps || [],
    oil_temps: result.oil_temps || [],
    flow_rates: result.flow_rates || [],
    temp_gradient: n > 1 ? (result.winding_temps[Math.floor(n/2)] - result.winding_temps[0]) : 0
  };
  res.json(profile);
});

app.get('/api/timeseries', (req, res) => {
  const { limit = 100, profile_id } = req.query;
  const nLimit = Math.min(Number(limit) || 100, 500);
  let sql = 'SELECT id, timestamp, hot_spot_temp, hot_spot_pos, top_oil_temp, avg_winding_temp, load_factor, ambient_temp, viscosity_corr, aging_rate FROM temperature_snapshots';
  const params = [];
  if (profile_id) {
    sql += ' WHERE profile_id = ?';
    params.push(Number(profile_id));
  }
  sql += ' ORDER BY id ASC LIMIT ?';
  params.push(nLimit);
  const rows = db.exec(sql, params);
  if (!rows.length) return res.json([]);
  const series = rows[0].values.map(v => ({
    id: v[0],
    timestamp: v[1],
    hot_spot_temp: v[2],
    hot_spot_pos: v[3],
    top_oil_temp: v[4],
    avg_winding_temp: v[5],
    load_factor: v[6],
    ambient_temp: v[7],
    viscosity_corr: v[8],
    aging_rate: v[9]
  }));
  res.json({
    count: series.length,
    time_range: series.length > 1 ? [series[0].timestamp, series[series.length-1].timestamp] : null,
    data: series
  });
});

app.get('/api/snapshots/:id/heatmap', (req, res) => {
  const id = Number(req.params.id);
  const stmt = db.prepare('SELECT id, timestamp, winding_temps, oil_temps, flow_rates, load_factor, hot_spot_temp, hot_spot_pos FROM temperature_snapshots WHERE id = ?');
  const result = stmt.getAsObject([id]);
  stmt.free();
  if (!result || !result.id) return res.status(404).json({ error: '快照不存在' });
  try { if (result.winding_temps) result.winding_temps = JSON.parse(result.winding_temps); } catch (e) {}
  try { if (result.oil_temps) result.oil_temps = JSON.parse(result.oil_temps); } catch (e) {}
  try { if (result.flow_rates) result.flow_rates = JSON.parse(result.flow_rates); } catch (e) {}
  const windingTemps = result.winding_temps || [];
  const oilTemps = result.oil_temps || [];
  const flowRates = result.flow_rates || [];
  const n = windingTemps.length;
  const heatmap2d = [];
  const nRadial = 5;
  for (let r = 0; r < nRadial; r++) {
    const row = [];
    const radialFactor = 1 - Math.abs(r - nRadial/2) / (nRadial/2) * 0.3;
    for (let h = 0; h < n; h++) {
      let temp;
      if (r < 2) {
        temp = oilTemps[h] || 25;
      } else {
        temp = windingTemps[h] || 25;
      }
      temp *= radialFactor;
      row.push(Number(temp.toFixed(2)));
    }
    heatmap2d.push(row);
  }
  const allTemps = heatmap2d.flat();
  res.json({
    id: result.id,
    timestamp: result.timestamp,
    load_factor: result.load_factor,
    hot_spot_temp: result.hot_spot_temp,
    hot_spot_pos: result.hot_spot_pos,
    grid_size: { radial: nRadial, height: n },
    temp_min: Math.min(...allTemps),
    temp_max: Math.max(...allTemps),
    heatmap_data: heatmap2d,
    winding_temps: windingTemps,
    oil_temps: oilTemps,
    flow_rates: flowRates
  });
});

app.get('/api/load-guide', (req, res) => {
  const { hot_spot_temp, top_oil_temp, load_factor, ambient_temp } = req.query;
  const hst = Number(hot_spot_temp) || 80;
  const tot = Number(top_oil_temp) || 50;
  const k = Number(load_factor) || 1.0;
  const ta = Number(ambient_temp) || 25;
  const guidance = {
    current_state: {
      hot_spot_temp: hst,
      top_oil_temp: tot,
      load_factor: k,
      ambient_temp: ta
    },
    thermal_limits: {
      normal_hot_spot: 98,
      emergency_hot_spot: 120,
      normal_top_oil: 85,
      emergency_top_oil: 105,
      normal_aging_rate: 1.0
    },
    risk_assessment: {
      hot_spot_risk: hst < 90 ? 'low' : hst < 110 ? 'medium' : 'high',
      aging_rate: Math.exp(15000 / (hst + 273.15) - 15000 / 383.15),
      recommendation: hst < 90 ? '正常运行' : hst < 110 ? '考虑减载' : '紧急减载'
    },
    load_capability: {
      max_sustainable_load: hst < 98 ? Math.min(1.5, k * (98 - ta) / (hst - ta)) : k * 0.9,
      emergency_duration_hours: hst > 120 ? 0.5 : hst > 110 ? 2 : hst > 98 ? 8 : 24
    },
    cooling_status: {
      viscosity_correction: Math.exp(-0.03 * (tot - 40)),
      cooling_effectiveness: k > 1.2 ? '过载状态' : tot > 70 ? '冷却不足' : '正常'
    }
  };
  res.json(guidance);
});

process.on('exit', () => { try { if (db) saveDb(); } catch (e) {} });

function scheduleSave() {
  try { saveDb(); } catch (e) { console.error('[DB] 保存失败:', e.message); }
}

initDb().then(() => {
  app.listen(PORT, () => {
    console.log(`变压器热点模拟服务已启动: http://localhost:${PORT}`);
  });
}).catch(err => {
  console.error('初始化失败:', err);
  process.exit(1);
});
