// Middleware helpers for authentication + role/permission based access control

function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login');
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'admin') {
    return res.status(403).render('error', { message: 'Admin access only.', user: req.session.user });
  }
  next();
}

// ---------- Batch calendar access ----------
// Sales Staff automatically get View — they need to be able to find and copy Zoom links
// to share, the same way they automatically get full access to their own students' fees.
// Edit stays admin-granted for both Sales Staff and Staff. Faculty accounts don't use
// this broad check at all — their access comes only from being assigned to a specific
// batch (see isFacultyOn in routes/batches.js), never a general grant.
function canViewBatches(user) {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'sales_staff') return true;
  if (user.role === 'staff') return !!user.perm_view_batches;
  return false;
}
function canEditBatches(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'sales_staff' || user.role === 'staff') return !!user.perm_edit_batches;
  return false;
}

function requireViewBatches(req, res, next) {
  if (!canViewBatches(req.session.user)) {
    return res.status(403).render('error', { message: 'You do not have permission to view batch calendars. Ask your Admin to grant Batch access under Staff & Access.', user: req.session.user });
  }
  next();
}
function requireEditBatches(req, res, next) {
  if (!canEditBatches(req.session.user)) {
    return res.status(403).render('error', { message: 'You do not have permission to edit batches. Ask your Admin to grant Batch edit access under Staff & Access.', user: req.session.user });
  }
  next();
}

// ---------- Course list access ----------
// Controls who can view and add to the Course list (Admin always can).
function canEditCourses(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'sales_staff' || user.role === 'staff') return !!user.perm_edit_courses;
  return false;
}
function requireEditCourses(req, res, next) {
  if (!canEditCourses(req.session.user)) {
    return res.status(403).render('error', { message: 'You do not have permission to add courses. Ask your Admin to grant Course access under Staff & Access.', user: req.session.user });
  }
  next();
}

module.exports = {
  requireLogin,
  requireAdmin,
  canViewBatches,
  canEditBatches,
  requireViewBatches,
  requireEditBatches,
  canEditCourses,
  requireEditCourses,
};
