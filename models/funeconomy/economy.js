const FunEconomy = require('./schema');
const cfg = require('../../funeconomy/config');

const DUPLICATE_KEY = 11000;

/**
 * Pemilik bot (DISCORD_USER_ID) bermain game tanpa memakai saldo:
 * taruhan tidak dipotong dan kemenangan tidak ditambahkan. Saldo aslinya tidak berubah.
 * Hanya berlaku untuk game; give, drop, daily, dan /addcash tetap memakai saldo asli.
 */
function isOwner(userId) {
    const ownerId = process.env.DISCORD_USER_ID?.trim();
    return Boolean(ownerId && /^\d{17,20}$/.test(ownerId) && String(userId) === ownerId);
}

/** Dokumen saldo asli milik owner (tanpa perubahan) untuk menggantikan hasil update. */
async function ownerSnapshot(userId) {
    await ensureAccount(userId);
    return FunEconomy.findOne({ userId }).lean();
}

/** Pastikan dokumen user ada (aman dari race saat dua command pertama datang bersamaan). */
async function ensureAccount(userId) {
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            await FunEconomy.updateOne(
                { userId },
                { $setOnInsert: { cash: 0 } },
                { upsert: true, setDefaultsOnInsert: true }
            );
            return;
        } catch (error) {
            if (error?.code !== DUPLICATE_KEY || attempt === 1) throw error;
        }
    }
}

async function getCash(userId) {
    const doc = await FunEconomy.findOne({ userId }).select('cash').lean();
    return doc?.cash ?? 0;
}

/**
 * Selesaikan taruhan secara ATOMIK dalam satu operasi database:
 * syarat saldo >= bet, lalu saldo berubah sebesar (payout - bet).
 * Return dokumen baru, atau null kalau saldo tidak cukup.
 * Karena hasil langsung tersimpan, animasi di chat hanya kosmetik (aman kalau bot restart).
 */
async function settleBet(userId, bet, payout) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    return FunEconomy.findOneAndUpdate(
        { userId, cash: { $gte: bet } },
        { $inc: { cash: payout - bet } },
        { new: true }
    ).lean();
}

/** Saldo untuk pengecekan taruhan. Owner selalu dianggap cukup untuk taruhan maksimum. */
async function getBetBalance(userId) {
    const cash = await getCash(userId);
    return isOwner(userId) ? Math.max(cash, cfg.MAX_BET) : cash;
}

/** Potong taruhan game. Untuk owner tidak ada yang dipotong. */
async function deductBet(userId, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    return deduct(userId, amount);
}

/** Tambah hasil game atau refund taruhan. Untuk owner tidak ada yang ditambahkan. */
async function addGamePayout(userId, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    return add(userId, amount);
}

/** Reset saldo cash ke 0. Return false kalau pengguna belum punya akun. */
async function resetCash(userId) {
    const result = await FunEconomy.updateOne({ userId }, { $set: { cash: 0 } });
    return result.matchedCount > 0;
}

/** Kurangi saldo secara atomik. Null kalau saldo tidak cukup. */
async function deduct(userId, amount) {
    return FunEconomy.findOneAndUpdate(
        { userId, cash: { $gte: amount } },
        { $inc: { cash: -amount } },
        { new: true }
    ).lean();
}

/** Deduct a mines bet exactly once, including when the game is resumed after a restart. */
async function deductMinesBet(userId, gameId, amount) {
    if (isOwner(userId)) return true;
    await ensureAccount(userId);
    const marker = String(gameId);
    const updated = await FunEconomy.findOneAndUpdate(
        { userId, cash: { $gte: amount }, lastMinesBetId: { $ne: marker } },
        { $inc: { cash: -amount }, $set: { lastMinesBetId: marker } },
        { new: true }
    ).select('_id').lean();
    if (updated) return true;

    const existing = await FunEconomy.findOne({ userId }).select('lastMinesBetId').lean();
    return existing?.lastMinesBetId === marker;
}

/** Deduct a Snail Garden bet exactly once, including when the game is resumed after a restart. */
async function deductSnailBet(userId, gameId, amount) {
    if (isOwner(userId)) return true;
    await ensureAccount(userId);
    const marker = String(gameId);
    const updated = await FunEconomy.findOneAndUpdate(
        { userId, cash: { $gte: amount }, lastSnailBetId: { $ne: marker } },
        { $inc: { cash: -amount }, $set: { lastSnailBetId: marker } },
        { new: true }
    ).select('_id').lean();
    if (updated) return true;

    const existing = await FunEconomy.findOne({ userId }).select('lastSnailBetId').lean();
    return existing?.lastSnailBetId === marker;
}

/** Credit a Snail Garden cash-out exactly once if processing is resumed after a restart. */
async function addSnailPayout(userId, gameId, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    await ensureAccount(userId);
    return FunEconomy.findOneAndUpdate(
        { userId, lastSnailPayoutId: { $ne: String(gameId) } },
        { $inc: { cash: amount }, $set: { lastSnailPayoutId: String(gameId) } },
        { new: true }
    ).lean();
}

/** Potong hadiah lomba dari sponsor tepat sekali (penanda per lomba mencegah dobel potong). */
async function deductRacePrize(userId, raceId, amount) {
    if (isOwner(userId)) return true;
    await ensureAccount(userId);
    const marker = String(raceId);
    const updated = await FunEconomy.findOneAndUpdate(
        { userId, cash: { $gte: amount }, lastRacePrizeId: { $ne: marker } },
        { $inc: { cash: -amount }, $set: { lastRacePrizeId: marker } },
        { new: true }
    ).select('_id').lean();
    if (updated) return true;

    const existing = await FunEconomy.findOne({ userId }).select('lastRacePrizeId').lean();
    return existing?.lastRacePrizeId === marker;
}

/** Kembalikan hadiah lomba ke sponsor tepat sekali, dan hanya kalau hadiahnya memang pernah dipotong. */
async function refundRacePrize(userId, raceId, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    const marker = String(raceId);
    return FunEconomy.findOneAndUpdate(
        { userId, lastRacePrizeId: marker, lastRaceRefundId: { $ne: marker } },
        { $inc: { cash: amount }, $set: { lastRaceRefundId: marker } },
        { new: true }
    ).lean();
}

/** Bayar biaya masuk lomba berbayar tepat sekali per lomba (true kalau sudah/baru terbayar). */
async function deductRaceEntry(userId, raceId, amount) {
    if (isOwner(userId)) return true;
    await ensureAccount(userId);
    const marker = String(raceId);
    const updated = await FunEconomy.findOneAndUpdate(
        { userId, cash: { $gte: amount }, lastRaceEntryId: { $ne: marker } },
        { $inc: { cash: -amount }, $set: { lastRaceEntryId: marker } },
        { new: true }
    ).select('_id').lean();
    if (updated) return true;

    const existing = await FunEconomy.findOne({ userId }).select('lastRaceEntryId').lean();
    return existing?.lastRaceEntryId === marker;
}

/** Kembalikan biaya masuk tepat sekali (hanya kalau memang terbayar). Penanda dikosongkan supaya join ulang bisa membayar lagi. */
async function refundRaceEntry(userId, raceId, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    return FunEconomy.findOneAndUpdate(
        { userId, lastRaceEntryId: String(raceId) },
        { $inc: { cash: amount }, $set: { lastRaceEntryId: null } },
        { new: true }
    ).lean();
}

/** Bayar hadiah juara lomba tepat sekali. */
async function addRacePayout(userId, raceId, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    await ensureAccount(userId);
    return FunEconomy.findOneAndUpdate(
        { userId, lastRacePayoutId: { $ne: String(raceId) } },
        { $inc: { cash: amount }, $set: { lastRacePayoutId: String(raceId) } },
        { new: true }
    ).lean();
}

/** Tambah saldo (membuat akun kalau belum ada). */
async function add(userId, amount) {
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            return await FunEconomy.findOneAndUpdate(
                { userId },
                { $inc: { cash: amount } },
                { new: true, upsert: true, setDefaultsOnInsert: true }
            ).lean();
        } catch (error) {
            if (error?.code !== DUPLICATE_KEY || attempt === 1) throw error;
        }
    }
}

/** Kredit pemenang lottery sekali per hari, termasuk bila proses mengulang setelah restart. */
async function addLotteryPayout(userId, day, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    await ensureAccount(userId);
    return FunEconomy.findOneAndUpdate(
        { userId, lotteryPayoutDays: { $ne: day } },
        { $inc: { cash: amount }, $addToSet: { lotteryPayoutDays: day } },
        { new: true }
    ).lean();
}

/** Kredit hasil blackjack sekali per game; gameId tetap sama selama pemulihan berlangsung. */
async function addBlackjackPayout(userId, gameId, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    await ensureAccount(userId);
    return FunEconomy.findOneAndUpdate(
        { userId, lastBlackjackPayoutId: { $ne: String(gameId) } },
        { $inc: { cash: amount }, $set: { lastBlackjackPayoutId: String(gameId) } },
        { new: true }
    ).lean();
}

/** Credit a mines cash-out exactly once if processing is resumed after a restart. */
async function addMinesPayout(userId, gameId, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    await ensureAccount(userId);
    return FunEconomy.findOneAndUpdate(
        { userId, lastMinesPayoutId: { $ne: String(gameId) } },
        { $inc: { cash: amount }, $set: { lastMinesPayoutId: String(gameId) } },
        { new: true }
    ).lean();
}

/** Deduct a HighLow bet exactly once, including when the game is resumed after a restart. */
async function deductHighLowBet(userId, gameId, amount) {
    if (isOwner(userId)) return true;
    await ensureAccount(userId);
    const marker = String(gameId);
    const updated = await FunEconomy.findOneAndUpdate(
        { userId, cash: { $gte: amount }, lastHighLowBetId: { $ne: marker } },
        { $inc: { cash: -amount }, $set: { lastHighLowBetId: marker } },
        { new: true }
    ).select('_id').lean();
    if (updated) return true;

    const existing = await FunEconomy.findOne({ userId }).select('lastHighLowBetId').lean();
    return existing?.lastHighLowBetId === marker;
}

/** Credit a HighLow cash-out exactly once if processing is resumed after a restart. */
async function addHighLowPayout(userId, gameId, amount) {
    if (isOwner(userId)) return ownerSnapshot(userId);
    await ensureAccount(userId);
    return FunEconomy.findOneAndUpdate(
        { userId, lastHighLowPayoutId: { $ne: String(gameId) } },
        { $inc: { cash: amount }, $set: { lastHighLowPayoutId: String(gameId) } },
        { new: true }
    ).lean();
}

/**
 * Klaim daily. `today` = nomor hari (sudah disesuaikan zona waktu).
 * `amountForStreak(streak)` menentukan hadiah.
 */
async function claimDaily(userId, today, amountForStreak) {
    const existing = await FunEconomy.findOne({ userId }).lean();
    const last = existing?.lastDailyDay ?? -1;
    if (last >= today) return { claimed: false };

    const streak = last === today - 1 ? (existing.dailyStreak || 0) + 1 : 1;
    const amount = amountForStreak(streak);

    await ensureAccount(userId);
    // Filter lastDailyDay < today menjamin tidak bisa klaim dua kali walau command dispam.
    const updated = await FunEconomy.findOneAndUpdate(
        { userId, lastDailyDay: { $lt: today } },
        { $inc: { cash: amount }, $set: { lastDailyDay: today, dailyStreak: streak } },
        { new: true }
    ).lean();

    if (!updated) return { claimed: false };
    return { claimed: true, amount, streak, cash: updated.cash };
}

async function getLastDailyDay(userId) {
    const doc = await FunEconomy.findOne({ userId }).select('lastDailyDay').lean();
    return doc?.lastDailyDay ?? -1;
}

async function top(limit = 10) {
    return FunEconomy.find({ cash: { $gt: 0 } }).sort({ cash: -1 }).limit(limit).lean();
}

module.exports = {
    getCash, getBetBalance, deductBet, addGamePayout, resetCash, isOwner, settleBet, deduct, deductMinesBet, add, addLotteryPayout, addBlackjackPayout, addMinesPayout,
    deductHighLowBet, addHighLowPayout, deductSnailBet, addSnailPayout, deductRacePrize, refundRacePrize, addRacePayout, deductRaceEntry, refundRaceEntry,
    claimDaily, getLastDailyDay, top, ensureAccount
};
