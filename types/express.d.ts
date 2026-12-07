import type { ProjectDocument, ProjectRole } from '../models/Project.js';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      project?: ProjectDocument;
      projectRole?: ProjectRole;
    }
  }
}

export {};
