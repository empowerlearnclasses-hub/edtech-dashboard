const express = require('express');
const router = express.Router();
const db = require('../db/database');
const { requireLogin, requireEditCourses, canEditCourses } = require('../middleware/auth');

router.get('/', requireLogin, requireEditCourses, async (req, res) => {
  const user = req.session.user;
  const courses = await db.prepare(`
    SELECT c.*, u.name AS created_by_name
    FROM courses c
    LEFT JOIN users u ON u.id = c.created_by
    ORDER BY c.name
  `).all();
  res.render('courses_list', { user, courses, canManage: canEditCourses(user), error: null });
});

router.post('/', requireLogin, requireEditCourses, async (req, res) => {
  const user = req.session.user;
  const name = (req.body.name || '').trim();
  if (!name) {
    const courses = await db.prepare(`SELECT c.*, u.name AS created_by_name FROM courses c LEFT JOIN users u ON u.id = c.created_by ORDER BY c.name`).all();
    return res.render('courses_list', { user, courses, canManage: true, error: 'Enter a course name.' });
  }
  await db.prepare(`INSERT INTO courses (name, created_by) VALUES (?, ?) ON CONFLICT (name) DO NOTHING`).run(name, user.id);
  res.redirect('/courses');
});

router.post('/:id/delete', requireLogin, requireEditCourses, async (req, res) => {
  const user = req.session.user;
  const course = await db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id);
  if (!course) return res.status(404).render('error', { message: 'Course not found.', user });
  await db.prepare('DELETE FROM courses WHERE id = ?').run(req.params.id);
  res.redirect('/courses');
});

module.exports = router;
