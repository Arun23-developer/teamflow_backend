import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';

const noteSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    done: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export type INote = InferSchemaType<typeof noteSchema>;
export type NoteDocument = HydratedDocument<INote>;

const Note = mongoose.model('Note', noteSchema);
export default Note;
