const crypto = require('node:crypto');

const MIN_PLAYERS = 5;
const MAX_PLAYERS = 20;
const LOBBY_MS = 3 * 60 * 1000; // 3 menit untuk mengumpulkan pemain
const COUNTDOWN_MS = 20 * 1000; // setelah pemain cukup, balapan mulai 20 detik kemudian (biar yang lain sempat ikut)
const MIN_PRIZE = 100;
const MAX_WINNERS = 3;
const PLACE_EMOJI = ['🥇', '🥈', '🥉'];

// Pembagian hadiah (persen) menurut jumlah pemenang.
const SPLITS = { 1: [100], 2: [60, 40], 3: [50, 30, 20] };

const SUFFIX = { k: 1e3, m: 1e6, b: 1e9 };

/** "1b" = 1.000.000.000, "500k", "2.5m", "1,000,000", "all". Return null kalau bukan angka valid. */
function parsePrize(token, balance) {
    const t = String(token).toLowerCase().replace(/,/g, '');
    if (t === 'all') return balance;
    const match = /^(\d+(?:\.\d+)?)([kmb])?$/.exec(t);
    if (!match) return null;
    const value = Math.round(Number(match[1]) * (match[2] ? SUFFIX[match[2]] : 1));
    return Number.isSafeInteger(value) ? value : null;
}

/** Bagi total hadiah ke pemenang; sisa pembulatan masuk ke juara 1. */
function splitPrize(prize, winners) {
    const percents = SPLITS[winners] || SPLITS[1];
    const parts = percents.map((p) => Math.floor((prize * p) / 100));
    parts[0] += prize - parts.reduce((sum, v) => sum + v, 0);
    return parts;
}

/** Acak urutan array (Fisher-Yates dengan crypto). */
function shuffle(list) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/**
 * Simulasikan Thin Ice: semua pemain berdiri di es, tiap putaran es retak dan beberapa pemain jatuh (acak, semua
 * pemain sama peluangnya) sampai tersisa satu. Juara 1 = yang terakhir bertahan, juara 2 = yang jatuh tepat sebelumnya, dst.
 * Return { frames, order }: frames = [{ alive: [userId], fell: [userId jatuh di putaran ini] }] (frame pertama = semua masih hidup),
 * order = userId urut juara 1, 2, 3, ...
 */
function simulate(players) {
    let alive = [...players];
    const frames = [{ alive: [...alive], fell: [] }];
    const eliminated = []; // urutan jatuh, yang pertama jatuh di depan
    while (alive.length > 1) {
        const wanted = Math.round(alive.length * (0.2 + crypto.randomInt(21) / 100)); // 20-40% dari yang tersisa
        const count = Math.min(alive.length - 1, Math.max(1, wanted));
        const fell = shuffle(alive).slice(0, count);
        alive = alive.filter((id) => !fell.includes(id));
        eliminated.push(...fell);
        frames.push({ alive: [...alive], fell });
    }
    return { frames, order: [...alive, ...eliminated.reverse()] };
}

module.exports = {
    MIN_PLAYERS, MAX_PLAYERS, LOBBY_MS, COUNTDOWN_MS, MIN_PRIZE, MAX_WINNERS, PLACE_EMOJI,
    parsePrize, splitPrize, simulate
};
