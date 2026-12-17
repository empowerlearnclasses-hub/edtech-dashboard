const express = require('express');
const router = express.Router();
const db = require('../db/database');
const A = require('../middleware/auth');

router.use(A.requireLogin, A.requireViewClasses);

const PAID = ['paid', 'part', 'unpaid'];

function todayIST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
}
function classStatus(c) {
  const t = todayIST();
  if (c.start_date && t < c.start_date) return 'Upcoming';
  if (c.end_date && t > c.end_date) return 'Completed';
  return 'Ongoing';
}
async function staffOptions() {
  return db.prepare(`SELECT id, name, role FROM users WHERE active = 1 AND role IN ('staff','admin') ORDER BY name`).all();
}
async function loadClass(req, res) {
  const c = await db.prepare(`
    SELECT c.*, u.name AS staff_name FROM classes c LEFT JOIN users u ON u.id = c.staff_id WHERE c.id = ?
  `).get(req.params.id);
  if (!c || !A.canSeeClass(req.session.user, c)) {
    res.status(404).render('error', { message: 'Class not found.', user: req.session.user });
    return null;
  }
  return c;
}

// ---------- CLASS LIST ----------
router.get('/', async (req, res) => {
  const user = req.session.user;
  const own = A.ownClassesOnly(user);
  const rows = await db.prepare(`
    SELECT c.*, u.name AS staff_name,
      (SELECT COUNT(*) FROM joinees j WHERE j.class_id = c.id) AS joinee_count
    FROM classes c LEFT JOIN users u ON u.id = c.staff_id
    ${own ? 'WHERE c.staff_id = ?' : ''}
    ORDER BY c.start_date DESC, c.id DESC
  `).all(...(own ? [user.id] : []));
  rows.forEach(r => { r.status = classStatus(r); });
  res.render('classes_list', { user, classes: rows, success: req.query.ok || null, A });
});

// ---------- NEW CLASS ----------
router.get('/new', A.requireEditClasses, async (req, res) => {
  const user = req.session.user;
  const cls = { id: null, name: '', start_date: '', end_date: '', staff_id: A.ownClassesOnly(user) ? user.id : null, notes: '' };
  res.render('class_form', { user, cls, staffList: await staffOptions(), error: null, isNew: true });
});

function readClassBody(b) {
  return {
    name: (b.name || '').trim(),
    start_date: (b.start_date || '').trim(),
    end_date: (b.end_date || '').trim(),
    staff_id: b.staff_id ? Number(b.staff_id) : null,
    notes: (b.notes || '').trim(),
  };
}
function classError(c) {
  if (!c.name) return 'Class name is required.';
  if (!c.start_date || !c.end_date) return 'Start date and end date are required.';
  if (c.end_date < c.start_date) return 'End date cannot be before the start date.';
  return null;
}

router.post('/', A.requireEditClasses, async (req, res) => {
  const user = req.session.user;
  const cls = Object.assign({ id: null }, readClassBody(req.body));
  if (A.ownClassesOnly(user)) cls.staff_id = user.id; // they would not be able to see it otherwise
  const err = classError(cls);
  if (err) return res.render('class_form', { user, cls, staffList: await staffOptions(), error: err, isNew: true });
  const r = await db.prepare(`
    INSERT INTO classes (name, start_date, end_date, staff_id, notes, created_by) VALUES (?, ?, ?, ?, ?, ?)
  `).run(cls.name, cls.start_date, cls.end_date, cls.staff_id, cls.notes || null, user.id);
  res.redirect('/classes/' + r.lastInsertRowid + '?ok=' + encodeURIComponent('Class created.'));
});

// ---------- CLASS DETAIL (with joinees) ----------
router.get('/:id', async (req, res) => {
  const user = req.session.user;
  const cls = await loadClass(req, res); if (!cls) return;
  cls.status = classStatus(cls);
  let joinees = [];
  if (A.canViewJoinees(user)) {
    joinees = await db.prepare('SELECT * FROM joinees WHERE class_id = ? ORDER BY id').all(cls.id);
  }
  const totalFee = joinees.reduce((s, j) => s + Number(j.fee_amount || 0), 0);
  const paidCount = joinees.filter(j => j.paid_status === 'paid').length;
  res.render('class_detail', { user, cls, joinees, totalFee, paidCount, A, success: req.query.ok || null, error: req.query.err || null });
});

// ---------- EDIT / DELETE CLASS ----------
router.get('/:id/edit', A.requireEditClasses, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  res.render('class_form', { user: req.session.user, cls, staffList: await staffOptions(), error: null, isNew: false });
});

router.post('/:id', A.requireEditClasses, async (req, res) => {
  const user = req.session.user;
  const existing = await loadClass(req, res); if (!existing) return;
  const cls = Object.assign({}, existing, readClassBody(req.body));
  if (A.ownClassesOnly(user)) cls.staff_id = user.id;
  const err = classError(cls);
  if (err) return res.render('class_form', { user, cls, staffList: await staffOptions(), error: err, isNew: false });
  await db.prepare(`UPDATE classes SET name = ?, start_date = ?, end_date = ?, staff_id = ?, notes = ? WHERE id = ?`)
    .run(cls.name, cls.start_date, cls.end_date, cls.staff_id, cls.notes || null, existing.id);
  res.redirect('/classes/' + existing.id + '?ok=' + encodeURIComponent('Class updated.'));
});

router.post('/:id/delete', A.requireEditClasses, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const n = await db.prepare('SELECT COUNT(*) AS n FROM joinees WHERE class_id = ?').get(cls.id);
  if (n.n > 0) {
    return res.redirect('/classes/' + cls.id + '?err=' + encodeURIComponent('This class has joinees. Remove them first, then delete the class.'));
  }
  await db.prepare('DELETE FROM classes WHERE id = ?').run(cls.id);
  res.redirect('/classes?ok=' + encodeURIComponent('Class deleted.'));
});

// ---------- JOINEES ----------
function readJoineeBody(b) {
  const fee = Number(b.fee_amount);
  return {
    name: (b.name || '').trim(), phone: (b.phone || '').trim(), email: (b.email || '').trim(),
    place: (b.place || '').trim(), notes: (b.notes || '').trim(),
    fee_amount: isFinite(fee) && fee >= 0 ? fee : 0,
    paid_status: PAID.includes(b.paid_status) ? b.paid_status : 'unpaid',
  };
}

router.get('/:id/joinees/new', A.requireEditJoinees, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const joinee = { id: null, name: '', phone: '', email: '', place: '', fee_amount: 0, paid_status: 'unpaid', notes: '' };
  res.render('joinee_form', { user: req.session.user, cls, joinee, error: null, isNew: true });
});

router.post('/:id/joinees', A.requireEditJoinees, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const joinee = Object.assign({ id: null }, readJoineeBody(req.body));
  if (!joinee.name) return res.render('joinee_form', { user: req.session.user, cls, joinee, error: 'Name is required.', isNew: true });
  await db.prepare(`
    INSERT INTO joinees (class_id, name, phone, email, place, fee_amount, paid_status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(cls.id, joinee.name, joinee.phone || null, joinee.email || null, joinee.place || null, joinee.fee_amount, joinee.paid_status, joinee.notes || null);
  // "Save and add another" keeps the person on the form
  if (req.body.add_another) return res.redirect('/classes/' + cls.id + '/joinees/new');
  res.redirect('/classes/' + cls.id + '?ok=' + encodeURIComponent('Joinee added.'));
});

async function loadJoinee(req, res, cls) {
  const j = await db.prepare('SELECT * FROM joinees WHERE id = ? AND class_id = ?').get(req.params.jid, cls.id);
  if (!j) { res.status(404).render('error', { message: 'Joinee not found.', user: req.session.user }); return null; }
  return j;
}

router.get('/:id/joinees/:jid/edit', A.requireEditJoinees, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const joinee = await loadJoinee(req, res, cls); if (!joinee) return;
  res.render('joinee_form', { user: req.session.user, cls, joinee, error: null, isNew: false });
});

router.post('/:id/joinees/:jid', A.requireEditJoinees, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const existing = await loadJoinee(req, res, cls); if (!existing) return;
  const joinee = Object.assign({}, existing, readJoineeBody(req.body));
  if (!joinee.name) return res.render('joinee_form', { user: req.session.user, cls, joinee, error: 'Name is required.', isNew: false });
  await db.prepare(`
    UPDATE joinees SET name = ?, phone = ?, email = ?, place = ?, fee_amount = ?, paid_status = ?, notes = ? WHERE id = ?
  `).run(joinee.name, joinee.phone || null, joinee.email || null, joinee.place || null, joinee.fee_amount, joinee.paid_status, joinee.notes || null, existing.id);
  res.redirect('/classes/' + cls.id + '?ok=' + encodeURIComponent('Joinee updated.'));
});

router.post('/:id/joinees/:jid/delete', A.requireEditJoinees, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const existing = await loadJoinee(req, res, cls); if (!existing) return;
  await db.prepare('DELETE FROM joinees WHERE id = ?').run(existing.id);
  res.redirect('/classes/' + cls.id + '?ok=' + encodeURIComponent('Joinee removed.'));
});

// ---------- EXPORT (CSV — opens directly in Excel) ----------
function csvCell(v) {
  let s = v == null ? '' : String(v);
  // stop spreadsheet formula injection from typed-in names/notes
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
router.get('/:id/export', A.requireExportJoinees, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const joinees = await db.prepare('SELECT * FROM joinees WHERE class_id = ? ORDER BY id').all(cls.id);
  const label = { paid: 'Paid', part: 'Part paid', unpaid: 'Unpaid' };
  const lines = [['No.', 'Name', 'Phone', 'Email', 'Place', 'Fee amount', 'Paid status', 'Notes']];
  joinees.forEach((j, i) => lines.push([i + 1, j.name, j.phone, j.email, j.place, j.fee_amount, label[j.paid_status], j.notes]));
  const csv = '\uFEFF' + lines.map(r => r.map(csvCell).join(',')).join('\r\n');
  const fname = 'joinees-' + cls.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '.csv';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + (fname || 'joinees.csv') + '"');
  res.send(csv);
});

module.exports = router;
