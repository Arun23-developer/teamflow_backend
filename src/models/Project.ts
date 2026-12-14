import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { createCleanSchemaOptions } from './schemaOptions.js';

export type ProjectRole = 'owner' | 'member';

const memberSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['owner', 'member'] as const, required: true },
    joinedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const projectSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    members: { type: [memberSchema], default: [] },
  },
  {
    timestamps: true,
    ...createCleanSchemaOptions(),
  }
);

projectSchema.index({ 'members.userId': 1 });

export type IProjectMember = InferSchemaType<typeof memberSchema>;
export type IProject = InferSchemaType<typeof projectSchema>;
export type ProjectDocument = HydratedDocument<IProject>;

export const Project = mongoose.model('Project', projectSchema);
export default Project;
