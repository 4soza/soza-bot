/*
 * Thin Ice, game ramai-ramai (command: sice). Satu orang jadi sponsor dan memasang total hadiah (mis. 1b) dengan 1-3 pemenang.
 * Hadiah langsung dipotong dari saldo sponsor. Pemain lain menekan tombol Join. Minimal 5 pemain; kalau dalam
 * 3 menit belum cukup, game kadaluarsa (embed abu-abu) dan hadiah dikembalikan ke sponsor. Setelah 5 pemain
 * terkumpul, game mulai 20 detik kemudian (atau langsung kalau sudah penuh, 20 pemain). Es retak bertahap dan pemain
 * jatuh satu per satu; yang bertahan terakhir juara 1. Hadiah otomatis masuk saldo para juara. Sponsor tidak ikut main.
 * (Nama file/model masih "race" supaya tidak perlu migrasi.)
 */
const {
    ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, EmbedBuilder,
    ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags
} = require('discord.js');
const cfg = require('./config');
const cooldown = require('./cooldown');
const expiry = require('./gameExpiry');
const emojis = require('./customEmoji');
const Race = require('../models/funeconomy/race');
const Economy = require('../models/funeconomy/economy');
const Registration = require('../models/funeconomy/registration');
const { ensureRegistered } = require('./register');
const {
    MIN_PLAYERS, MAX_PLAYERS, LOBBY_MS, COUNTDOWN_MS, MIN_PRIZE, MAX_WINNERS, PLACE_EMOJI,
    parsePrize, splitPrize, simulate, simulateRace, animalFor, TRACK, DEFAULT_PAID_LIMIT
} = require('./raceMath');
const {
    fmt, displayName, send, sendTemporaryError, errorLine, acquireGambleLock, releaseGambleLock, onCooldown, sleep
} = require('./utils');

const BUTTON_PREFIX = 'frc';
const FRAME_MS = 1600; // Thin Ice
const RACE_FRAME_MS = 1200; // balapan: 1,2 detik per gambar (terlalu cepat kena batas edit pesan Discord)
const NOMENTION = { parse: [] };

const timers = new Map(); // raceId -> timeout (waktu mulai / kadaluarsa)
const animating = new Set(); // raceId yang animasinya sedang berjalan di proses ini

// Teks dan emoji tiap jenis game.
const MODES = {
    ice: {
        icon: '🧊', command: 'ice', joinLabel: 'Join Ice', joinEmoji: '⛄',
        sponsoring: 'is sponsoring Thin Ice!', expiredTitle: "'s Thin Ice expired.", cancelTitle: "'s Thin Ice was cancelled.", full: 'The ice is full!',
        enough: 'The ice cracks', empty: '*No one is on the ice yet. Press **Join Ice** to step on!*',
        done: 'The ice has settled!'
    },
    race: {
        icon: '🏁', command: 'race', joinLabel: 'Join Race', joinEmoji: '🏇',
        sponsoring: 'is sponsoring a race!', expiredTitle: "'s race expired.", cancelTitle: "'s race was cancelled.", full: 'The track is full!',
        enough: 'The race starts', empty: '*No racers yet. Press **Join Race** to enter!*',
        done: 'The race is over!'
    },
    paid: {
        icon: '💰', command: 'prace', joinLabel: 'Join', joinEmoji: '🏇',
        sponsoring: 'opened a paid race!', expiredTitle: "'s paid race expired.", cancelTitle: "'s paid race was cancelled.", full: 'The track is full!',
        enough: 'The race starts', empty: '*No racers yet.*',
        done: 'The race is over!'
    }
};
const modeOf = (race) => MODES[race.mode] || MODES.ice;
const isPaid = (race) => race.mode === 'paid';
const isRace = (race) => race.mode === 'race' || race.mode === 'paid'; // memakai animasi balapan
const potOf = (race) => (isPaid(race) ? race.entryFee * race.players.length : race.prize);
const hostWord = (race) => (isPaid(race) ? 'host' : 'sponsor');

const unix = (date) => Math.floor(new Date(date).getTime() / 1000);
const text = (content) => new TextDisplayBuilder().setContent(content);
const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const prizeLine = (race) => splitPrize(potOf(race), race.top).map((v, i) => `${PLACE_EMOJI[i]} \`${fmt(v)}\``).join('  ');
const options = (payload) => ({ ...payload, allowedMentions: NOMENTION });

/* ---------- tampilan (embed biasa, tanpa garis pembatas) ---------- */

const WIN_FOOTER = () => `-# ${emojis.bossVictory()} Prizes are automatically added to the winners' balance!`;
const botIcon = (client) => client?.user?.displayAvatarURL?.() || undefined;

function lobbyPayload(client, race, { expired = false } = {}) {
    const count = race.players.length;
    const full = count >= MAX_PLAYERS;
    const mode = modeOf(race);
    let note = null;
    let footer;
    if (expired && race.cancelled) footer = isPaid(race) ? 'Cancelled by the host. All entry fees were refunded.' : 'Cancelled by the sponsor. The prize was returned.';
    else if (expired) footer = isPaid(race)
        ? `Expired: only ${count}/${MIN_PLAYERS} players joined. All entry fees were refunded.`
        : `Expired: only ${count}/${MIN_PLAYERS} players joined. The prize was returned to the sponsor.`;
    else {
        if (full) note = `${mode.full} Starting now...`;
        else if (race.startAt) note = `Enough players! ${mode.enough} <t:${unix(race.startAt)}:R>.`;
        const ord = ['1st', '2nd', '3rd'];
        const shares = splitPrize(100, race.top).map((v, i) => `${ord[i]} (${v}%)`).join(', ');
        footer = `${count >= MIN_PLAYERS ? `Minimum ${MIN_PLAYERS} players` : `Needs ${MIN_PLAYERS} players to start`} • ${shares}`;
    }

    // Daftar pemain bernomor urutan join (yang join pertama nomor 1) + hewannya, sama seperti garis saat balapan.
    const width = String(count).length + 1;
    const racers = count
        ? race.players.map((id, i) => {
            const icon = isRace(race) ? animalFor(race._id, i) : '⛄';
            const tag = isPaid(race) && id === race.hostId ? ' (Host)' : '';
            return `\`${`${i + 1}.`.padStart(width)}\` ${icon} <@${id}>${tag}`;
        }).join('\n\n')
        : mode.empty;

    const title = expired
        ? `### ${mode.icon} **<@${race.hostId}>${race.cancelled ? mode.cancelTitle : mode.expiredTitle}**`
        : `### ${mode.icon} **<@${race.hostId}> ${mode.sponsoring}**`;
    const stats = isPaid(race)
        ? `**Entry:** \`${fmt(race.entryFee)}\`  **Pot:** \`${fmt(potOf(race))}\`  **Winners:** \`${race.top}\`  **Players:** \`${count}/${MAX_PLAYERS}\``
        : `**Prize:** \`${fmt(race.prize)}\`  **Winners:** \`${race.top}\`  **Players:** \`${count}/${MAX_PLAYERS}\``;
    const description = [title, stats, prizeLine(race), '', racers, note ? `\n${note}` : null].filter((v) => v !== null).join('\n');

    const embed = new EmbedBuilder()
        .setColor(expired ? expiry.EXPIRED_COLOR : 0x7ab8f5)
        .setDescription(description)
        .setFooter({ text: footer, iconURL: botIcon(client) });
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`${BUTTON_PREFIX}:join:${race._id}`)
            .setLabel(isPaid(race) ? `Join (${fmt(race.entryFee)})` : mode.joinLabel)
            .setEmoji(mode.joinEmoji)
            .setStyle(ButtonStyle.Success)
            .setDisabled(expired || full),
        // Start (biru) dan Cancel (merah) hanya bisa dipakai sponsor/host; mulai otomatis tetap berlaku.
        new ButtonBuilder()
            .setCustomId(`${BUTTON_PREFIX}:start:${race._id}`)
            .setLabel('Start')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(expired),
        new ButtonBuilder()
            .setCustomId(`${BUTTON_PREFIX}:cancel:${race._id}`)
            .setLabel(isPaid(race) ? 'Cancel / Leave' : 'Cancel')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(expired)
    );
    return { embeds: [embed], components: [row] };
}

// Panjang garis jalan yang tampil (lebih pendek dari TRACK; posisi balapan diskalakan), garis tebal pakai **.
const LANE_LEN = 10;
const dashes = (n) => (n > 0 ? `**${'—'.repeat(n)}**` : '');

/** Satu garis pelari: **———**🐎**——**🏁. Kalau hewan sudah sampai finish dan dia juara 1-3, medalinya muncul di samping namanya. */
function laneLine(race, index, position, medals, running = false) {
    const id = race.players[index];
    const pos = Math.min(TRACK, Math.max(0, position ?? 0));
    const medal = pos >= TRACK ? medals.get(id) : null;
    const before = pos >= TRACK ? LANE_LEN : Math.min(LANE_LEN - 1, Math.round((pos * LANE_LEN) / TRACK));
    // Nomor = urutan join (pemain yang join duluan nomor 1), dirata supaya garis tetap sejajar.
    const width = String(race.players.length).length + 1;
    const prefix = `\`${`${index + 1}.`.padStart(width)}\` `;
    return `${prefix}${dashes(before)}${animalFor(race._id, index, running)}${dashes(LANE_LEN - before)}🏁 <@${id}>${medal ? ` ${medal}` : ''}`;
}

// Baris kosong di antara garis pelari supaya tidak dempet.
const LANE_GAP = '\n\n';

const medalsOf = (race) => new Map(race.results.map((r) => [r.userId, PLACE_EMOJI[r.place - 1]]));

/** Frame balapan: satu garis per pelari, semua garis sama panjang. */
function racePayload(race, positions) {
    const medals = medalsOf(race);
    const lanes = race.players.map((_, i) => laneLine(race, i, positions[i], medals, true)).join(LANE_GAP);
    const description = [
        "### 🏇 **And they're off!**",
        `**Prize:** \`${fmt(race.prize)}\`  **Winners:** \`${race.top}\`  **Racers:** \`${race.players.length}\``,
        '',
        lanes
    ].join('\n');
    return { embeds: [new EmbedBuilder().setColor(0xf5a623).setDescription(description)], components: [] };
}

/** Frame animasi: siapa masih di atas es, siapa yang sudah jatuh, dan siapa yang baru jatuh di putaran ini. */
function icePayload(race, frame, round) {
    const fallen = race.players.filter((id) => !frame.alive.includes(id));
    const news = round === 0
        ? 'Everyone steps onto the thin ice...'
        : `🧊 *CRACK!* ${frame.fell.map((id) => `<@${id}>`).join(', ')} fell into the freezing water!`;
    const description = [
        '### 🧊 **The ice is cracking!**',
        `**Prize:** \`${fmt(race.prize)}\`  **Winners:** \`${race.top}\`  **On the ice:** \`${frame.alive.length}/${race.players.length}\``,
        '',
        `⛄ ${frame.alive.map((id) => `<@${id}>`).join(' ')}`,
        fallen.length ? `🌊 ${fallen.map((id) => `<@${id}>`).join(' ')}` : null,
        '',
        news
    ].filter((v) => v !== null).join('\n');
    return { embeds: [new EmbedBuilder().setColor(0x7ab8f5).setDescription(description)], components: [] };
}

/**
 * Hasil akhir. Balapan (kalau posisi akhir diketahui): hadiah juara di atas, lalu semua garis pelari dengan urutan
 * yang sama seperti saat balapan, medali di samping nama juara. Selain itu: daftar semua pemain urut juara. Hijau seperti game lain, abu-abu setelah kadaluarsa.
 */
function finalPayload(race, { expired = false, positions = null } = {}) {
    const prizes = new Map(race.results.map((r) => [r.userId, r]));
    const ranking = race.ranking?.length ? race.ranking : race.results.map((r) => r.userId);
    const podium = race.results.map((r) => `${PLACE_EMOJI[r.place - 1]} <@${r.userId}> won \`${fmt(r.payout)}\``).join('\n');
    const head = [
        `### ${emojis.bossVictory()} **${modeOf(race).done}**`,
        `**Prize:** \`${fmt(race.prize)}\`  **${isPaid(race) ? 'Host' : 'Sponsor'}:** <@${race.hostId}>  **Players:** \`${race.players.length}\``,
        ''
    ];
    let body;
    if (isRace(race) && positions) {
        const medals = medalsOf(race);
        // Urutan garis sama seperti saat balapan (urutan join), tanpa nomor; juara ditandai medali.
        body = [podium, '', race.players.map((_, i) => laneLine(race, i, positions[i], medals)).join(LANE_GAP)];
    } else {
        body = [ranking.map((id, i) => {
            const win = prizes.get(id);
            return win ? `${PLACE_EMOJI[win.place - 1]} <@${id}> won \`${fmt(win.payout)}\`` : `\`${i + 1}.\` <@${id}>`;
        }).join('\n')];
    }
    const embed = new EmbedBuilder()
        .setColor(expired ? expiry.EXPIRED_COLOR : 0x00ff00)
        .setDescription([...head, ...body, '', WIN_FOOTER()].join('\n'));
    return { embeds: [embed], components: [] };
}

/**
 * Pesan pengumuman pemenang (dikirim sebagai pesan baru setelah balapan selesai): judul dengan emoji boss shock
 * (tanpa #, jadi tidak besar), para juara di tengah lengkap dengan hadiah + emoji cash, footer dengan emoji tiket fight boss.
 */
function winnersContainer(race) {
    const title = isRace(race) ? 'Race Winners!' : 'Thin Ice Survivors!';
    const lines = race.results.map((r) => {
        const icon = isRace(race) ? animalFor(race._id, race.players.indexOf(r.userId)) : '⛄';
        return `${PLACE_EMOJI[r.place - 1]} <@${r.userId}> (${icon}) — **+${fmt(r.payout)}** ${cfg.CASH_EMOJI}`;
    });
    return new ContainerBuilder()
        .setAccentColor(0x00ff00)
        .addTextDisplayComponents(text(`# ${emojis.bossShock()} ${title} ${emojis.raceTrophy()}`))
        .addTextDisplayComponents(text(lines.join('\n')))
        .addTextDisplayComponents(text(WIN_FOOTER()));
}

async function announceWinners(client, race) {
    try {
        const channel = await client.channels.fetch(race.channelId);
        await channel?.send({ ...options(winnersContainer(race)), flags: MessageFlags.IsComponentsV2 });
    } catch (error) {
        console.warn(`[FUNECONOMY] Could not announce race winners: ${error.message}`);
    }
}

/* ---------- uang ---------- */

async function retry(fn, times = 3) {
    for (let attempt = 1; attempt <= times; attempt += 1) {
        try {
            return await fn();
        } catch (error) {
            if (attempt === times) throw error;
        }
    }
    return null;
}

/** Bayar semua juara (tiap juara hanya sekali). Return true kalau semuanya beres. */
async function creditResults(race) {
    let ok = true;
    for (const r of race.results) {
        try {
            await retry(() => Economy.addRacePayout(r.userId, race._id, r.payout));
        } catch (error) {
            ok = false;
            console.error(`[FUNECONOMY] Could not pay race winner ${r.userId}:`, error);
        }
    }
    return ok;
}

async function refundHost(race) {
    if (isPaid(race)) return refundEntries(race);
    try {
        await retry(() => Economy.refundRacePrize(race.hostId, race._id, race.prize));
        return true;
    } catch (error) {
        console.error(`[FUNECONOMY] Could not refund race prize to ${race.hostId}:`, error);
        return false;
    }
}

/** Mode berbayar: kembalikan bayaran semua pemain (termasuk host). Return true kalau semuanya beres. */
async function refundEntries(race) {
    let ok = true;
    for (const id of race.players) {
        try {
            await retry(() => Economy.refundRaceEntry(id, race._id, race.entryFee));
        } catch (error) {
            ok = false;
            console.error(`[FUNECONOMY] Could not refund race entry to ${id}:`, error);
        }
    }
    return ok;
}

/* ---------- alur lomba ---------- */

function clearTimer(raceId) {
    clearTimeout(timers.get(String(raceId)));
    timers.delete(String(raceId));
}

/** Jadwalkan pengecekan tepat waktu mulai (atau kadaluarsa). Sweeper tetap jadi cadangan kalau bot restart. */
function schedule(client, race) {
    const key = String(race._id);
    clearTimer(key);
    const due = new Date(race.startAt || race.expiresAt).getTime();
    const timer = setTimeout(() => {
        timers.delete(key);
        processRace(client, key).catch((error) => console.error('[FUNECONOMY] Race process failed:', error));
    }, Math.max(0, due - Date.now()) + 300);
    timer.unref?.();
    timers.set(key, timer);
}

async function processRace(client, raceId) {
    const race = await Race.findById(raceId).lean();
    if (!race || race.status !== 'lobby') return;

    const count = race.players.length;
    const now = Date.now();
    if (count >= MIN_PLAYERS) {
        if (count >= MAX_PLAYERS || (race.startAt && new Date(race.startAt).getTime() <= now)) {
            return beginRace(client, race);
        }
        if (!race.startAt) {
            const updated = await Race.findOneAndUpdate(
                { _id: race._id, status: 'lobby', startAt: null },
                { $set: { startAt: new Date(now + COUNTDOWN_MS) } },
                { new: true }
            ).lean();
            if (updated) {
                schedule(client, updated);
                await expiry.editMessage(client, updated.channelId, updated.messageId, options(lobbyPayload(client, updated)));
            }
            return;
        }
        return schedule(client, race);
    }
    if (new Date(race.expiresAt).getTime() <= now) return expireRace(client, race);
    return schedule(client, race);
}

async function expireRace(client, race) {
    clearTimer(race._id);
    const expired = await Race.findOneAndUpdate(
        { _id: race._id, status: 'lobby', [`players.${MIN_PLAYERS - 1}`]: { $exists: false } },
        { $set: { status: 'expired' } },
        { new: true }
    ).lean();
    if (!expired) return;
    await finishExpired(client, expired);
}

/** Kembalikan hadiah lalu abu-abukan pesannya. Kalau refund gagal, dokumen dibiarkan agar sweeper mengulang. */
async function finishExpired(client, race) {
    if (!(await refundHost(race))) return;
    await expiry.editMessage(client, race.channelId, race.messageId, options(lobbyPayload(client, race, { expired: true })));
    await Race.deleteOne({ _id: race._id, status: 'expired' });
}

async function beginRace(client, race) {
    clearTimer(race._id);
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const sim = isRace(race) ? simulateRace(race.players, race.top) : simulate(race.players);
        const pot = isPaid(race) ? potOf(race) : race.prize;
        const payouts = splitPrize(pot, race.top);
        const results = sim.order.slice(0, race.top).map((userId, i) => ({ userId, place: i + 1, payout: payouts[i] }));
        // Syarat players sama persis: kalau ada yang baru join saat dihitung, ulangi dengan daftar terbaru.
        const racing = await Race.findOneAndUpdate(
            { _id: race._id, status: 'lobby', players: race.players },
            { $set: { status: 'racing', results, ranking: sim.order, prize: pot } },
            { new: true }
        ).lean();
        if (racing) return runRace(client, racing, sim.frames);

        race = await Race.findById(race._id).lean();
        if (!race || race.status !== 'lobby' || race.players.length < MIN_PLAYERS) return;
    }
}

async function runRace(client, race, frames) {
    const key = String(race._id);
    animating.add(key);
    try {
        // Hadiah masuk saldo dulu; animasi hanya tampilan.
        const paid = await creditResults(race);

        let message = null;
        try {
            const channel = await client.channels.fetch(race.channelId);
            message = await channel?.messages?.fetch(race.messageId);
        } catch (error) {
            console.warn(`[FUNECONOMY] Race message not found: ${error.message}`);
        }
        const edit = (payload) => message?.edit(options(payload)).catch(() => {});

        for (let round = 0; round < frames.length; round += 1) {
            await edit(isRace(race) ? racePayload(race, frames[round]) : icePayload(race, frames[round], round));
            await sleep(isRace(race) ? RACE_FRAME_MS : FRAME_MS);
        }
        const last = isRace(race) ? frames[frames.length - 1] : null;
        await edit(finalPayload(race, { positions: last }));
        if (paid) await Race.deleteOne({ _id: race._id, status: 'racing' });
        await announceWinners(client, race);
        expiry.scheduleFinished(client, race, (r) => options(finalPayload(r, { expired: true, positions: last })));
    } finally {
        animating.delete(key);
    }
}

/** Sweeper: lomba yang waktunya lewat (termasuk saat bot mati) diproses, dan yang macet dirapikan. */
async function expireStaleRaces(client) {
    const now = new Date();
    const due = await Race.find({
        status: 'lobby',
        $or: [{ startAt: { $lte: now } }, { startAt: null, expiresAt: { $lte: now } }]
    }).limit(25).lean();
    for (const race of due) {
        await processRace(client, race._id).catch((error) => console.error('[FUNECONOMY] Race sweep failed:', error));
    }

    for (const race of await Race.find({ status: 'expired' }).limit(25).lean()) {
        await finishExpired(client, race);
    }

    // Hadiah sudah dipotong tapi lomba tidak pernah jadi lobby (bot mati di tengah pembuatan): kembalikan.
    const old = new Date(Date.now() - 2 * 60 * 1000);
    for (const race of await Race.find({ status: 'pending', createdAt: { $lte: old } }).limit(25).lean()) {
        if (await refundHost(race)) await Race.deleteOne({ _id: race._id, status: 'pending' });
    }

    // Balapan yang macet (bot mati saat animasi): bayar yang belum terbayar lalu tampilkan podium.
    for (const race of await Race.find({ status: 'racing', updatedAt: { $lte: old } }).limit(25).lean()) {
        if (animating.has(String(race._id))) continue;
        if (!(await creditResults(race))) continue;
        await expiry.editMessage(client, race.channelId, race.messageId, options(finalPayload(race)));
        await Race.deleteOne({ _id: race._id, status: 'racing' });
        expiry.scheduleFinished(client, race, (r) => options(finalPayload(r, { expired: true })));
    }
}

/* ---------- tombol Join ---------- */

const ephemeral = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

async function handleButton(interaction) {
    const [, action, raceId] = interaction.customId.split(':');
    if (!['join', 'start', 'cancel', 'leave'].includes(action) || !raceId) return;

    let race = null;
    try {
        race = await Race.findById(raceId).lean();
    } catch {
        race = null;
    }
    if (!race || race.status !== 'lobby') return ephemeral(interaction, 'This game is no longer open.');

    const userId = interaction.user.id;
    if (action === 'leave') return handleLeave(interaction, race);
    if (action !== 'join') return handleHostButton(interaction, race, action);
    if (!isPaid(race) && userId === race.hostId) return ephemeral(interaction, "You're sponsoring this game, so you can't play in it!");
    if (race.players.includes(userId)) return ephemeral(interaction, "You've already joined this game!");
    if (!(await Registration.isRegistered(userId))) {
        return ephemeral(interaction, `You haven't registered yet! Use any economy command first (like \`${cfg.PREFIX}daily\`).`);
    }

    // Satu orang hanya boleh ikut satu game SEJENIS pada satu waktu, walau di channel lain (jenis lain tetap boleh).
    const elsewhere = await activeElsewhere(userId, race.mode, race._id);
    if (elsewhere) return ephemeral(interaction, `You're already in ${BUSY_NAME[race.mode] || 'a game'} in <#${elsewhere.channelId}>! Finish it first.`);

    if (isPaid(race)) {
        if (race.players.length >= MAX_PLAYERS) return ephemeral(interaction, 'This game is full!');
        let paidOk = false;
        try {
            paidOk = await Economy.deductRaceEntry(userId, race._id, race.entryFee);
        } catch (error) {
            console.error('[FUNECONOMY] Race entry payment failed:', error);
        }
        if (!paidOk) return ephemeral(interaction, `You don't have enough ${cfg.CASH_NAME}! The entry fee is **${fmt(race.entryFee)}**.`);
    }

    let updated = await Race.findOneAndUpdate(
        { _id: race._id, status: 'lobby', players: { $ne: userId }, [`players.${MAX_PLAYERS - 1}`]: { $exists: false } },
        { $addToSet: { players: userId } },
        { new: true }
    ).lean();
    if (!updated && isPaid(race)) {
        // Gagal masuk (penuh / sudah dimulai): bayarannya dikembalikan lagi.
        const fresh = await Race.findById(race._id).lean();
        if (!fresh?.players?.includes(userId)) await retry(() => Economy.refundRaceEntry(userId, race._id, race.entryFee)).catch(() => {});
    }
    if (!updated) {
        const fresh = await Race.findById(race._id).lean();
        if (fresh?.status === 'lobby' && fresh.players.includes(userId)) return ephemeral(interaction, "You've already joined this game!");
        if (fresh?.status === 'lobby') return ephemeral(interaction, 'This game is full!');
        return ephemeral(interaction, 'This game is no longer open.');
    }

    // Pemain cukup: mulai hitung mundur sekali saja.
    if (updated.players.length >= MIN_PLAYERS && !updated.startAt) {
        const counting = await Race.findOneAndUpdate(
            { _id: updated._id, status: 'lobby', startAt: null },
            { $set: { startAt: new Date(Date.now() + COUNTDOWN_MS) } },
            { new: true }
        ).lean();
        if (counting) {
            updated = counting;
            schedule(interaction.client, updated);
        }
    }

    await interaction.update(options(lobbyPayload(interaction.client, updated)));
    if (updated.players.length >= MAX_PLAYERS) {
        processRace(interaction.client, updated._id).catch((error) => console.error('[FUNECONOMY] Race start failed:', error));
    }
}

/** Tombol Leave (lomba berbayar): pemain keluar dan bayarannya dikembalikan. Host harus memakai Cancel. */
async function handleLeave(interaction, race) {
    const userId = interaction.user.id;
    if (!isPaid(race)) return ephemeral(interaction, 'This game has no Leave option.');
    if (userId === race.hostId) return ephemeral(interaction, 'You opened this race, so use **Cancel** to close it.');
    if (!race.players.includes(userId)) return ephemeral(interaction, "You haven't joined this game!");

    let updated = await Race.findOneAndUpdate(
        { _id: race._id, status: 'lobby', players: userId },
        { $pull: { players: userId } },
        { new: true }
    ).lean();
    if (!updated) return ephemeral(interaction, 'This game is no longer open.');
    try {
        await retry(() => Economy.refundRaceEntry(userId, race._id, race.entryFee));
    } catch (error) {
        console.error(`[FUNECONOMY] Could not refund race entry to ${userId}:`, error);
    }

    // Pemain kurang dari minimal: hitung mundur dibatalkan, kembali menunggu pemain.
    if (updated.players.length < MIN_PLAYERS && updated.startAt) {
        const reset = await Race.findOneAndUpdate(
            { _id: updated._id, status: 'lobby' },
            { $set: { startAt: null, expiresAt: new Date(Math.max(new Date(updated.expiresAt).getTime(), Date.now() + 60 * 1000)) } },
            { new: true }
        ).lean();
        if (reset) {
            updated = reset;
            schedule(interaction.client, updated);
        }
    }
    await interaction.update(options(lobbyPayload(interaction.client, updated)));
}

/** Tombol Start / Cancel: hanya sponsor. */
async function handleHostButton(interaction, race, action) {
    // Lomba berbayar: tombol merah yang sama jadi "keluar" untuk pemain biasa (bayarannya dikembalikan).
    if (action === 'cancel' && isPaid(race) && interaction.user.id !== race.hostId) return handleLeave(interaction, race);
    if (interaction.user.id !== race.hostId) {
        return ephemeral(interaction, `Only the ${hostWord(race)} can ${action} this game!`);
    }

    if (action === 'start') {
        if (race.players.length < MIN_PLAYERS) {
            return ephemeral(interaction, `You need at least ${MIN_PLAYERS} players to start!`);
        }
        await interaction.deferUpdate();
        return beginRace(interaction.client, race);
    }

    // Cancel: hadiah dikembalikan ke sponsor, pesan jadi abu-abu.
    const cancelled = await Race.findOneAndUpdate(
        { _id: race._id, status: 'lobby' },
        { $set: { status: 'expired', cancelled: true } },
        { new: true }
    ).lean();
    if (!cancelled) return ephemeral(interaction, 'This game is no longer open.');
    clearTimer(race._id);
    await interaction.deferUpdate();
    return finishExpired(interaction.client, cancelled);
}

/* ---------- command ---------- */

/**
 * Baca nominal dari command. Hanya sprace (berbayar) yang dibatasi: batasnya /racelimit channel ini (bawaan 500 juta),
 * `all` = saldo tapi paling banyak sebesar batas itu, dan nominal yang disebut tidak boleh melewatinya.
 * srace dan sice tetap bebas: `all` = seluruh saldo, nominal apa pun boleh.
 * Return { value, error } (value null = bukan angka).
 */
const FREE_ALL_LIMIT = 5_000_000_000; // batas "all" untuk srace dan sice

async function resolveAmount(token, balance, channelId, mode) {
    // srace/sice: "all" dibatasi 5b, tapi nominal yang ditulis sendiri (mis. 6b) tetap boleh lebih besar.
    if (mode !== 'paid') {
        if (String(token).toLowerCase() === 'all') return { value: Math.min(balance, FREE_ALL_LIMIT) };
        return { value: parsePrize(token, balance) };
    }

    let limit = 0;
    try {
        limit = await require('../models/funeconomy/channelSettings').getRaceLimit(channelId);
    } catch (error) {
        console.warn(`[FUNECONOMY] Could not read race limit: ${error.message}`);
    }
    if (!(limit > 0)) limit = DEFAULT_PAID_LIMIT;

    if (String(token).toLowerCase() === 'all') return { value: Math.min(balance, limit) };
    const value = parsePrize(token, balance);
    if (value !== null && value > limit) return { value, error: `the maximum bet is **${fmt(limit)}**!` };
    return { value };
}

/** Argumen perintah tanpa tag (@orang, @role, @everyone, @here, #channel) dan tanpa tanda kurung, supaya `spr all 3 @role` tetap jalan. */
const argTokens = (args) => args.join(' ')
    .replace(/<(?:@[!&]?|#)\d+>|@everyone|@here/g, ' ')
    .replace(/[()]/g, ' ')
    .trim().split(/\s+/).filter(Boolean);

/** Lomba berbayar: host menentukan biaya masuk; host otomatis ikut (nomor 1) dan membayar juga. */
async function startPaid(message, args, client) {
    if (!(await ensureRegistered(message, client))) return;
    const hostId = message.author.id;
    const name = displayName(message);
    const usage = errorLine(name, `use \`${cfg.PREFIX}${MODES.paid.command} <entry fee> [winners 1-${MAX_WINNERS}]\`, for example \`${cfg.PREFIX}${MODES.paid.command} 1m 3\`.`);

    const tokens = argTokens(args);
    if (!tokens.length || tokens.length > 2) return send(message, usage);
    const top = tokens[1] === undefined ? 1 : Number(tokens[1]);
    if (!Number.isInteger(top) || top < 1 || top > MAX_WINNERS) {
        return send(message, errorLine(name, `the number of winners must be between 1 and ${MAX_WINNERS}.`));
    }

    const balance = await Economy.getBetBalance(hostId);
    const resolved = await resolveAmount(tokens[0], balance, message.channel.id, 'paid');
    const fee = resolved.value;
    if (fee === null) return send(message, usage);
    if (resolved.error) return sendTemporaryError(message, errorLine(name, resolved.error), 5000);
    if (fee < MIN_PRIZE) return send(message, errorLine(name, `the entry fee must be at least **${fmt(MIN_PRIZE)}**!`));
    if (fee > balance) return sendTemporaryError(message, errorLine(name, `you don't have enough ${cfg.CASH_NAME}!`));
    if (onCooldown(message, 'race')) return;
    if (!acquireGambleLock(hostId)) return;

    let race = null;
    try {
        const elsewhere = await activeElsewhere(hostId, 'paid');
        if (elsewhere) return sendTemporaryError(message, errorLine(name, `you're already in a paid race in <#${elsewhere.channelId}>!`));

        race = (await Race.create({
            hostId, mode: 'paid', guildId: message.guild.id, channelId: message.channel.id, prize: fee, entryFee: fee, top,
            players: [hostId], status: 'pending', expiresAt: new Date(Date.now() + LOBBY_MS)
        })).toObject();

        if (!(await Economy.deductRaceEntry(hostId, race._id, fee))) {
            await Race.deleteOne({ _id: race._id, status: 'pending' });
            return sendTemporaryError(message, errorLine(name, `you don't have enough ${cfg.CASH_NAME}!`));
        }

        race = await Race.findOneAndUpdate(
            { _id: race._id, status: 'pending' },
            { $set: { status: 'lobby', expiresAt: new Date(Date.now() + LOBBY_MS) } },
            { new: true }
        ).lean();

        let sent;
        try {
            sent = await message.channel.send(options(lobbyPayload(message.client, race)));
        } catch (error) {
            await Race.deleteOne({ _id: race._id });
            await refundEntries(race);
            throw error;
        }
        race = await Race.findOneAndUpdate(
            { _id: race._id },
            { $set: { channelId: message.channel.id, messageId: sent.id } },
            { new: true }
        ).lean();

        cooldown.start('race', hostId);
        schedule(client, race);
    } finally {
        releaseGambleLock(hostId);
    }
}

async function startGame(message, args, client, mode) {
    if (mode === 'paid') return startPaid(message, args, client);
    if (!message.guild) return send(message, errorLine(displayName(message), 'this game can only be started in a server!'));
    if (!(await ensureRegistered(message, client))) return;

    const hostId = message.author.id;
    const name = displayName(message);
    const usage = errorLine(name, `use \`${cfg.PREFIX}${MODES[mode].command} <prize> [winners 1-${MAX_WINNERS}]\`, for example \`${cfg.PREFIX}${MODES[mode].command} 1b 3\`.`);

    // Boleh "1b 3" atau "1b (3)".
    const tokens = argTokens(args);
    if (!tokens.length || tokens.length > 2) return send(message, usage);
    const top = tokens[1] === undefined ? 1 : Number(tokens[1]);
    if (!Number.isInteger(top) || top < 1 || top > MAX_WINNERS) {
        return send(message, errorLine(name, `the number of winners must be between 1 and ${MAX_WINNERS}.`));
    }

    const balance = await Economy.getBetBalance(hostId);
    const prize = (await resolveAmount(tokens[0], balance, message.channel.id, mode)).value;
    if (prize === null) return send(message, usage);
    if (prize < MIN_PRIZE) return send(message, errorLine(name, `the prize must be at least **${fmt(MIN_PRIZE)}**!`));
    if (prize > balance) return sendTemporaryError(message, errorLine(name, `you don't have enough ${cfg.CASH_NAME}!`));
    if (onCooldown(message, 'race')) return;
    if (!acquireGambleLock(hostId)) return;

    let race = null;
    try {
        const elsewhere = await activeElsewhere(hostId, mode);
        if (elsewhere) return sendTemporaryError(message, errorLine(name, `you're already in ${BUSY_NAME[mode]} in <#${elsewhere.channelId}>!`));
        // Hadiah sponsor memakai satu penanda per akun, jadi satu orang hanya boleh jadi sponsor satu game gratis.
        if (await Race.exists({ hostId, mode: { $in: ['ice', 'race'] }, status: { $in: ACTIVE_STATUSES } })) {
            return sendTemporaryError(message, errorLine(name, 'you already have a race or Thin Ice game running!'));
        }

        race = (await Race.create({
            hostId, mode, guildId: message.guild.id, channelId: message.channel.id, prize, top, status: 'pending', expiresAt: new Date(Date.now() + LOBBY_MS)
        })).toObject();

        if (!(await Economy.deductRacePrize(hostId, race._id, prize))) {
            await Race.deleteOne({ _id: race._id, status: 'pending' });
            return sendTemporaryError(message, errorLine(name, `you don't have enough ${cfg.CASH_NAME}!`));
        }

        race = await Race.findOneAndUpdate(
            { _id: race._id, status: 'pending' },
            { $set: { status: 'lobby', expiresAt: new Date(Date.now() + LOBBY_MS) } },
            { new: true }
        ).lean();

        let sent;
        try {
            sent = await message.channel.send(options(lobbyPayload(message.client, race)));
        } catch (error) {
            await Race.deleteOne({ _id: race._id });
            await refundHost(race);
            throw error;
        }
        race = await Race.findOneAndUpdate(
            { _id: race._id },
            { $set: { channelId: message.channel.id, messageId: sent.id } },
            { new: true }
        ).lean();

        cooldown.start('race', hostId);
        schedule(client, race);
    } finally {
        releaseGambleLock(hostId);
    }
}

const ACTIVE_STATUSES = ['pending', 'lobby', 'racing'];
/** Game sejenis (mode sama) yang masih aktif di tempat lain dan melibatkan orang ini (sebagai host atau pemain). */
async function activeElsewhere(userId, mode, exceptId = null) {
    const base = { mode, status: { $in: ACTIVE_STATUSES } };
    if (exceptId) base._id = { $ne: exceptId };
    return (await Race.findOne({ ...base, players: userId }).select('channelId').lean())
        || (await Race.findOne({ ...base, hostId: userId }).select('channelId').lean());
}

const BUSY_NAME = { ice: 'a Thin Ice game', race: 'a race', paid: 'a paid race' };
const starting = new Set(); // "channelId:mode" yang sedang membuat game (mencegah dua command bersamaan lolos)

/**
 * Pintu masuk srace / sice. Satu channel hanya boleh punya satu game yang berjalan (lobby sampai selesai);
 * kalau ada yang mencoba lagi, muncul pesan yang hilang sendiri setelah 3 detik.
 */
async function startCommand(message, args, client, mode = 'ice') {
    if (!message.guild) return send(message, errorLine(displayName(message), 'this game can only be started in a server!'));
    const channelId = message.channel.id;
    // Tiap jenis game (sice, srace, spr) punya jalur sendiri di satu channel: hanya game SEJENIS yang saling menunggu.
    const busy = () => sendTemporaryError(
        message,
        errorLine(displayName(message), `there's still ${BUSY_NAME[mode] || 'a game'} running in this channel! Please wait until it's over.`)
    );

    const key = `${channelId}:${mode}`;
    if (starting.has(key)) return busy();
    starting.add(key);
    try {
        if (await Race.exists({ channelId, mode, status: { $in: ACTIVE_STATUSES } })) return busy();
        return await startGame(message, args, client, mode);
    } finally {
        starting.delete(key);
    }
}

module.exports = { BUTTON_PREFIX, handleButton, startCommand, expireStaleRaces };
