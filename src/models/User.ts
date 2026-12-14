import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { createCleanSchemaOptions } from './schemaOptions.js';

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    tokenVersion: { type: Number, default: 0, select: false },
  },
  {
    timestamps: true,
    ...createCleanSchemaOptions(['passwordHash', 'tokenVersion']),
  }
);

export type IUser = InferSchemaType<typeof userSchema>;
export type UserDocument = HydratedDocument<IUser>;

export const User = mongoose.model('User', userSchema);
export default User;
