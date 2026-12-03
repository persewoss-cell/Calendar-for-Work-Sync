import mongoose from 'mongoose';

// A full copy of one user's calendar (items, day colours/lists, D-days, settings), gzip-compressed.
const backupSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true, required: true },
    kind: { type: String, enum: ['auto', 'manual', 'pre-restore'], required: true },
    slot: { type: Date, default: null }, // auto: the 09:00 / 15:00 (Korea time) slot it covers
    counts: { events: Number, days: Number, countdowns: Number },
    size: Number, // compressed bytes
    data: { type: Buffer, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
backupSchema.index({ userId: 1, createdAt: -1 });

export const Backup = mongoose.model('Backup', backupSchema);
