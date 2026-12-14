import { Router } from 'express';
import { ensureAuth } from '../middleware/auth.js';
import { requireProjectMember } from '../middleware/projectAuth.js';
import { listTasks, getTask, createTask, updateTask, deleteTask } from '../controllers/task.controller.js';

const router = Router({ mergeParams: true });

router.use(ensureAuth, requireProjectMember);

router.get('/', listTasks);
router.get('/:taskId', getTask);
router.post('/', createTask);
router.patch('/:taskId', updateTask);
router.delete('/:taskId', deleteTask);

export default router;