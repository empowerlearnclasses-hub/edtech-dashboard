// Middleware helpers for authentication and admin-only access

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

module.exports = { requireLogin, requireAdmin };
