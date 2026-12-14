import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { createCleanSchemaOptions } from './schemaOptions.js';

export const TASK_STATUSES = ['Backlog', 'To Do', 'In Progress', 'Done'] as const;
export const TASK_PRIORITIES = ['Low', 'Medium', 'High', 'Critical'] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

const taskSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, trim: true, maxlength: 5000, default: '' },
    status: { type: String, enum: TASK_STATUSES, default: 'Backlog' },
    priority: { type: String, enum: TASK_PRIORITIES, default: 'Medium' },
    assigneeId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    dueDate: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    version: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    ...createCleanSchemaOptions(),
  }
);

taskSchema.index({ projectId: 1, status: 1, priority: 1 });
taskSchema.index({ projectId: 1, dueDate: 1 });
taskSchema.index({ projectId: 1, createdAt: -1 });
taskSchema.index({ projectId: 1, assigneeId: 1 });

export type ITask = InferSchemaType<typeof taskSchema>;
export type TaskDocument = HydratedDocument<ITask>;

export const Task = mongoose.model('Task', taskSchema);
export default Task;
