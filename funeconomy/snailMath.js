const crypto = require('node:crypto');
const cfg = require('./config');

const MIN_STEPS = 4;
const MAX_STEPS = 20;
const DEFAULT_STEPS = 10;
const CELLS_PER_ROW = 5;
const RTP_NUMERATOR = Math.round(cfg.SNAIL_RTP * 100);
// Hewan pemangsa siput. Dipilih acak saat siput dimakan.
const PREDATORS = [
    { key: 'chicken', emoji: '🐔', label: 'a chicken' },
    { key: 'eagle', emoji: '🦅', label: 'an eagle' },
    { key: 'wolf', emoji: '🐺', label: 'a wolf' }
];
const FLOWERS = ['🌷', '🌹', '🌸', '🌺', '🌻', '🌼', '💐', '🪻'];

/** Peluang gagal tiap tanam: 2 / jumlah langkah (4 langkah = 50%, 10 = 20%, 20 = 10%). */
function failChance(steps) {
    return 2 / steps;
}

function isValidSteps(steps) {
    return Number.isInteger(steps) && steps >= MIN_STEPS && steps <= MAX_STEPS;
}

/** "10" -> 10, kosong -> default. Return { steps } atau { error }. */
function parseSteps(token) {
    if (token === undefined) return { steps: DEFAULT_STEPS };
    if (!/^\d{1,3}$/.test(token)) return { error: `snail garden steps must be between ${MIN_STEPS} and ${MAX_STEPS}.` };
    const steps = Number(token);
    if (!isValidSteps(steps)) return { error: `snail garden steps must be between ${MIN_STEPS} and ${MAX_STEPS}.` };
    return { steps };
}

/**
 * Cash out setelah `plants` tanam berhasil = bet * RTP / (peluang selamat)^plants, dibulatkan ke bawah.
 * Peluang selamat = (steps - 2) / steps, dihitung dengan BigInt supaya pembulatannya tepat.
 */
function payoutFor(bet, steps, plants) {
    if (!Number.isSafeInteger(bet) || bet < 1 || !isValidSteps(steps)) return null;
    if (!Number.isInteger(plants) || plants < 1 || plants > steps) return null;
    const numerator = BigInt(bet) * BigInt(RTP_NUMERATOR) * (BigInt(steps) ** BigInt(plants));
    const denominator = 100n * (BigInt(steps - 2) ** BigInt(plants));
    const payout = numerator / denominator;
    return payout <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(payout) : null;
}

/** Pengali yang ditampilkan (mis. 1.88x). Hadiah sebenarnya dihitung dari payoutFor. */
function multiplierFor(steps, plants) {
    if (!isValidSteps(steps) || !Number.isInteger(plants) || plants < 0 || plants > steps) return null;
    return plants === 0 ? 0 : (cfg.SNAIL_RTP * (steps / (steps - 2)) ** plants);
}

/** Sekali tanam: true = bunga tumbuh, false = siput dimakan ayam. */
function plantSucceeds(steps) {
    return crypto.randomInt(steps) >= 2;
}

/** Data pemangsa dari kuncinya (game lama tanpa data pemangsa dianggap ayam). */
function predatorOf(key) {
    return PREDATORS.find((p) => p.key === key) || PREDATORS[0];
}

function randomPredator() {
    return PREDATORS[crypto.randomInt(PREDATORS.length)].key;
}

function randomFlower() {
    return FLOWERS[crypto.randomInt(FLOWERS.length)];
}

module.exports = {
    MIN_STEPS, MAX_STEPS, DEFAULT_STEPS, CELLS_PER_ROW, FLOWERS, PREDATORS,
    failChance, isValidSteps, parseSteps, payoutFor, multiplierFor, plantSucceeds, randomFlower, predatorOf, randomPredator
};
