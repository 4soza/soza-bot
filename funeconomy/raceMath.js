const crypto = require('node:crypto');

const MIN_PLAYERS = 5;
const MAX_PLAYERS = 20;
const LOBBY_MS = 3 * 60 * 1000; // 3 menit untuk mengumpulkan pemain
const COUNTDOWN_MS = 20 * 1000; // setelah pemain cukup, balapan mulai 20 detik kemudian (biar yang lain sempat ikut)
const MIN_PRIZE = 100;
const MAX_WINNERS = 3;
const PLACE_EMOJI = ['🥇', '🥈', '🥉'];

// Pembagian hadiah (persen) menurut jumlah pemenang.
// Batas biaya masuk sprace (juga batas `all`) kalau channel belum diatur lewat /racelimit.
const DEFAULT_PAID_LIMIT = 500_000_000;
const TRACK = 12; // panjang lintasan balapan (petak)
// 20 hewan (sama dengan jumlah pemain maksimal, jadi tidak ada yang kembar). key = nama emoji kustom `race_<key>`
// (gambar di assets/emoji/race_<key>.png, menghadap kanan); emoji = cadangan kalau emoji kustom belum tersedia.
const ANIMALS = [
    ['horse', '🐎'], ['rabbit', '🐇'], ['turtle', '🐢'], ['duck', '🦆'], ['dog', '🐕'], ['cat', '🐈'], ['pig', '🐖'],
    ['fox', '🦊'], ['sheep', '🐑'], ['kangaroo', '🦘'], ['squirrel', '🐿️'], ['deer', '🦌'], ['rooster', '🐓'], ['cow', '🐄'],
    ['elephant', '🐘'], ['giraffe', '🦒'], ['panda', '🐼'], ['lion', '🦁'], ['monkey', '🐒'], ['crocodile', '🐊']
].map(([key, emoji]) => ({ key, emoji }));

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

/** Acak urutan 20 hewan untuk satu balapan. Hasilnya tetap sama selama balapan itu berjalan (lobby, animasi, hasil), tapi beda tiap balapan. */
const animalOrder = (raceId) => {
    let h = 2166136261;
    for (const ch of String(raceId)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; // FNV-1a seluruh id
    const rand = () => { // mulberry32
        h = (h + 0x6D2B79F5) >>> 0;
        let t = h;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const order = ANIMALS.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
};

/** Hewan pemain ke-`index`: acak tiap balapan, dan 20 pemain pertama selalu dapat hewan yang berbeda. running = versi bergerak (GIF) yang dipakai selama balapan; lobby dan hasil akhir memakai yang diam. */
const animalFor = (raceId, index, running = false) => {
    const animal = ANIMALS[animalOrder(raceId)[index % ANIMALS.length]];
    const custom = require('./customEmoji');
    return (running && custom.get(`race_${animal.key}_run`)) || custom.get(`race_${animal.key}`) || animal.emoji;
};

/**
 * Simulasikan balapan (srace): tiap putaran tiap pelari maju 0-3 petak (acak, semua sama peluangnya) sampai ada
 * `winners` pelari yang finis. Return { frames, order }: frames = posisi semua pelari tiap putaran, order = userId urut juara.
 */
/**
 * Langkah satu hewan pada satu giliran. Kebanyakan 1-2 petak (jarang 0 atau 3), lalu yang jauh tertinggal diberi dorongan
 * kecil dan yang jauh di depan diperlambat sedikit, supaya hewan-hewan tetap berdekatan dan balapan terasa sengit.
 * Berlaku sama untuk semua hewan, jadi peluang menang tetap adil.
 */
function raceStep(position, lead, avg) {
    const r = crypto.randomInt(100);
    let step = r < 8 ? 0 : r < 48 ? 1 : r < 92 ? 2 : 3;
    if (lead - position >= 3) step = Math.max(step, 2) + (crypto.randomInt(100) < 35 ? 1 : 0);
    else if (lead - position >= 2 && step < 2) step += 1;
    if (position === lead && lead - avg >= 1.5) step = Math.min(step, 1);
    return step;
}

function simulateRace(players, winners) {
    const pos = players.map(() => 0);
    const finishTick = players.map(() => null);
    const overshoot = players.map(() => 0);
    const tie = players.map(() => crypto.randomInt(1_000_000));
    const frames = [pos.map(() => 0)];
    let tick = 0;
    let finished = 0;
    while (finished < winners && tick < 100) {
        tick += 1;
        const lead = Math.max(...pos);
        const avg = pos.reduce((a, b) => a + b, 0) / pos.length;
        for (let i = 0; i < players.length; i += 1) {
            if (finishTick[i] !== null) continue;
            pos[i] += raceStep(pos[i], lead, avg);
            if (pos[i] >= TRACK) {
                overshoot[i] = pos[i] - TRACK;
                pos[i] = TRACK;
                finishTick[i] = tick;
                finished += 1;
            }
        }
        frames.push([...pos]);
    }
    const idx = players.map((_, i) => i).sort((a, b) => {
        const fa = finishTick[a];
        const fb = finishTick[b];
        if (fa !== null && fb !== null) return fa - fb || overshoot[b] - overshoot[a] || tie[a] - tie[b];
        if (fa !== null) return -1;
        if (fb !== null) return 1;
        return pos[b] - pos[a] || tie[a] - tie[b];
    });
    return { frames, order: idx.map((i) => players[i]) };
}

module.exports = {
    DEFAULT_PAID_LIMIT, MIN_PLAYERS, MAX_PLAYERS, LOBBY_MS, COUNTDOWN_MS, MIN_PRIZE, MAX_WINNERS, PLACE_EMOJI, TRACK,
    parsePrize, splitPrize, simulate, simulateRace, animalFor, ANIMALS
};
