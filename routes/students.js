const express = require('express');
const router = express.Router();
const db = require('../db/database');
const A = require('../middleware/auth');

router.use(A.requireLogin, A.requireViewStudents);

function readBody(b) {
  return {
    name: (b.name || '').trim(), phone: (b.phone || '').trim(), email: (b.email || '').trim(),
    place: (b.place || '').trim(), notes: (b.notes || '').trim(),
  };
}
// A phone number identifies a student — block a second record with the same number.
async function phoneClash(phone, exceptId) {
  if (!phone) return null;
  return db.prepare('SELECT id, name FROM students WHERE phone = ? AND id <> ?').get(phone, exceptId || 0);
}

// ---------- LIST + SEARCH ----------
router.get('/', async (req, res) => {
  const q = (req.query.q || '').trim();
  const like = '%' + q.toLowerCase() + '%';
  const students = await db.prepare(`
    SELECT s.*, (SELECT COUNT(*) FROM class_students cs WHERE cs.student_id = s.id) AS class_count
    FROM students s
    ${q ? `WHERE LOWER(s.name) LIKE ? OR LOWER(COALESCE(s.phone,'')) LIKE ? OR LOWER(COALESCE(s.email,'')) LIKE ? OR LOWER(COALESCE(s.place,'')) LIKE ?` : ''}
    ORDER BY LOWER(s.name), s.id
  `).all(...(q ? [like, like, like, like] : []));
  res.render('students_list', { user: req.session.user, students, q, A, success: req.query.ok || null });
});

// ---------- ADD ----------
router.get('/new', A.requireEditStudents, (req, res) => {
  res.render('student_form', { user: req.session.user, student: { id: null, name: '', phone: '', email: '', place: '', notes: '' }, error: null, isNew: true });
});

router.post('/', A.requireEditStudents, async (req, res) => {
  const student = Object.assign({ id: null }, readBody(req.body));
  const fail = (msg) => res.render('student_form', { user: req.session.user, student, error: msg, isNew: true });
  if (!student.name) return fail('Name is required.');
  const clash = await phoneClash(student.phone);
  if (clash) return fail('A student with this phone number already exists: ' + clash.name + '.');
  const r = await db.prepare('INSERT INTO students (name, phone, email, place, notes) VALUES (?, ?, ?, ?, ?)')
    .run(student.name, student.phone || null, student.email || null, student.place || null, student.notes || null);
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
      SELECT cs.*, c.name AS class_name, c.start_date, c.end_date, c.staff_id
      FROM class_students cs JOIN classes c ON c.id = cs.class_id
      WHERE cs.student_id = ? ${own ? 'AND c.staff_id = ?' : ''}
      ORDER BY c.start_date DESC, c.id DESC
    `).all(...(own ? [student.id, user.id] : [student.id]));
  }
  const total = await db.prepare('SELECT COUNT(*) AS n FROM class_students WHERE student_id = ?').get(student.id);
  res.render('student_detail', { user, student, enrolments, showClasses, totalClasses: total.n, A, success: req.query.ok || null, error: req.query.err || null });
});

// ---------- EDIT / DELETE ----------
router.get('/:id/edit', A.requireEditStudents, async (req, res) => {
  const student = await loadStudent(req, res); if (!student) return;
  res.render('student_form', { user: req.session.user, student, error: null, isNew: false });
});

router.post('/:id', A.requireEditStudents, async (req, res) => {
  const existing = await loadStudent(req, res); if (!existing) return;
  const student = Object.assign({}, existing, readBody(req.body));
  const fail = (msg) => res.render('student_form', { user: req.session.user, student, error: msg, isNew: false });
  if (!student.name) return fail('Name is required.');
  const clash = await phoneClash(student.phone, existing.id);
  if (clash) return fail('Another student already has this phone number: ' + clash.name + '.');
  await db.prepare('UPDATE students SET name = ?, phone = ?, email = ?, place = ?, notes = ? WHERE id = ?')
    .run(student.name, student.phone || null, student.email || null, student.place || null, student.notes || null, existing.id);
  res.redirect('/students/' + existing.id + '?ok=' + encodeURIComponent('Student updated.'));
});

router.post('/:id/delete', A.requireEditStudents, async (req, res) => {
  const existing = await loadStudent(req, res); if (!existing) return;
  const n = await db.prepare('SELECT COUNT(*) AS n FROM class_students WHERE student_id = ?').get(existing.id);
  if (n.n > 0) {
    return res.redirect('/students/' + existing.id + '?err=' + encodeURIComponent('This student is in a class. Remove them from every class first, then delete.'));
  }
  await db.prepare('DELETE FROM students WHERE id = ?').run(existing.id);
  res.redirect('/students?ok=' + encodeURIComponent('Student deleted.'));
});

module.exports = router;
