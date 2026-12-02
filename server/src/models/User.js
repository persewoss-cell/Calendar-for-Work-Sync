import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    name: { type: String, default: '' },
    // Calendar display preferences shared by every device of this user.
    settings: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Backup-file encryption: a key derived from the user's backup password (the password itself is
    // never stored). Files carry the salt, so they open with the password alone, anywhere.
    backupEnc: {
      salt: String, // base64
      key: String, // base64, PBKDF2-SHA256(password, salt, iter) → 32 bytes
      iter: Number,
      setAt: Date,
    },
  },
  { timestamps: true, minimize: false },
);

export const User = mongoose.model('User', userSchema);
