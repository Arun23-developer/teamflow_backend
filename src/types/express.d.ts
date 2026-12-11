import 'express';
import type { ProjectDocument, ProjectRole } from '../models/Project.js';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  createdAt?: Date | string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
    project?: ProjectDocument;
    projectRole?: ProjectRole;
  }
}
