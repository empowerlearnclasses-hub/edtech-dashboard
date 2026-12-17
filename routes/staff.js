const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const db = require('../db/database');
const { requireLogin, requireAdmin, PERM_FIELDS } = require('../middleware/auth');

router.use(requireLogin, requireAdmin);

function permsFromBody(body) {
  const p = {};
  PERM_FIELDS.forEach(f => { p[f] = body[f] ? 1 : 0; });
  return p;
}

function blankStaff() {
  const s = { id: null, name: '', username: '', phone: '', email: '', designation: '', active: 1 };
  PERM_FIELDS.forEach(f => { s[f] = 0; });
  return s;
}

// ---------- LIST ----------
router.get('/', async (req, res) => {
  const show = req.query.show === 'inactive' ? 'inactive' : 'active';
  const staff = await db.prepare(`SELECT * FROM users WHERE role = 'staff' AND active = ? ORDER BY name`).all(show === 'active' ? 1 : 0);
  const other = await db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'staff' AND active = ?`).get(show === 'active' ? 0 : 1);
  res.render('staff_list', { user: req.session.user, staff, show, otherCount: other.n, success: req.query.ok || null, error: req.query.err || null });
});

// ---------- ADD ----------
router.get('/new', (req, res) => {
  res.render('staff_form', { user: req.session.user, member: blankStaff(), error: null, isNew: true });
});

router.post('/', async (req, res) => {
  const b = req.body;
  const member = Object.assign(blankStaff(), {
    name: (b.name || '').trim(), username: (b.username || '').trim(), phone: (b.phone || '').trim(),
    email: (b.email || '').trim(), designation: (b.designation || '').trim(),
    active: b.active ? 1 : 0,
  }, permsFromBody(b));
  const fail = (msg) => res.render('staff_form', { user: req.session.user, member, error: msg, isNew: true });

  if (!member.name) return fail('Name is required.');
  if (!member.username) return fail('Username is required.');
  if (!b.password || b.password.length < 4) return fail('Password must be at least 4 characters.');
  const clash = await db.prepare('SELECT 1 FROM users WHERE LOWER(username) = LOWER(?)').get(member.username);
  if (clash) return fail('That username is already taken. Choose another.');

  const hash = bcrypt.hashSync(b.password, 10);
  await db.prepare(`
    INSERT INTO users (username, password, name, role, designation, phone, email, active, ${PERM_FIELDS.join(', ')})
    VALUES (?, ?, ?, 'staff', ?, ?, ?, ?, ${PERM_FIELDS.map(() => '?').join(', ')})
  `).run(member.username, hash, member.name, member.designation || null, member.phone || null, member.email || null, member.active,
    ...PERM_FIELDS.map(f => member[f]));
  res.redirect('/staff?ok=' + encodeURIComponent('Staff member added.'));
});

// ---------- EDIT ----------
async function loadStaff(id) {
  return db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'staff'`).get(id);
}

router.get('/:id/edit', async (req, res) => {
  const member = await loadStaff(req.params.id);
  if (!member) return res.status(404).render('error', { message: 'Staff member not found.', user: req.session.user });
  res.render('staff_form', { user: req.session.user, member, error: null, isNew: false });
});

router.post('/:id', async (req, res) => {
  const existing = await loadStaff(req.params.id);
  if (!existing) return res.status(404).render('error', { message: 'Staff member not found.', user: req.session.user });
  const b = req.body;
  const member = Object.assign({}, existing, {
    name: (b.name || '').trim(), username: (b.username || '').trim(), phone: (b.phone || '').trim(),
    email: (b.email || '').trim(), designation: (b.designation || '').trim(),
    active: b.active ? 1 : 0,
  }, permsFromBody(b));
  const fail = (msg) => res.render('staff_form', { user: req.session.user, member, error: msg, isNew: false });

  if (!member.name) return fail('Name is required.');
  if (!member.username) return fail('Username is required.');
  const clash = await db.prepare('SELECT 1 FROM users WHERE LOWER(username) = LOWER(?) AND id <> ?').get(member.username, existing.id);
  if (clash) return fail('That username is already taken. Choose another.');
  if (b.password && b.password.length < 4) return fail('New password must be at least 4 characters.');

  await db.prepare(`
    UPDATE users SET name = ?, username = ?, designation = ?, phone = ?, email = ?, active = ?,
      ${PERM_FIELDS.map(f => f + ' = ?').join(', ')}
    WHERE id = ?
  `).run(member.name, member.username, member.designation || null, member.phone || null, member.email || null, member.active,
    ...PERM_FIELDS.map(f => member[f]), existing.id);
  if (b.password) {
    await db.prepare('UPDATE users SET password = ? WHERE id = ?').run(bcrypt.hashSync(b.password, 10), existing.id);
  }
  res.redirect('/staff?ok=' + encodeURIComponent('Changes saved.'));
});

// ---------- ACTIVATE / DEACTIVATE ----------
router.post('/:id/toggle', async (req, res) => {
  const existing = await loadStaff(req.params.id);
  if (!existing) return res.status(404).render('error', { message: 'Staff member not found.', user: req.session.user });
  await db.prepare('UPDATE users SET active = ? WHERE id = ?').run(existing.active ? 0 : 1, existing.id);
  res.redirect(existing.active
    ? '/staff?show=inactive&ok=' + encodeURIComponent('Staff member deactivated — they can no longer log in. They are now in the Deactivated list.')
    : '/staff?ok=' + encodeURIComponent('Staff member activated.'));
});

// Delete: only deactivated staff, never the logged-in admin, and not while in charge of a class.
router.post('/:id/delete', async (req, res) => {
  const existing = await loadStaff(req.params.id);
  if (!existing) return res.status(404).render('error', { message: 'Staff member not found.', user: req.session.user });
  const back = (m, ok) => res.redirect('/staff?show=inactive&' + (ok ? 'ok=' : 'err=') + encodeURIComponent(m));
  if (existing.id === req.session.user.id) return back('You cannot delete your own account.');
  if (existing.active) return back('Deactivate the staff member first. Only deactivated staff can be deleted.');
  const n = await db.prepare('SELECT COUNT(*) AS n FROM classes WHERE staff_id = ?').get(existing.id);
  if (n.n > 0) return back(existing.name + ' is in charge of ' + n.n + ' class(es). Change the staff in charge of those classes first, then delete.');
  await db.prepare('DELETE FROM daily_updates WHERE user_id = ?').run(existing.id);
  await db.prepare('DELETE FROM users WHERE id = ?').run(existing.id);
  back('Staff member deleted.', true);
});

module.exports = router;
