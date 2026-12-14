import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { createCleanSchemaOptions } from './schemaOptions.js';

const commentSchema = new Schema(
  {
    taskId: { type: Schema.Types.ObjectId, ref: 'Task', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
  },
  {
    timestamps: true,
    ...createCleanSchemaOptions(),
  }
);

commentSchema.index({ taskId: 1, createdAt: 1 });

export type IComment = InferSchemaType<typeof commentSchema>;
export type CommentDocument = HydratedDocument<IComment>;

export const Comment = mongoose.model('Comment', commentSchema);
export default Comment;
