const mongoose = require('mongoose');

// Lomba ramai-ramai. Hadiah dipotong dari saldo sponsor saat lomba dibuat, jadi lomba disimpan di database
// supaya hadiah bisa dikembalikan/dibayarkan walau bot restart.
const raceSchema = new mongoose.Schema({
    hostId: { type: String, required: true, index: true },
    guildId: { type: String, default: null },
    channelId: { type: String, default: null },
    messageId: { type: String, default: null },
    // Jenis game: 'ice' (Thin Ice, sice) atau 'race' (balapan, srace), atau 'paid' (balapan berbayar, sprace).
    mode: { type: String, enum: ['ice', 'race', 'paid'], default: 'ice' },
    // Hanya mode 'paid': biaya masuk per pemain. Hadiah (prize) = entryFee x jumlah pemain, dikunci saat balapan dimulai.
    entryFee: { type: Number, default: 0 },
    prize: { type: Number, required: true, min: 1 },
    top: { type: Number, required: true, min: 1, max: 3 },
    players: { type: [String], default: [] },
    status: {
        type: String,
        enum: ['pending', 'lobby', 'racing', 'expired'],
        default: 'pending',
        index: true
    },
    // true kalau dibatalkan sponsor (bukan kadaluarsa).
    cancelled: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
    startAt: { type: Date, default: null },
    // Urutan lengkap semua pemain (juara 1 sampai terakhir), untuk ditampilkan di hasil akhir.
    ranking: { type: [String], default: [] },
    // Hasil akhir (juara 1..top dan hadiahnya), ditentukan saat balapan dimulai.
    results: {
        type: [{ _id: false, userId: String, place: Number, payout: Number }],
        default: []
    }
}, { timestamps: true });

module.exports = mongoose.models.FunRace || mongoose.model('FunRace', raceSchema);
