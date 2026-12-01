const mongoose = require('mongoose');

// Satu game Snail Garden aktif per user. Disimpan di database supaya taruhan tidak hilang kalau bot restart.
const snailSchema = new mongoose.Schema({
    userId: { type: String, required: true, unique: true },
    channelId: { type: String, default: null },
    messageId: { type: String, default: null },
    expiredMessageId: { type: String, default: null },
    bet: { type: Number, required: true, min: 1 },
    steps: { type: Number, required: true, min: 4, max: 20 },
    // Emoji bunga di tiap petak yang sudah ditanam (panjangnya = jumlah tanam yang berhasil).
    flowers: { type: [String], default: [] },
    status: {
        type: String,
        enum: ['pending', 'playing', 'eaten', 'cashed_out'],
        default: 'pending'
    },
    // Pemangsa yang memakan siput saat kalah (kunci dari PREDATORS di snailMath).
    predator: { type: String, default: 'rooster' },
    payout: { type: Number, default: 0, min: 0 },
    version: { type: Number, default: 0, min: 0 }
}, { timestamps: true });

module.exports = mongoose.models.FunSnail || mongoose.model('FunSnail', snailSchema);
