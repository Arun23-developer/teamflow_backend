const mongoose = require('mongoose');
const Project = require('../models/Project');

async function requireProjectMember(req, res, next) {
  try {
    const { projectId } = req.params;
    if (!mongoose.isValidObjectId(projectId)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid project ID' } });
    }

    const project = await Project.findById(projectId);
    if (!project) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
    }

    const membership = project.members.find(
      (m) => m.userId.toString() === req.user.id
    );
    if (!membership) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You are not a member of this project' } });
    }

    req.project = project;
    req.projectRole = membership.role;
    next();
  } catch (err) {
    next(err);
  }
}

function requireProjectOwner(req, res, next) {
  if (req.projectRole !== 'owner') {
    return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Only the project owner can perform this action' } });
  }
  next();
}

module.exports = { requireProjectMember, requireProjectOwner };