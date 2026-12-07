const jwt = require('jsonwebtoken');
const User = require('../models/User');

async function requireAuth(req, res, next) {
  try {
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.split(' ')[1]
      : undefined;
    const token = req.cookies?.token || bearer;

    if (!token) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.userId).select('name email tokenVersion');

    if (!user || user.tokenVersion !== decoded.tokenVersion) {
      return res.status(401).json({ error: { code: 'SESSION_REVOKED', message: 'Session expired or logged out' } });
    }

    req.user = { id: user._id.toString(), name: user.name, email: user.email };
    next();
  } catch {
    return res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token' } });
  }
}

module.exports = { requireAuth };