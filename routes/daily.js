const express = require('express');
const router = express.Router();
const db = require('../db/database');
const A = require('../middleware/auth');

router.use(A.requireLogin, A.requireDaily);

function todayIST() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); }
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
function prettyDate(d) {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', weekday: 'short', timeZone: 'UTC' });
}
function readNumbers(b) {
  const j = Number(b.students_joined), c = Number(b.communicated);
  const note = (b.note || '').trim();
  if (b.students_joined === '' || b.communicated === '' || !Number.isInteger(j) || !Number.isInteger(c) || j < 0 || c < 0) {
    return { error: 'Enter whole numbers (0 or more) for both counts.', j, c, note };
  }
  if (c > j) return { error: 'Communicated cannot be more than the students joined.', j, c, note };
  return { j, c, note };
}
async function save(userId, date, v) {
  await db.prepare(`
    INSERT INTO daily_updates (user_id, update_date, students_joined, communicated, note, updated_at)
    VALUES (?, ?, ?, ?, ?, to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS'))
    ON CONFLICT (user_id, update_date) DO UPDATE
      SET students_joined = EXCLUDED.students_joined, communicated = EXCLUDED.communicated,
          note = EXCLUDED.note, updated_at = EXCLUDED.updated_at
  `).run(userId, date, v.j, v.c, v.note || null);
}
const shape = (r) => ({ joined: Number(r.students_joined), communicated: Number(r.communicated), pending: Math.max(Number(r.students_joined) - Number(r.communicated), 0), note: r.note || '' });

router.get('/', async (req, res) => {
  const user = req.session.user;
  const today = todayIST();
  if (user.role === 'admin') {
    const date = isDate(req.query.date) ? req.query.date : today;
    const staff = await db.prepare(`SELECT id, name FROM users WHERE role = 'staff' AND active = 1 AND perm_daily_updates = 1 ORDER BY name`).all();
    const ups = await db.prepare('SELECT * FROM daily_updates WHERE update_date = ?').all(date);
    const byUser = {}; ups.forEach(u => { byUser[u.user_id] = shape(u); });
    const rows = staff.map(s => Object.assign({ id: s.id, name: s.name, done: !!byUser[s.id] }, byUser[s.id] || {}));
    const tot = rows.reduce((t, r) => ({ joined: t.joined + (r.joined || 0), communicated: t.communicated + (r.communicated || 0), pending: t.pending + (r.pending || 0) }), { joined: 0, communicated: 0, pending: 0 });
    return res.render('daily_admin', { user, date, dateLabel: prettyDate(date), rows, tot, today, success: req.query.ok || null });
  }
  const mine = await db.prepare('SELECT * FROM daily_updates WHERE user_id = ? AND update_date = ?').get(user.id, today);
  const history = await db.prepare('SELECT * FROM daily_updates WHERE user_id = ? AND update_date < ? ORDER BY update_date DESC LIMIT 30').all(user.id, today);
  const cur = mine ? shape(mine) : { joined: '', communicated: '', pending: 0, note: '' };
  res.render('daily_staff', { user, today, dateLabel: prettyDate(today), cur, saved: !!mine, history: history.map(h => Object.assign({ date: h.update_date }, shape(h))), error: null, success: req.query.ok || null });
});

router.post('/', async (req, res) => {
  const user = req.session.user;
  const today = todayIST();
  if (user.role === 'admin') return res.redirect('/daily');
  const v = readNumbers(req.body);
  if (v.error) {
    const history = await db.prepare('SELECT * FROM daily_updates WHERE user_id = ? AND update_date < ? ORDER BY update_date DESC LIMIT 30').all(user.id, today);
    return res.render('daily_staff', { user, today, dateLabel: prettyDate(today), cur: { joined: req.body.students_joined, communicated: req.body.communicated, pending: 0, note: v.note }, saved: false, history: history.map(h => Object.assign({ date: h.update_date }, shape(h))), error: v.error, success: null });
  }
  await save(user.id, today, v);
  res.redirect('/daily?ok=' + encodeURIComponent('Saved. You can still change today\'s numbers until the day ends.'));
});

// Admin: fill in or correct any staff member's entry for any date
async function loadTarget(req, res) {
  const uid = Number(req.query.user_id || req.body.user_id) || 0;
  const date = req.query.date || req.body.date;
  const member = await db.prepare(`SELECT id, name FROM users WHERE id = ? AND role = 'staff'`).get(uid);
  if (!member || !isDate(date)) { res.status(404).render('error', { message: 'Entry not found.', user: req.session.user }); return null; }
  return { member, date };
}
router.get('/edit', A.requireAdmin, async (req, res) => {
  const t = await loadTarget(req, res); if (!t) return;
  const row = await db.prepare('SELECT * FROM daily_updates WHERE user_id = ? AND update_date = ?').get(t.member.id, t.date);
  res.render('daily_edit', { user: req.session.user, member: t.member, date: t.date, dateLabel: prettyDate(t.date), cur: row ? shape(row) : { joined: '', communicated: '', pending: 0, note: '' }, error: null });
});
router.post('/edit', A.requireAdmin, async (req, res) => {
  const t = await loadTarget(req, res); if (!t) return;
  const v = readNumbers(req.body);
  if (v.error) return res.render('daily_edit', { user: req.session.user, member: t.member, date: t.date, dateLabel: prettyDate(t.date), cur: { joined: req.body.students_joined, communicated: req.body.communicated, pending: 0, note: v.note }, error: v.error });
  await save(t.member.id, t.date, v);
  res.redirect('/daily?date=' + t.date + '&ok=' + encodeURIComponent('Saved.'));
});

module.exports = router;
