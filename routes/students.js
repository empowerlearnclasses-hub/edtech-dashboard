const express = require('express');
const router = express.Router();
const db = require('../db/database');
const A = require('../middleware/auth');
const { phoneClash, nameMatches } = require('../utils/studentChecks');
const { feeInfo } = require('../utils/fees');

router.use(A.requireLogin, A.requireViewStudents);

function readBody(b) {
  return {
    name: (b.name || '').trim(), phone: (b.phone || '').trim(), email: (b.email || '').trim(),
    place: (b.place || '').trim(), notes: (b.notes || '').trim(),
  };
}
// ---------- LIVE SEARCH (used by the "add student to class" page) ----------
router.get('/search', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json([]);
  const like = '%' + q.toLowerCase() + '%';
  const digits = q.replace(/\D/g, '');
  const classId = Number(req.query.class_id) || 0;
  const rows = await db.prepare(`
    SELECT s.id, s.name, s.phone, s.email, s.place,
      EXISTS (SELECT 1 FROM class_students cs WHERE cs.student_id = s.id AND cs.class_id = ?) AS in_class
    FROM students s
    WHERE s.active = 1 AND (LOWER(s.name) LIKE ?
       OR LOWER(COALESCE(s.email,'')) LIKE ?
       OR LOWER(COALESCE(s.place,'')) LIKE ?
       ${digits ? "OR regexp_replace(COALESCE(s.phone,''), '\\D', '', 'g') LIKE ?" : ''})
    ORDER BY LOWER(s.name), s.id LIMIT 10
  `).all(...[classId, like, like, like].concat(digits ? ['%' + digits + '%'] : []));
  res.json(rows);
});

// ---------- LIST + SEARCH ----------
router.get('/', async (req, res) => {
  const q = (req.query.q || '').trim();
  const like = '%' + q.toLowerCase() + '%';
  const show = req.query.show === 'inactive' ? 'inactive' : 'active';
  const students = await db.prepare(`
    SELECT s.*, (SELECT COUNT(*) FROM class_students cs WHERE cs.student_id = s.id) AS class_count
    FROM students s
    WHERE s.active = ? ${q ? `AND (LOWER(s.name) LIKE ? OR LOWER(COALESCE(s.phone,'')) LIKE ? OR LOWER(COALESCE(s.email,'')) LIKE ? OR LOWER(COALESCE(s.place,'')) LIKE ?)` : ''}
    ORDER BY LOWER(s.name), s.id
  `).all(...[show === 'active' ? 1 : 0].concat(q ? [like, like, like, like] : []));
  const other = await db.prepare('SELECT COUNT(*) AS n FROM students WHERE active = ?').get(show === 'active' ? 0 : 1);
  res.render('students_list', { user: req.session.user, students, q, show, otherCount: other.n, A, success: req.query.ok || null, error: req.query.err || null });
});

// ---------- ADD ----------
const BLANK = { id: null, name: '', phone: '', email: '', place: '', notes: '', duplicate_reason: '' };

router.get('/new', A.requireEditStudents, (req, res) => {
  res.render('student_form', { user: req.session.user, student: Object.assign({}, BLANK), error: null, isNew: true, dup: null });
});

router.post('/', A.requireEditStudents, async (req, res) => {
  const student = Object.assign({}, BLANK, readBody(req.body));
  const view = (extra) => res.render('student_form', Object.assign({ user: req.session.user, student, error: null, isNew: true, dup: null }, extra));
  if (!student.name) return view({ error: 'Name is required.' });

  const pc = await phoneClash(student.phone);
  if (pc) return view({ dup: { type: 'phone', student: pc } });

  const same = await nameMatches(student.name);
  const reason = (req.body.duplicate_reason || '').trim();
  if (same.length) {
    if (!req.body.confirm_duplicate) return view({ dup: { type: 'name', matches: same, reasonError: false } });
    if (!reason) return view({ dup: { type: 'name', matches: same, reasonError: true } });
  }
  const r = await db.prepare('INSERT INTO students (name, phone, email, place, notes, duplicate_reason) VALUES (?, ?, ?, ?, ?, ?)')
    .run(student.name, student.phone || null, student.email || null, student.place || null, student.notes || null, same.length ? reason : null);
  res.redirect('/students/' + r.lastInsertRowid + '?ok=' + encodeURIComponent('Student added to the Student Master.'));
});

// ---------- DETAIL ----------
async function loadStudent(req, res) {
  const s = await db.prepare('SELECT * FROM students WHERE id = ?').get(req.params.id);
  if (!s) { res.status(404).render('error', { message: 'Student not found.', user: req.session.user }); return null; }
  return s;
}

router.get('/:id', async (req, res) => {
  const user = req.session.user;
  const student = await loadStudent(req, res); if (!student) return;
  let enrolments = [];
  const showClasses = A.canViewClasses(user);
  if (showClasses) {
    const own = A.ownClassesOnly(user);
    enrolments = await db.prepare(`
      SELECT cs.*, c.name AS class_name, c.start_date, c.end_date, c.staff_id,
        COALESCE((SELECT SUM(p.amount) FROM fee_payments p WHERE p.class_student_id = cs.id), 0) AS paid
      FROM class_students cs JOIN classes c ON c.id = cs.class_id
      WHERE cs.student_id = ? ${own ? 'AND c.staff_id = ?' : ''}
      ORDER BY c.start_date DESC, c.id DESC
    `).all(...(own ? [student.id, user.id] : [student.id]));
  }
  enrolments.forEach(e => { e.fee = feeInfo(e.fee_amount, e.paid); });
  const total = await db.prepare('SELECT COUNT(*) AS n FROM class_students WHERE student_id = ?').get(student.id);
  res.render('student_detail', { user, student, enrolments, showClasses, totalClasses: total.n, A, success: req.query.ok || null, error: req.query.err || null });
});

// ---------- EDIT / DELETE ----------
router.get('/:id/edit', A.requireEditStudents, async (req, res) => {
  const student = await loadStudent(req, res); if (!student) return;
  res.render('student_form', { user: req.session.user, student, error: null, isNew: false, dup: null });
});

router.post('/:id', A.requireEditStudents, async (req, res) => {
  const existing = await loadStudent(req, res); if (!existing) return;
  const student = Object.assign({}, existing, readBody(req.body));
  const view = (extra) => res.render('student_form', Object.assign({ user: req.session.user, student, error: null, isNew: false, dup: null }, extra));
  if (!student.name) return view({ error: 'Name is required.' });

  const pc = await phoneClash(student.phone, existing.id);
  if (pc) return view({ dup: { type: 'phone', student: pc } });

  // A reason is only needed when the name is being changed to one another student already has.
  const norm = (x) => (x || '').trim().replace(/\s+/g, ' ').toLowerCase();
  let reasonToSave = existing.duplicate_reason;
  if (norm(student.name) !== norm(existing.name)) {
    const same = await nameMatches(student.name, existing.id);
    if (same.length) {
      const reason = (req.body.duplicate_reason || '').trim();
      if (!req.body.confirm_duplicate) return view({ dup: { type: 'name', matches: same, reasonError: false } });
      if (!reason) return view({ dup: { type: 'name', matches: same, reasonError: true } });
      reasonToSave = reason;
    }
  }
  await db.prepare('UPDATE students SET name = ?, phone = ?, email = ?, place = ?, notes = ?, duplicate_reason = ? WHERE id = ?')
    .run(student.name, student.phone || null, student.email || null, student.place || null, student.notes || null, reasonToSave || null, existing.id);
  res.redirect('/students/' + existing.id + '?ok=' + encodeURIComponent('Student updated.'));
});

// Deactivate / reactivate (history in classes and fees is kept)
router.post('/:id/toggle', A.requireEditStudents, async (req, res) => {
  const existing = await loadStudent(req, res); if (!existing) return;
  await db.prepare('UPDATE students SET active = ? WHERE id = ?').run(existing.active ? 0 : 1, existing.id);
  res.redirect('/students/' + existing.id + '?ok=' + encodeURIComponent(existing.active
    ? 'Student deactivated. They no longer appear when adding students to a class.' : 'Student reactivated.'));
});

// Delete: admin only, and only from the Deactivated list.
router.post('/:id/delete', async (req, res) => {
  const user = req.session.user;
  if (user.role !== 'admin') {
    return res.status(403).render('error', { message: 'Only the admin can delete students.', user });
  }
  const existing = await loadStudent(req, res); if (!existing) return;
  if (existing.active) {
    return res.redirect('/students/' + existing.id + '?err=' + encodeURIComponent('Deactivate the student first. Only deactivated students can be deleted.'));
  }
  const pay = await db.prepare(`SELECT COUNT(*) AS n FROM fee_payments p JOIN class_students cs ON cs.id = p.class_student_id WHERE cs.student_id = ?`).get(existing.id);
  if (pay.n > 0) {
    return res.redirect('/students/' + existing.id + '?err=' + encodeURIComponent('This student has fee payments recorded. Delete those payments in Fees first, then delete the student.'));
  }
  await db.prepare('DELETE FROM class_students WHERE student_id = ?').run(existing.id);
  await db.prepare('DELETE FROM students WHERE id = ?').run(existing.id);
  res.redirect('/students?show=inactive&ok=' + encodeURIComponent('Student deleted.'));
});

module.exports = router;
