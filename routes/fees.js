const express = require('express');
const router = express.Router();
const db = require('../db/database');
const A = require('../middleware/auth');
const { feeInfo } = require('../utils/fees');

router.use(A.requireLogin, A.requireFees);

function todayIST() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); }

// One row per student per class, with what has been paid so far.
async function loadRows(user, q) {
  const own = A.ownClassesOnly(user);
  const params = [];
  let where = 'WHERE 1=1';
  if (own) { where += ' AND c.staff_id = ?'; params.push(user.id); }
  if (q.class_id) { where += ' AND c.id = ?'; params.push(Number(q.class_id) || 0); }
  if (q.q) {
    const like = '%' + q.q.toLowerCase() + '%';
    const digits = q.q.replace(/\D/g, '');
    where += ` AND (LOWER(s.name) LIKE ? ${digits ? "OR regexp_replace(COALESCE(s.phone,''),'\\D','','g') LIKE ?" : ''})`;
    params.push(like); if (digits) params.push('%' + digits + '%');
  }
  const rows = await db.prepare(`
    SELECT cs.id, cs.fee_amount, c.id AS class_id, c.name AS class_name, s.id AS student_id, s.name, s.phone,
      COALESCE((SELECT SUM(p.amount) FROM fee_payments p WHERE p.class_student_id = cs.id), 0) AS paid
    FROM class_students cs JOIN classes c ON c.id = cs.class_id JOIN students s ON s.id = cs.student_id
    ${where} ORDER BY s.name, c.start_date DESC
  `).all(...params);
  rows.forEach(r => { r.f = feeInfo(r.fee_amount, r.paid); });
  const st = q.status || 'pending';
  return rows.filter(r => st === 'all' ? true : st === 'paid' ? r.f.status === 'paid' : r.f.pending > 0);
}
async function classChoices(user) {
  const own = A.ownClassesOnly(user);
  return db.prepare(`SELECT id, name FROM classes ${own ? 'WHERE staff_id = ?' : ''} ORDER BY start_date DESC, id DESC`).all(...(own ? [user.id] : []));
}

router.get('/', async (req, res) => {
  const user = req.session.user;
  const q = { q: (req.query.q || '').trim(), class_id: req.query.class_id || '', status: req.query.status || 'pending' };
  const rows = await loadRows(user, q);
  const tot = rows.reduce((t, r) => ({ fee: t.fee + r.f.fee, paid: t.paid + r.f.paid, pending: t.pending + r.f.pending }), { fee: 0, paid: 0, pending: 0 });
  res.render('fees_list', { user, rows, tot, q, classes: await classChoices(user), A });
});

function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
router.get('/export', async (req, res) => {
  const q = { q: (req.query.q || '').trim(), class_id: req.query.class_id || '', status: req.query.status || 'pending' };
  const rows = await loadRows(req.session.user, q);
  const label = { paid: 'Paid', part: 'Part paid', unpaid: 'Unpaid', nofee: 'No fee set' };
  const lines = [['Student', 'Phone', 'Class', 'Fee charged', 'Paid', 'Pending', 'Status']];
  rows.forEach(r => lines.push([r.name, r.phone, r.class_name, r.f.fee, r.f.paid, r.f.pending, label[r.f.status]]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="fees.csv"');
  res.send('\uFEFF' + lines.map(r => r.map(csvCell).join(',')).join('\r\n'));
});

async function loadEnrol(req, res) {
  const user = req.session.user;
  const e = await db.prepare(`
    SELECT cs.id, cs.fee_amount, c.id AS class_id, c.name AS class_name, c.staff_id, s.id AS student_id, s.name, s.phone
    FROM class_students cs JOIN classes c ON c.id = cs.class_id JOIN students s ON s.id = cs.student_id
    WHERE cs.id = ?`).get(Number(req.params.eid) || 0);
  if (!e || (A.ownClassesOnly(user) && e.staff_id !== user.id)) {
    res.status(404).render('error', { message: 'Fee record not found.', user }); return null;
  }
  return e;
}
async function pageData(enrol) {
  const payments = await db.prepare('SELECT * FROM fee_payments WHERE class_student_id = ? ORDER BY paid_on DESC, id DESC').all(enrol.id);
  const paid = payments.reduce((s, p) => s + Number(p.amount), 0);
  return { payments, f: feeInfo(enrol.fee_amount, paid) };
}

router.get('/:eid', async (req, res) => {
  const enrol = await loadEnrol(req, res); if (!enrol) return;
  const d = await pageData(enrol);
  res.render('fee_detail', Object.assign({ user: req.session.user, enrol, A, today: todayIST(), form: { amount: '', paid_on: todayIST(), note: '' }, error: req.query.err || null, success: req.query.ok || null }, d));
});

router.post('/:eid/payments', async (req, res) => {
  const user = req.session.user;
  const enrol = await loadEnrol(req, res); if (!enrol) return;
  const d = await pageData(enrol);
  const form = { amount: (req.body.amount || '').trim(), paid_on: (req.body.paid_on || '').trim(), note: (req.body.note || '').trim() };
  const fail = (msg) => res.render('fee_detail', Object.assign({ user, enrol, A, today: todayIST(), form, error: msg, success: null }, d));
  const amount = Number(form.amount);
  if (!isFinite(amount) || amount <= 0) return fail('Enter an amount greater than 0.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.paid_on)) return fail('Choose the payment date.');
  if (amount > d.f.pending + 0.001) return fail('This is more than the pending amount (₹' + d.f.pending.toLocaleString('en-IN') + '). Check the amount, or raise the fee first (Classes → student → Edit).');
  await db.prepare('INSERT INTO fee_payments (class_student_id, amount, paid_on, note, recorded_by) VALUES (?, ?, ?, ?, ?)')
    .run(enrol.id, amount, form.paid_on, form.note || null, user.name);
  res.redirect('/fees/' + enrol.id + '?ok=' + encodeURIComponent('Payment recorded.'));
});

router.post('/:eid/payments/:pid/delete', async (req, res) => {
  const enrol = await loadEnrol(req, res); if (!enrol) return;
  await db.prepare('DELETE FROM fee_payments WHERE id = ? AND class_student_id = ?').run(Number(req.params.pid) || 0, enrol.id);
  res.redirect('/fees/' + enrol.id + '?ok=' + encodeURIComponent('Payment deleted.'));
});

module.exports = router;
