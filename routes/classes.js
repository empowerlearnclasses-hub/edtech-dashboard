const express = require('express');
const router = express.Router();
const db = require('../db/database');
const A = require('../middleware/auth');
const { phoneClash, nameMatches } = require('../utils/studentChecks');
const { feeInfo } = require('../utils/fees');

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
      (SELECT COUNT(*) FROM class_students j WHERE j.class_id = c.id) AS joinee_count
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
    joinees = await db.prepare(`
      SELECT cs.*, s.name, s.phone, s.email, s.place,
        COALESCE((SELECT SUM(p.amount) FROM fee_payments p WHERE p.class_student_id = cs.id), 0) AS paid
      FROM class_students cs JOIN students s ON s.id = cs.student_id
      WHERE cs.class_id = ? ORDER BY cs.id
    `).all(cls.id);
  }
  joinees.forEach(j => { j.fee = feeInfo(j.fee_amount, j.paid); });
  const totalFee = joinees.reduce((s, j) => s + Number(j.fee_amount || 0), 0);
  const totalPaid = joinees.reduce((s, j) => s + j.fee.paid, 0);
  const paidCount = joinees.filter(j => j.fee.status === 'paid').length;
  res.render('class_detail', { user, cls, joinees, totalFee, totalPaid, paidCount, A, success: req.query.ok || null, error: req.query.err || null });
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
  const n = await db.prepare('SELECT COUNT(*) AS n FROM class_students WHERE class_id = ?').get(cls.id);
  if (n.n > 0) {
    return res.redirect('/classes/' + cls.id + '?err=' + encodeURIComponent('This class has students. Remove them from the class first, then delete the class.'));
  }
  await db.prepare('DELETE FROM classes WHERE id = ?').run(cls.id);
  res.redirect('/classes?ok=' + encodeURIComponent('Class deleted.'));
});

// ---------- STUDENTS INSIDE A CLASS ----------
// Only people with the fee permission can set the fee; for everyone else it is left untouched (0 for new).
function readEnrolBody(b, user, current) {
  const fee = Number(b.fee_amount);
  const base = current ? Number(current.fee_amount) || 0 : 0;
  return {
    fee_amount: A.canFees(user) ? (isFinite(fee) && fee >= 0 ? fee : 0) : base,
    paid_status: 'unpaid',
    notes: (b.notes || '').trim(),
  };
}
function readStudentBody(b) {
  return { name: (b.name || '').trim(), phone: (b.phone || '').trim(), email: (b.email || '').trim(), place: (b.place || '').trim() };
}
// Adding to a class means picking from the Student Master, so the person must be allowed to see it.
const requireAddToClass = (req, res, next) => {
  const u = req.session.user;
  if (!A.canEditJoinees(u) || !A.canViewStudents(u)) {
    return res.status(403).render('error', { message: 'You do not have permission to add students to a class.', user: u });
  }
  next();
};

// Picker: search the Student Master as you type, or create a new student.
const BLANK_NEW = { name: '', phone: '', email: '', place: '', fee_amount: 0, paid_status: 'unpaid' };
router.get('/:id/students/add', requireAddToClass, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  res.render('class_add_student', { user: req.session.user, cls, A, error: req.query.err || null, newStudent: Object.assign({}, BLANK_NEW), dup: null });
});

// Add an existing student to this class
router.post('/:id/students', requireAddToClass, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const student = await db.prepare('SELECT id FROM students WHERE id = ? AND active = 1').get(Number(req.body.student_id) || 0);
  if (!student) return res.redirect('/classes/' + cls.id + '/students/add?err=' + encodeURIComponent('Student not found.'));
  const dup = await db.prepare('SELECT 1 FROM class_students WHERE class_id = ? AND student_id = ?').get(cls.id, student.id);
  if (dup) return res.redirect('/classes/' + cls.id + '?err=' + encodeURIComponent('That student is already in this class.'));
  const e = readEnrolBody(req.body, req.session.user);
  await db.prepare('INSERT INTO class_students (class_id, student_id, fee_amount, paid_status, notes) VALUES (?, ?, ?, ?, ?)')
    .run(cls.id, student.id, e.fee_amount, e.paid_status, e.notes || null);
  if (req.body.add_another) return res.redirect('/classes/' + cls.id + '/students/add');
  res.redirect('/classes/' + cls.id + '?ok=' + encodeURIComponent('Student added to the class.'));
});

// Create a brand-new student in the Student Master and add them to this class in one step
router.post('/:id/students/new', requireAddToClass, async (req, res) => {
  const user = req.session.user;
  const cls = await loadClass(req, res); if (!cls) return;
  if (!A.canEditStudents(user)) {
    return res.status(403).render('error', { message: 'You do not have permission to create new students.', user });
  }
  const ns = Object.assign({}, readStudentBody(req.body), readEnrolBody(req.body, user));
  const view = (extra) => res.render('class_add_student', Object.assign({ user, cls, A, error: null, newStudent: ns, dup: null }, extra));
  if (!ns.name) return view({ error: 'Name is required.' });

  const pc = await phoneClash(ns.phone);
  if (pc) return view({ dup: { type: 'phone', student: pc } });

  const same = await nameMatches(ns.name);
  const reason = (req.body.duplicate_reason || '').trim();
  if (same.length) {
    if (!req.body.confirm_duplicate) return view({ dup: { type: 'name', matches: same, reasonError: false } });
    if (!reason) return view({ dup: { type: 'name', matches: same, reasonError: true } });
  }
  const r = await db.prepare('INSERT INTO students (name, phone, email, place, duplicate_reason) VALUES (?, ?, ?, ?, ?)')
    .run(ns.name, ns.phone || null, ns.email || null, ns.place || null, same.length ? reason : null);
  await db.prepare('INSERT INTO class_students (class_id, student_id, fee_amount, paid_status, notes) VALUES (?, ?, ?, ?, ?)')
    .run(cls.id, r.lastInsertRowid, ns.fee_amount, ns.paid_status, ns.notes || null);
  res.redirect('/classes/' + cls.id + '?ok=' + encodeURIComponent('New student created in the Student Master and added to the class.'));
});

async function loadEnrol(req, res, cls) {
  const e = await db.prepare(`
    SELECT cs.*, s.name, s.phone FROM class_students cs JOIN students s ON s.id = cs.student_id
    WHERE cs.id = ? AND cs.class_id = ?
  `).get(req.params.eid, cls.id);
  if (!e) { res.status(404).render('error', { message: 'Student not found in this class.', user: req.session.user }); return null; }
  return e;
}

// Edit this student's fee / paid status / notes for this class only
router.get('/:id/students/:eid/edit', A.requireEditJoinees, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const enrol = await loadEnrol(req, res, cls); if (!enrol) return;
  res.render('class_student_form', { user: req.session.user, cls, enrol, A, error: null });
});

router.post('/:id/students/:eid', A.requireEditJoinees, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const enrol = await loadEnrol(req, res, cls); if (!enrol) return;
  const e = readEnrolBody(req.body, req.session.user, enrol);
  await db.prepare('UPDATE class_students SET fee_amount = ?, paid_status = ?, notes = ? WHERE id = ?')
    .run(e.fee_amount, e.paid_status, e.notes || null, enrol.id);
  res.redirect('/classes/' + cls.id + '?ok=' + encodeURIComponent('Updated.'));
});

// Remove from this class only — the student stays in the Student Master
router.post('/:id/students/:eid/delete', A.requireEditJoinees, async (req, res) => {
  const cls = await loadClass(req, res); if (!cls) return;
  const enrol = await loadEnrol(req, res, cls); if (!enrol) return;
  const pay = await db.prepare('SELECT COUNT(*) AS n FROM fee_payments WHERE class_student_id = ?').get(enrol.id);
  if (pay.n > 0) {
    return res.redirect('/classes/' + cls.id + '?err=' + encodeURIComponent('This student has fee payments recorded. Delete those payments in Fees first, then remove the student.'));
  }
  await db.prepare('DELETE FROM class_students WHERE id = ?').run(enrol.id);
  res.redirect('/classes/' + cls.id + '?ok=' + encodeURIComponent('Removed from this class. The student is still in the Student Master.'));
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
  const joinees = await db.prepare(`
    SELECT cs.*, s.name, s.phone, s.email, s.place FROM class_students cs JOIN students s ON s.id = cs.student_id
    WHERE cs.class_id = ? ORDER BY cs.id
  `).all(cls.id);
  const paidRows = await db.prepare(`SELECT p.class_student_id AS id, SUM(p.amount) AS paid FROM fee_payments p JOIN class_students cs ON cs.id = p.class_student_id WHERE cs.class_id = ? GROUP BY p.class_student_id`).all(cls.id);
  const paidMap = {}; paidRows.forEach(r => { paidMap[r.id] = Number(r.paid); });
  const withFees = A.canFees(req.session.user);
  const lines = [withFees ? ['No.', 'Name', 'Phone', 'Email', 'Place', 'Fee amount', 'Paid', 'Pending', 'Notes'] : ['No.', 'Name', 'Phone', 'Email', 'Place', 'Notes']];
  joinees.forEach((j, i) => {
    const f = feeInfo(j.fee_amount, paidMap[j.id] || 0);
    lines.push(withFees ? [i + 1, j.name, j.phone, j.email, j.place, f.fee, f.paid, f.pending, j.notes] : [i + 1, j.name, j.phone, j.email, j.place, j.notes]);
  });
  const csv = '\uFEFF' + lines.map(r => r.map(csvCell).join(',')).join('\r\n');
  const fname = 'students-' + cls.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '.csv';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + (fname || 'students.csv') + '"');
  res.send(csv);
});

module.exports = router;
