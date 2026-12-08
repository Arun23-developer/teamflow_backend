import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { Project } from '../models/Project.js';

export async function requireProjectMember(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { projectId } = req.params;
    if (typeof projectId !== 'string' || !mongoose.isValidObjectId(projectId)) {
      res.status(400).json({ error: { code: 'INVALID_ID', message: 'Invalid project ID' } });
      return;
    }

    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }

    const project = await Project.findById(projectId);
    if (!project) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
      return;
    }

    const userId = req.user.id;
    const membership = project.members.find((m) => m.userId.toString() === userId);
    if (!membership) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You are not a member of this project' } });
      return;
    }

    req.project = project;
    req.projectRole = membership.role;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireProjectOwner(req: Request, res: Response, next: NextFunction): void {
  if (req.projectRole !== 'owner') {
    res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Only the project owner can perform this action' } });
    return;
  }
  next();
}
