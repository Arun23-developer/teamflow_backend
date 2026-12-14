/** Shared Mongoose schema options stripping internal `__v` version keys from serialized JSON/objects. */
export function createCleanSchemaOptions(extraHiddenFields: readonly string[] = []) {
  const strip = (_doc: unknown, ret: Record<string, unknown>) => {
    delete ret.__v;
    for (const field of extraHiddenFields) {
      delete ret[field];
    }
    return ret;
  };

  return {
    toJSON: { transform: strip },
    toObject: { transform: strip },
  };
}
