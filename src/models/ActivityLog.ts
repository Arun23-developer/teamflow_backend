import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { createCleanSchemaOptions } from './schemaOptions.js';

export const ACTIVITY_ACTIONS = [
  'TASK_CREATED',
  'TASK_DELETED',
  'STATUS_CHANGED',
  'ASSIGNEE_CHANGED',
  'MEMBER_ADDED',
  'MEMBER_REMOVED',
] as const;

export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

const activityLogSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    action: {
      type: String,
      enum: ACTIVITY_ACTIONS,
      required: true,
    },
    taskId: { type: Schema.Types.ObjectId, ref: 'Task', default: null },
    taskTitleSnapshot: { type: String, default: null },
    previousValue: { type: Schema.Types.Mixed, default: null },
    newValue: { type: Schema.Types.Mixed, default: null },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    ...createCleanSchemaOptions(),
  }
);

activityLogSchema.index({ projectId: 1, createdAt: -1 });

export type IActivityLog = InferSchemaType<typeof activityLogSchema>;
export type ActivityLogDocument = HydratedDocument<IActivityLog>;

export const ActivityLog = mongoose.model('ActivityLog', activityLogSchema);
export default ActivityLog;
