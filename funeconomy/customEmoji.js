/*
 * Emoji kustom bot (rarity, cincin, weapon shard, crate, lootbox). Gambarnya ada di assets/emoji/*.png.
 * Saat bot siap, semuanya diunggah otomatis sebagai Application Emoji (kalau belum ada), lalu dipakai di
 * seluruh teks economy. Kalau gagal diunggah, otomatis kembali ke emoji Unicode bawaan.
 */
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'assets', 'emoji');
// key = nama emoji di Discord = nama file di assets/emoji (png, atau gif kalau animated).
// fallback = emoji Unicode kalau emoji kustom belum tersedia.
const DEFS = {
    common: { fallback: '⚪' },
    uncommon: { fallback: '🟢' },
    rare: { fallback: '🔵' },
    epic: { fallback: '🟣' },
    mythic: { fallback: '🔴' },
    legendary: { animated: true, fallback: '🟠' },
    fabled: { animated: true, fallback: '🟡' },
    gem: { animated: true, fallback: '💎' },
    special: { fallback: '🌈' },
    hidden: { animated: true, fallback: '⚫' },
    bot: { animated: true, fallback: '🤖' },
    cring: { fallback: '⚪💍' },
    uring: { fallback: '🟢💍' },
    rring: { fallback: '🔵💍' },
    ering: { fallback: '🟣💍' },
    mring: { fallback: '🔴💍' },
    lring: { animated: true, fallback: '🟠💍' },
    fring: { animated: true, fallback: '🟡💍' },
    shard: { fallback: '🧩' },
    essence: { animated: true, fallback: '✨' },
    // Snail Garden: gambar dibalik (hadap kanan). Siput hadap kanan di baris genap, hewan pemangsa hadap kanan di baris ganjil.
    snail_r: { fallback: '🐌' },
    rooster_r: { fallback: '🐓' },
    wolf_r: { fallback: '🐺' },
    eagle_r: { fallback: '🦅' },
    unknown: { fallback: '❓' }, // tanda tanya hitam untuk hewan yang belum didapat di zoo
    // lootbox: lb1 diam, lb2 bergerak, lb3 terbuka. crate senjata: cr1 diam, cr2 bergerak, cr3 terbuka.
    lb1: { fallback: '📦' },
    lb2: { animated: true, fallback: '📦' },
    lb3: { animated: true, fallback: '🎁' },
    cr1: { fallback: '📦' },
    cr2: { animated: true, fallback: '📦' },
    cr3: { animated: true, fallback: '📦' },
    // boss: tiket untuk melawan boss, crate boss (diam, bergetar, terbuka)
    boss_shock: { fallback: '😱' },
    boss_accept: { fallback: '👍' },
    race_trophy: { fallback: '🏆' },
    boss_time: { fallback: '⏳' },
    boss_fighters: { fallback: '⚔️' },
    boss_defeated: { fallback: '💀' },
    boss_victory: { fallback: '🎉' },
    boss_ran: { fallback: '💨' },
    boss_stats: { fallback: '📊' },
    boss_ticket: { fallback: '🎟️' },
    boss_ticket_used: { fallback: '▫️' },
    boss_crate: { fallback: '📦' },
    boss_crate_shake: { animated: true, fallback: '📦' },
    boss_crate_open: { animated: true, fallback: '📦' }
};

// Ikon senjata (w_<nama>) dan passive (p_<nama>), nama = nama class di funeconomy/battle/weapons|passives.
// Tanpa fallback di sini: emoji Unicode bawaan tiap senjata/passive tetap dipakai kalau emoji kustom belum ada.
const WEAPON_NAMES = ['ArcaneScepter', 'StaffOfCorruption', 'Bow', 'CelebrationRune', 'CullingScythe', 'EnergyStaff', 'FlameStaff',
    'FoulFish', 'GlacialAxe', 'Greatsword', 'HealStaff', 'LeechScythe', 'LuckRune', 'Orb', 'PoisonDagger', 'PurityStaff',
    'ResurrectionStaff', 'Rune', 'Shield', 'Edge', 'SpiritStaff', 'VampiricStaff', 'VanguardsBanner',
    // senjata baru (khusus bot ini)
    'ConduitClaw', 'Crossbow', 'DruidStaff', 'EyeStaff', 'FrostStaff', 'BriarHeartStaff', 'ArbitersEdge'];
const PASSIVE_NAMES = ['Absolve', 'Critical', 'Discharge', 'Energize', 'Enrage', 'HealthPoint', 'Kamikaze', 'Knowledge',
    'Lifesteal', 'Magic', 'MagicResist', 'Manatap', 'PhysicalResist', 'Regeneration', 'Sacrifice', 'Safeguard', 'Snail',
    'Sprout', 'Strength', 'Thorns', 'WeaponPoint',
    // passive baru (khusus bot ini)
    'DoubleStrike', 'Execute', 'Adaptation', 'Ferocity', 'Sharpness', 'GiantSlayer', 'FrostArmor', 'LivingHive', 'Resonance'];
for (const name of WEAPON_NAMES) DEFS[`w_${name.toLowerCase()}`] = { fallback: '' };
for (const name of PASSIVE_NAMES) DEFS[`p_${name.toLowerCase()}`] = { fallback: '' };
// Versi berbingkai warna rarity: w_<nama>_<rank> dan p_<nama>_<rank> (urutan sama dengan WeaponInterface.ranks).
const GEAR_RANKS = ['common', 'uncommon', 'rare', 'epic', 'mythical', 'legendary', 'fabled'];
for (const name of WEAPON_NAMES) for (const rank of GEAR_RANKS) DEFS[`w_${name.toLowerCase()}_${rank}`] = { fallback: '' };
for (const name of PASSIVE_NAMES) for (const rank of GEAR_RANKS) DEFS[`p_${name.toLowerCase()}_${rank}`] = { fallback: '' };
// Robot HuntBot per rarity: <huruf rank>hb (chb, uhb, rhb, ehb, mhb, lhb, fhb); legendary dan fabled animasi.
const ROBOT_KEYS = { common: 'chb', uncommon: 'uhb', rare: 'rhb', epic: 'ehb', mythic: 'mhb', legendary: 'lhb', fabled: 'fhb' };
for (const [rank, key] of Object.entries(ROBOT_KEYS)) DEFS[key] = { fallback: '🤖', animated: rank === 'legendary' || rank === 'fabled' };
// Emoji hewan baru per rarity (key hewan = nama file); semuanya animasi.
const ANIMAL_EMOJI = {
    gspider: '🕷️', gshrimp: '🦐', gpanda: '🐼', gfish: '🐟', gcamel: '🐫',
    lsquid: '🦑', lowl: '🦉', llion: '🦁', lfox: '🦊', ldeer: '🦌',
    fwolf: '🐺', fgorilla: '🦍', ffrog: '🐸', feagle: '🦅', fboar: '🐗',
    // hewan lama yang dulu memakai emoji biasa
    leopard: '🐆', bison: '🦬', mammoth: '🦣', swan: '🦢',
    peacock: '🦚', parrot: '🦜', flamingo: '🦩', dolphin: '🐬',
    elderdragon: '🐲', scorpion: '🦂', bat: '🦇', otter: '🦦',
    // hewan hidden dan bot (buatan sendiri)
    sloth: '🦥', hedgehog: '🦔', beaver: '🦫', skunk: '🦨', kangaroo: '🦘', bsloth: '🦥', blobster: '🦞', bhedgehog: '🦔', bgiraffe: '🦒', btrex: '🦖',
    // hewan special (buatan sendiri)
    sjelly: '🪼', shamster: '🐹', skoala: '🐨', sraccoon: '🦝', sseal: '🦭', rudolph: '🦌', polarbear: '🐻‍❄️', snowman: '⛄', gingerbread: '🍪', walrus: '🦭', yeti: '❄️', schameleon: '🦎', shippo: '🦛', salpaca: '🦙'
};
// Hewan lama: nama emoji/file memakai huruf depan rarity (l/g/f), key hewannya tetap.
const OLD_PREFIX = { rudolph: '2026dec_', polarbear: '2026dec_', snowman: '2026dec_', gingerbread: '2026dec_', walrus: '2026dec_', yeti: '2026dec_',
     leopard: 'l', bison: 'l', mammoth: 'l', swan: 'l', peacock: 'g', parrot: 'g', flamingo: 'g', dolphin: 'g',
    elderdragon: 'f', scorpion: 'f', bat: 'f', otter: 'f' };
const emojiName = (animalKey) => (OLD_PREFIX[animalKey] ? `${OLD_PREFIX[animalKey]}${animalKey}` : animalKey);
for (const [key, fallback] of Object.entries(ANIMAL_EMOJI)) DEFS[emojiName(key)] = { animated: true, fallback };
// Ikon stat: HP, STR, PR, WP, MAG, MR (tampil di dex, weapon, dan battle).
DEFS.stat_hp = { fallback: '❤️' }; DEFS.stat_str = { fallback: '🗡️' }; DEFS.stat_pr = { fallback: '🛡️' };
DEFS.stat_wp = { fallback: '💠' }; DEFS.stat_mag = { fallback: '🔮' }; DEFS.stat_mr = { fallback: '🌀' };
// Ikon tombol/UI (PNG statis): halaman, cari, reroll, gembok.
DEFS.nav_first = { fallback: '⏪' }; DEFS.nav_prev = { fallback: '◀️' }; DEFS.nav_next = { fallback: '▶️' }; DEFS.nav_last = { fallback: '⏩' };
DEFS.search = { fallback: '🔍' }; DEFS.reroll = { fallback: '🔄' }; DEFS.rerollchanges = { fallback: '🔨' }; DEFS.rerollattempts = { fallback: '🔄' };
DEFS.star_off = { fallback: '⭐' }; DEFS.star_on = { fallback: '⭐' };
DEFS.blank_box = { fallback: '⬜' }; DEFS.check = { fallback: '✅' }; DEFS.cross = { fallback: '❎' };
DEFS.gear = { fallback: '⚙️' };
DEFS.afk = { fallback: '💤' }; // ikon AFK (assets/emoji/afk.png)
DEFS.stacklimit = { fallback: '📋' }; // ikon baris Stack Limit di deskripsi buff (assets/emoji/stacklimit.png)
DEFS.attmag = { fallback: '⚔️' }; // ikon stat gabungan STR/MAG: "highest/lowest offense stat" (assets/emoji/attmag.png)
DEFS.shield = { fallback: '🛡️' }; // ikon baris Defense Buff di deskripsi buff (assets/emoji/shield.png)
DEFS.lock = { fallback: '🔒' }; DEFS.unlock = { fallback: '🔓' };
DEFS.floot = { animated: true, fallback: '🎁' }; // fabled lootbox (diam)
DEFS.floot2 = { animated: true, fallback: '🎁' }; // fabled lootbox bergetar
DEFS.floot3 = { animated: true, fallback: '🎁' }; // fabled lootbox terbuka
// Ikon buff/debuff di samping nama hewan (b_<nama>), key = id buff di funeconomy/battle/buffs.
const BUFF_KEYS = { 1: 'b_taunt', 2: 'b_poison', 3: 'b_flame', 4: 'b_defenseup', 5: 'b_freeze', 6: 'b_attackup',
    7: 'b_attackupplus', 8: 'b_attackupplusplus', 9: 'b_mortality', 10: 'b_celebration', 11: 'b_leech', 12: 'b_stinky', 13: 'frostbite', 14: 'exposed', 15: 'heavyarrow', 16: 'sacredward', 17: 'stoneskin', 18: 'spellskin', 19: 'pest', 20: 'thorntether', 21: 'sin', 22: 'virtue' };
for (const key of Object.values(BUFF_KEYS)) DEFS[key] = { fallback: '' };
// Gem buff (cgem1..fgem4): huruf = rarity (c u r e m l f), angka = bentuk (1 permata, 2 lingkaran, 3 hati, 4 bintang).
const GEM_LETTERS = ['c', 'u', 'r', 'e', 'm', 'l', 'f'];
for (const letter of GEM_LETTERS) {
    for (let shape = 1; shape <= 4; shape += 1) DEFS[`${letter}gem${shape}`] = { fallback: '', animated: letter === 'l' || letter === 'f' };
}
// Tipe gem di zoo/gems.js -> bentuk emoji.
const GEM_SHAPES = { Hunting: 1, Empowering: 2, Lucky: 3, Special: 4 };

// Ikon weapon tanpa bingkai untuk inventory (assets/emoji/wi_<nama>.png). Opsional: kalau tidak ada, inventory memakai ikon w_ yang berbingkai.
try {
    for (const file of fs.readdirSync(DIR)) {
        const match = /^(wi_[a-z0-9]+)\.png$/.exec(file);
        if (match) DEFS[match[1]] = { fallback: '' };
    }
} catch { /* tanpa folder assets */ }

// Weapon boss: assets/emoji/b<huruf rarity><nama>.png (c,u,r,e,m,l,f), mis. brshield = boss rare shield.
const BOSS_LETTERS = ['c', 'u', 'r', 'e', 'm', 'l', 'f'];
const BOSS_KEYS = new Set();
try {
    for (const file of fs.readdirSync(DIR)) {
        const match = /^(b[curemlf])([a-z]+)\.png$/.exec(file);
        if (match && !file.startsWith('boss_')) { DEFS[`${match[1]}${match[2]}`] = { fallback: '' }; BOSS_KEYS.add(match[2]); }
    }
} catch { /* tanpa folder assets */ }

// Hewan balapan (srace / sprace): race_<hewan>, emoji Unicode sebagai cadangan.
// `_run` = GIF yang dipakai saat balapan berjalan (kaki bergerak); yang diam dipakai di lobby dan hasil akhir.
for (const animal of require('./raceMath').ANIMALS) {
    DEFS[`race_${animal.key}`] = { fallback: animal.emoji };
    DEFS[`race_${animal.key}_run`] = { animated: true, fallback: '' };
}

const live = new Map(); // key -> '<:nama:id>'

const get = (key) => live.get(key) ?? DEFS[key]?.fallback ?? '';
/** Emoji kustom senjata ('w') atau passive ('p') untuk class tertentu; null kalau belum tersedia. */
// Nama class di dalam file kadang beda dari nama file (PStaff, Snail untuk Knowledge, dst.), jadi dicari lewat id.
const GEAR_BY_ID = { w: new Map(), p: new Map() };
for (const [kind, dir] of [['w', 'weapons'], ['p', 'passives']]) {
    const folder = path.join(__dirname, 'battle', dir);
    try {
        for (const file of fs.readdirSync(folder)) {
            if (!file.endsWith('.js')) continue;
            const id = /this\.id\s*=\s*(\d+)/.exec(fs.readFileSync(path.join(folder, file), 'utf8'))?.[1];
            if (id) GEAR_BY_ID[kind].set(Number(id), file.slice(0, -3).toLowerCase());
        }
    } catch { /* tanpa folder: pakai nama class saja */ }
}
const gear = (kind, className, id) => {
    const byId = id != null ? GEAR_BY_ID[kind === 'wi' ? 'w' : kind]?.get(Number(id)) : null; // wi_ = ikon inventory, id sama dengan weapon
    return live.get(`${kind}_${byId || String(className).toLowerCase()}`) || null;
};
/** 7 emoji senjata/passive berbingkai menurut rarity (indeks = rank); null kalau belum lengkap, pakai gear() biasa. */
const gearTiers = (kind, className, id) => {
    const byId = id != null ? GEAR_BY_ID[kind]?.get(Number(id)) : null;
    const base = `${kind}_${byId || String(className).toLowerCase()}`;
    const list = GEAR_RANKS.map((rank) => live.get(`${base}_${rank}`));
    return list.every(Boolean) ? list : null;
};
/** 7 emoji weapon boss (b<huruf><nama>) menurut rank; null kalau belum lengkap. */
const bossTiers = (key) => {
    const list = BOSS_LETTERS.map((letter) => live.get(`b${letter}${key}`));
    return list.every(Boolean) ? list : null;
};
/** Emoji kustom buff menurut id buff; null kalau belum tersedia. */
const buff = (id) => live.get(BUFF_KEYS[id]) || null;
const floot = () => get('floot');
const flootShake = () => get('floot2');
const flootOpen = () => get('floot3');
const robot = (rank) => get(ROBOT_KEYS[rank]);
const shard = () => get('shard');
const essence = () => get('essence');
const unknown = () => get('unknown');
const crate = () => get('cr1');
const crateShake = () => get('cr2');
const crateOpen = () => get('cr3');
const bossShock = () => get('boss_shock');
const bossTime = () => get('boss_time');
const bossFighters = () => get('boss_fighters');
const bossAccept = () => get('boss_accept');
const raceTrophy = () => get('race_trophy');
const bossDefeated = () => get('boss_defeated');
const bossVictory = () => get('boss_victory');
const bossRan = () => get('boss_ran');
const bossStats = () => get('boss_stats');
const bossTicket = () => get('boss_ticket');
const bossTicketUsed = () => get('boss_ticket_used');
const bossCrate = () => get('boss_crate');
const bossCrateShake = () => get('boss_crate_shake');
const bossCrateOpen = () => get('boss_crate_open');
const lootbox = () => get('lb1');
const lootboxShake = () => get('lb2');
const lootboxOpen = () => get('lb3');

// Rank hewan (zoo/data.js RANKS) dan rank senjata (WeaponInterface.ranks) -> key emoji.
const ZOO_RANKS = {
    common: 'common', uncommon: 'uncommon', rare: 'rare', epic: 'epic',
    mythical: 'mythic', gem: 'gem', legendary: 'legendary', fabled: 'fabled', special: 'special', hidden: 'hidden', bot: 'bot'
};
const WEAPON_RANKS = {
    Common: 'common', Uncommon: 'uncommon', Rare: 'rare', Epic: 'epic',
    Mythical: 'mythic', Legendary: 'legendary', Fabled: 'fabled'
};
// Cincin (shop/ringShop.js RINGS): id -> key emoji.
const RINGS = { 1: 'cring', 2: 'uring', 3: 'rring', 4: 'ering', 5: 'mring', 6: 'lring', 7: 'fring' };

/** Pasang emoji yang tersedia ke data rank (diubah di tempat, dibaca saat dipakai). */
function apply() {
    const { RANKS } = require('./zoo/data');
    for (const [rank, key] of Object.entries(ZOO_RANKS)) if (RANKS[rank]) RANKS[rank].emoji = get(key);
    const { ranks } = require('./battle/WeaponInterface');
    for (const entry of ranks) if (WEAPON_RANKS[entry[1]]) entry[2] = get(WEAPON_RANKS[entry[1]]);
    const { GEMS } = require('./zoo/gems');
    for (const gem of Object.values(GEMS)) {
        const custom = live.get(`${gem.key.slice(0, 1)}gem${GEM_SHAPES[gem.type]}`);
        gem.emoji = custom || `${gem.icon}${RANKS[gem.rank].emoji}`;
    }
    const { ANIMALS } = require('./zoo/data');
    for (const [key, fallback] of Object.entries(ANIMAL_EMOJI)) {
        if (!ANIMALS[key]) continue;
        const emoji = live.get(emojiName(key)) || fallback;
        ANIMALS[key].uni = emoji;
        ANIMALS[key].value = emoji;
    }
    const ringShop = require('./shop/ringShop');
    for (const [id, key] of Object.entries(RINGS)) if (ringShop.RINGS[id]) ringShop.RINGS[id].emoji = get(key);
}

/** Unggah emoji yang belum ada lalu pakai. Tidak pernah melempar error: yang gagal tetap pakai Unicode. */
async function sync(client) {
    const store = client?.application?.emojis;
    if (!store?.fetch || !store?.create) {
        console.warn('[FUNECONOMY] Application emoji tidak tersedia, memakai emoji Unicode.');
        return 0;
    }
    let existing;
    try {
        existing = await store.fetch();
    } catch (error) {
        console.warn(`[FUNECONOMY] Gagal membaca application emoji: ${error.message}`);
        return 0;
    }
    for (const key of Object.keys(DEFS)) {
        const animated = !!DEFS[key].animated;
        const name = key;
        try {
            let emoji = existing.find((e) => e.name === name);
            if (!emoji) {
                // Emoji weapon/passive berbingkai rarity diunggah lewat `suploadgear` (tanpa file di assets): lewati diam-diam.
                const file = path.join(DIR, `${key}.${animated ? 'gif' : 'png'}`);
                if (!fs.existsSync(file)) continue;
                emoji = await store.create({ attachment: fs.readFileSync(file), name });
            }
            live.set(key, `<${animated ? 'a' : ''}:${name}:${emoji.id}>`);
        } catch (error) {
            console.warn(`[FUNECONOMY] Emoji ${name} gagal dipakai (${error.message}), memakai Unicode.`);
        }
    }
    apply();
    return live.size;
}

/** Emoji (unicode atau <:nama:id>) -> objek emoji untuk tombol Discord. */
function button(text) {
    const m = /^<(a?):(\w+):(\d+)>$/.exec(String(text || ''));
    return m ? { id: m[3], name: m[2], animated: !!m[1] } : { name: text };
}

/** Untuk tes: hapus semua emoji kustom dan kembalikan ke Unicode. */
function reset() { live.clear(); apply(); }

/** id emoji kustom dari teks `<:nama:id>` (atau null untuk emoji Unicode). */
const customId = (text) => /^<a?:\w+:(\d+)>$/.exec(String(text || ''))?.[1] || null;

module.exports = { DEFS, get, gear, gearTiers, bossTiers, buff, robot, floot, flootShake, flootOpen, shard, essence, unknown, crate, crateShake, crateOpen, bossShock, bossAccept, raceTrophy, bossTime, bossFighters, bossDefeated, bossVictory, bossRan, bossStats, bossTicket, bossTicketUsed, bossCrate, bossCrateShake, bossCrateOpen, lootbox, lootboxShake, lootboxOpen, apply, sync, reset, customId, button };
