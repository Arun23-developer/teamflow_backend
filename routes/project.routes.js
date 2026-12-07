const express = require('express');
const mongoose = require('mongoose');
const Project = require('../models/Project');
const User = require('../models/User');
const Task = require('../models/Task');
const ActivityLog = require('../models/ActivityLog');
const { requireAuth } = require('../middleware/auth');
const { requireProjectMember, requireProjectOwner } = require('../middleware/projectAuth');

const router = express.Router();

// All project routes require an authenticated user
router.use(requireAuth);

// 1. Create a project (creator becomes owner)
router.post('/', async (req, res, next) => {
  try {
    const { name, description } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Project name is required (max 100 chars)' } });
    }

    const project = await Project.create({
      name: name.trim(),
      description: typeof description === 'string' ? description.trim() : '',
      ownerId: req.user.id,
      members: [{ userId: req.user.id, role: 'owner' }],
    });

    res.status(201).json({ project });
  } catch (err) {
    next(err);
  }
});

// 2. List projects where current user is a member
router.get('/', async (req, res, next) => {
  try {
    const projects = await Project.find({ 'members.userId': req.user.id })
      .sort({ updatedAt: -1 })
      .populate('ownerId', 'name email');

    res.json({ projects });
  } catch (err) {
    next(err);
  }
});

// 3. View single project details (members only)
router.get('/:projectId', requireProjectMember, async (req, res, next) => {
  try {
    await req.project.populate('members.userId', 'name email');
    res.json({ project: req.project, role: req.projectRole });
  } catch (err) {
    next(err);
  }
});

// 4. Add member by email (owner only)
router.post('/:projectId/members', requireProjectMember, requireProjectOwner, async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid email is required' } });
    }

    const targetUser = await User.findOne({ email: email.trim().toLowerCase() });
    if (!targetUser) {
      return res.status(404).json({ error: { code: 'USER_NOT_FOUND', message: 'No registered user found with that email' } });
    }

    const alreadyMember = req.project.members.some(
      (m) => m.userId.toString() === targetUser._id.toString()
    );
    if (alreadyMember) {
      return res.status(409).json({ error: { code: 'DUPLICATE_MEMBER', message: 'User is already a project member' } });
    }

    await session.withTransaction(async () => {
      await Project.updateOne(
        { _id: req.project._id },
        { $push: { members: { userId: targetUser._id, role: 'member' } } },
        { session }
      );

      await ActivityLog.create(
        [
          {
            projectId: req.project._id,
            actorId: req.user.id,
            action: 'MEMBER_ADDED',
            newValue: { userId: targetUser._id, email: targetUser.email, name: targetUser.name },
          },
        ],
        { session }
      );
    });

    const updated = await Project.findById(req.project._id).populate('members.userId', 'name email');
    res.status(200).json({ project: updated });
  } catch (err) {
    next(err);
  } finally {
    await session.endSession();
  }
});

// 5. Remove member (owner only, atomic transaction)
router.delete('/:projectId/members/:memberId', requireProjectMember, requireProjectOwner, async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const { memberId } = req.params;
    if (!mongoose.isValidObjectId(memberId)) {
      return res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid member ID' } });
    }

    if (req.project.ownerId.toString() === memberId) {
      return res.status(400).json({ error: { code: 'CANNOT_REMOVE_OWNER', message: 'Project owner cannot be removed' } });
    }

    const isMember = req.project.members.some((m) => m.userId.toString() === memberId);
    if (!isMember) {
      return res.status(404).json({ error: { code: 'MEMBER_NOT_FOUND', message: 'User is not a member of this project' } });
    }

    const removedUser = await User.findById(memberId).select('name email');

    await session.withTransaction(async () => {
      // 1) Remove member from project
      await Project.updateOne(
        { _id: req.project._id },
        { $pull: { members: { userId: memberId } } },
        { session }
      );

      // 2) Clear their task assignments inside this project
      await Task.updateMany(
        { projectId: req.project._id, assigneeId: memberId },
        { $set: { assigneeId: null } },
        { session }
      );

      // 3) Record MEMBER_REMOVED activity entry
      await ActivityLog.create(
        [
          {
            projectId: req.project._id,
            actorId: req.user.id,
            action: 'MEMBER_REMOVED',
            previousValue: {
              userId: memberId,
              name: removedUser?.name || 'Unknown',
              email: removedUser?.email || '',
            },
          },
        ],
        { session }
      );
    });

    res.status(200).json({ message: 'Member removed and task assignments cleared' });
  } catch (err) {
    next(err);
  } finally {
    await session.endSession();
  }
});

module.exports = router;