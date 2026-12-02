const {
    ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize,
    ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags
} = require('discord.js');
const cfg = require('./config');
const customEmoji = require('./customEmoji');
const cooldown = require('./cooldown');
const expiry = require('./gameExpiry');
const Snail = require('../models/funeconomy/snail');
const Economy = require('../models/funeconomy/economy');
const { ensureRegistered } = require('./register');
const {
    CELLS_PER_ROW, failChance, parseSteps, payoutFor, multiplierFor, plantSucceeds, randomFlower, predatorOf, randomPredator
} = require('./snailMath');
const {
    fmt, displayName, send, sendTemporaryError, resolveBet, errorLine,
    acquireGambleLock, releaseGambleLock, onCooldown
} = require('./utils');

// Snail Garden (ssnail / ssnailgarden), gaya OwO: tanam bunga petak demi petak. Tiap tanam bisa gagal
// (siput dimakan ayam), makin jauh makin besar hadiahnya, dan kamu boleh Cash Out kapan saja.
const BUTTON_PREFIX = 'fsg';
const TERMINAL_STATES = new Set(['eaten', 'cashed_out']);

const formatMultiplier = (value) => (value === 0 ? '0x' : `${value.toFixed(2)}x`);

/** Gambar hadap kanan (emoji kustom yang dibalik), fallback ke Unicode kalau belum ada. */
const facingRight = (key, fallback) => customEmoji.get(key) || fallback;
const rowOf = (index) => Math.floor(index / CELLS_PER_ROW);

/**
 * Isi papan: bunga yang sudah ditanam, siput, lalu petak hijau. Kalau kalah: 💥 di petak itu, hewan pemangsa di sebelahnya, sisanya merah.
 * Arah jalan seperti OwO: baris 1 kiri ke kanan, baris 2 kanan ke kiri, dst. (lihat boardText).
 * Siput di baris genap (jalan ke kanan) pakai gambar hadap kanan, di baris ganjil pakai 🐌 asli.
 * Pemangsa di baris ganjil (ada di kiri 💥) pakai gambar hadap kanan, di baris genap pakai emoji asli.
 */
function boardCells(game) {
    const cells = [];
    const planted = game.flowers.length;
    if (game.status === 'eaten') {
        const predator = predatorOf(game.predator);
        // Pemangsa ada di petak setelah 💥. Kalau 💥 ada di petak terakhir (tidak ada petak setelahnya), pemangsa
        // menggantikan bunga terakhir, yaitu petak sebelum 💥 (seperti OwO).
        const predatorAt = planted + 1 < game.steps ? planted + 1 : planted - 1;
        const predatorCell = rowOf(predatorAt) % 2 === 1 ? facingRight(`${predator.key}_r`, predator.emoji) : predator.emoji;
        for (let i = 0; i < game.steps; i += 1) {
            if (i === predatorAt) cells.push(predatorCell);
            else if (i < planted) cells.push(game.flowers[i]);
            else if (i === planted) cells.push('💥');
            else cells.push('🟥');
        }
        return cells;
    }
    const snail = (i) => (rowOf(i) % 2 === 0 ? facingRight('snail_r', '🐌') : '🐌');
    for (let i = 0; i < game.steps; i += 1) {
        if (planted >= game.steps) {
            // Semua langkah selesai: siput berdiri di petak terakhir (menutupi bunga terakhir), seperti OwO.
            cells.push(i === game.steps - 1 ? snail(i) : game.flowers[i]);
        } else if (i < planted) cells.push(game.flowers[i]);
        else if (i === planted) cells.push(snail(i));
        else cells.push('🟩');
    }
    return cells;
}

function boardText(game) {
    const cells = boardCells(game);
    const rows = [];
    // Awalan "# " (judul besar) membuat emoji papan tampil lebih besar, seperti OwO.
    for (let i = 0; i < cells.length; i += CELLS_PER_ROW) {
        const row = cells.slice(i, i + CELLS_PER_ROW);
        if (rowOf(i) % 2 === 1) {
            row.reverse(); // baris ganjil jalan dari kanan ke kiri
            // baris yang tidak penuh diratakan ke kanan (petak kosong transparan di kiri), seperti OwO
            while (row.length < CELLS_PER_ROW) row.unshift(cfg.EMOJI?.BLANK || '▫️');
        }
        rows.push(`# ${row.join('')}`);
    }
    return rows.join('\n');
}

/** opts.resumed = pesan baru hasil melanjutkan game; opts.expired = pesan lama yang kadaluarsa (abu-abu, tombol mati). */
function render(game, userId, { resumed = false, expired = false } = {}) {
    const plants = game.flowers.length;
    const ended = TERMINAL_STATES.has(game.status);
    // Semua langkah sudah ditanam: tidak bisa Plant lagi, tinggal Cash Out (tidak otomatis).
    const cleared = plants >= game.steps;
    const currentPayout = plants ? payoutFor(game.bet, game.steps, plants) : 0;
    const currentAmount = game.status === 'cashed_out' ? game.payout : currentPayout;
    const nextPayout = plants < game.steps ? payoutFor(game.bet, game.steps, plants + 1) : null;

    let heading;
    if (game.status === 'eaten') {
        heading = `### 💥 **<@${userId}>'s snail got eaten by ${predatorOf(game.predator).label}!**`;
    } else if (game.status === 'cashed_out' || cleared) {
        heading = `### 🌻 **<@${userId}>'s snail finished planting the garden!**`;
    } else if (resumed) {
        heading = `### 🐌 **<@${userId}>'s snail is back in the garden.**`;
    } else {
        heading = `### 🐌 **<@${userId}>'s snail is planting a garden.**`;
    }

    const failText = `${(failChance(game.steps) * 100).toFixed(2)}%`;
    const currentLine = `**Cash Out:** \`${fmt(currentAmount)}\` \`(${formatMultiplier(multiplierFor(game.steps, plants))})\``;
    const nextValue = nextPayout === null
        ? '—'
        : `\`${fmt(nextPayout)}\` \`(${formatMultiplier(multiplierFor(game.steps, plants + 1))})\``;
    const nextLine = `**Next:** ${nextValue}`;
    const summary = [
        `-# **Bet:** \`${fmt(game.bet)}\`  **Steps:** \`${game.steps}\`  **Failure Chance:** \`${failText}\``,
        game.status === 'eaten' ? `-# ~~${currentLine}~~  ~~${nextLine}~~` : `-# ${currentLine}  ${ended || cleared ? `~~${nextLine}~~` : nextLine}`
    ].join('\n');

    // Merah saat kalah, hijau setelah ada tanam yang berhasil/cash out, biru di awal, abu-abu saat kadaluarsa.
    const accentColor = expired
        ? expiry.EXPIRED_COLOR
        : game.status === 'eaten'
            ? 0xff0000
            : plants > 0 || game.status === 'cashed_out'
                ? 0x00ff00
                : 0x7ab8f5;

    const container = new ContainerBuilder()
        .setAccentColor(accentColor)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(heading))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(summary))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(boardText(game)))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));

    // "+N" di tombol Plant = tambahan dibanding posisi sekarang (di awal: dibanding taruhan).
    const gain = nextPayout === null ? null : nextPayout - (plants ? currentPayout : game.bet);
    const plant = new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}:plant:${game.userId}`)
        .setLabel(gain === null ? 'Plant' : `Plant (${gain >= 0 ? '+' : ''}${fmt(gain)})`)
        .setEmoji('🌻')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(expired || ended || nextPayout === null);
    const cashOut = new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}:cash:${game.userId}`)
        .setLabel(currentAmount > 0 ? `Cash Out: ${fmt(currentAmount)}` : 'Cash Out')
        .setStyle(ButtonStyle.Success)
        .setDisabled(expired || ended || plants === 0);
    container.addActionRowComponents(new ActionRowBuilder().addComponents(plant, cashOut));

    return container;
}

function boardMessageOptions(game, opts) {
    return {
        components: [render(game, game.userId, opts)],
        allowedMentions: { parse: [] }
    };
}

/** Pesan lama (saat game dilanjutkan di pesan baru) dibuat abu-abu dan tombolnya dimatikan. */
async function retireOldMessage(client, game) {
    if (!game.channelId || !game.messageId) return;
    const edited = await expiry.editMessage(client, game.channelId, game.messageId, boardMessageOptions(game, { expired: true }));
    if (!edited) await expiry.editMessage(client, game.channelId, game.messageId, { components: [] });
}

/** Game yang sudah 10 menit tidak disentuh: papannya dibuat abu-abu dan tombolnya mati (game tetap bisa dilanjutkan). */
async function expireStaleGames(client) {
    const games = await Snail.find(expiry.staleFilter()).limit(50).lean();
    for (const game of games) {
        if (!acquireGambleLock(game.userId)) continue;
        try {
            const latest = await Snail.findOneAndUpdate(
                { _id: game._id, status: 'playing', version: game.version, messageId: game.messageId },
                { $set: { expiredMessageId: game.messageId } },
                { new: true, timestamps: false }
            ).lean();
            if (!latest) continue;
            await expiry.editMessage(client, latest.channelId, latest.messageId, boardMessageOptions(latest, { expired: true }));
        } finally {
            releaseGambleLock(game.userId);
        }
    }
}

async function postBoard(message, game, client, opts = {}) {
    const sent = await message.channel.send({
        ...boardMessageOptions(game, opts),
        flags: MessageFlags.IsComponentsV2
    });
    const attached = await Snail.findOneAndUpdate(
        { _id: game._id, userId: game.userId, status: 'playing', version: game.version },
        { $set: { channelId: message.channel.id, messageId: sent.id } },
        { new: true }
    ).lean();

    if (!attached) {
        await sent.edit({ components: [] }).catch(() => {});
        return false;
    }
    await retireOldMessage(client, game);
    return true;
}

/** Selesaikan taruhan yang masih pending sekali saja; penanda di akun mencegah dobel potong saat diulang. */
async function prepareGame(userId, game) {
    if (game.status !== 'pending') return game;

    const debited = await Economy.deductSnailBet(userId, game._id, game.bet);
    if (!debited) {
        await Snail.deleteOne({ _id: game._id, userId, status: 'pending' });
        return null;
    }

    return await Snail.findOneAndUpdate(
        { _id: game._id, userId, status: 'pending' },
        { $set: { status: 'playing' }, $inc: { version: 1 } },
        { new: true }
    ).lean() || await Snail.findOne({ _id: game._id, userId }).lean();
}

/** Kreditkan hadiah cash out (sekali saja), lalu hapus sesi game. */
async function completeGame(game) {
    const finalGame = await Snail.findOne({ _id: game._id, userId: game.userId }).lean();
    if (!finalGame || !TERMINAL_STATES.has(finalGame.status)) return finalGame;

    if (finalGame.payout > 0) {
        let credited = false;
        for (let attempt = 1; attempt <= 3 && !credited; attempt += 1) {
            try {
                await Economy.addSnailPayout(finalGame.userId, finalGame._id, finalGame.payout);
                credited = true;
            } catch (error) {
                if (attempt === 3) throw error;
            }
        }
    }

    await Snail.deleteOne({ _id: finalGame._id, userId: finalGame.userId, status: finalGame.status });
    return finalGame;
}

/** Balas dengan papan terbaru; kalau game sudah selesai, pesannya kadaluarsa (abu-abu) 10 menit lagi. */
async function reply(interaction, game) {
    const result = await interaction.editReply(boardMessageOptions(game));
    if (TERMINAL_STATES.has(game.status)) {
        expiry.scheduleFinished(interaction.client, game, (g) => boardMessageOptions(g, { expired: true }));
    }
    return result;
}

async function sendCurrentBoard(interaction, game) {
    if (!game) return interaction.editReply({ components: [] });
    if (TERMINAL_STATES.has(game.status)) game = await completeGame(game);
    if (!game) return interaction.editReply({ components: [] });
    return reply(interaction, game);
}

async function handleButton(interaction) {
    const [, action, ownerId] = interaction.customId.split(':');
    if (!['plant', 'cash'].includes(action) || !ownerId) return;

    if (interaction.user.id !== ownerId) {
        return interaction.reply({ content: "This isn't your Snail Garden game!", flags: MessageFlags.Ephemeral });
    }
    if (!acquireGambleLock(ownerId)) {
        return interaction.reply({
            content: 'Your game is already processing an action. Try again in a moment.',
            flags: MessageFlags.Ephemeral
        });
    }

    try {
        const game = await Snail.findOne({ userId: ownerId }).lean();
        if (!game) return interaction.update({ components: [] });
        if (!game.messageId || game.messageId !== interaction.message.id) {
            return interaction.reply({
                content: `This game is on a newer message. Type \`${cfg.PREFIX}snail\` to resume it.`,
                flags: MessageFlags.Ephemeral
            });
        }

        // Cadangan (mis. bot sempat mati sebelum sweeper jalan): game yang sudah 10 menit diam dikunci saat tombol ditekan.
        if (game.status === 'playing' && expiry.isIdle(game)) {
            await interaction.deferUpdate();
            await Snail.updateOne({ _id: game._id, version: game.version }, { $set: { expiredMessageId: game.messageId } }, { timestamps: false });
            await interaction.editReply(boardMessageOptions(game, { expired: true }));
            return interaction.followUp({
                content: `This game expired. Type \`${cfg.PREFIX}snail\` to resume it.`,
                flags: MessageFlags.Ephemeral
            });
        }

        await interaction.deferUpdate();
        const active = game.status === 'pending' ? await prepareGame(ownerId, game) : game;
        if (!active) return reply(interaction, { ...game, status: 'eaten', payout: 0 });
        if (TERMINAL_STATES.has(active.status)) return sendCurrentBoard(interaction, active);

        const versionFilter = { _id: active._id, userId: ownerId, status: 'playing', version: active.version };
        const plants = active.flowers.length;

        if (action === 'cash') {
            if (plants === 0) {
                return interaction.followUp({ content: 'Plant a flower before cashing out.', flags: MessageFlags.Ephemeral });
            }
            const finished = await Snail.findOneAndUpdate(
                versionFilter,
                { $set: { status: 'cashed_out', payout: payoutFor(active.bet, active.steps, plants) }, $inc: { version: 1 } },
                { new: true }
            ).lean();
            if (!finished) return sendCurrentBoard(interaction, await Snail.findOne({ userId: ownerId }).lean());
            return reply(interaction, await completeGame(finished));
        }

        // Plant: server yang menentukan hasilnya. Kebun yang sudah selesai tidak bisa ditanam lagi.
        if (plants >= active.steps) {
            return interaction.followUp({ content: 'The garden is finished. Cash out to collect your winnings!', flags: MessageFlags.Ephemeral });
        }
        if (!plantSucceeds(active.steps)) {
            const finished = await Snail.findOneAndUpdate(
                versionFilter,
                { $set: { status: 'eaten', payout: 0, predator: randomPredator() }, $inc: { version: 1 } },
                { new: true }
            ).lean();
            if (!finished) return sendCurrentBoard(interaction, await Snail.findOne({ userId: ownerId }).lean());
            return reply(interaction, await completeGame(finished));
        }

        const flowers = [...active.flowers, randomFlower()];
        const updated = await Snail.findOneAndUpdate(versionFilter, { $set: { flowers }, $inc: { version: 1 } }, { new: true }).lean();
        if (!updated) return sendCurrentBoard(interaction, await Snail.findOne({ userId: ownerId }).lean());
        return interaction.editReply(boardMessageOptions(updated));
    } catch (error) {
        console.error('[FUNECONOMY] Snail Garden button error:', error);
        const failure = {
            content: `Your game is saved. Try the button again or type \`${cfg.PREFIX}snail\` to resume.`,
            flags: MessageFlags.Ephemeral
        };
        if (interaction.deferred || interaction.replied) {
            await interaction.followUp(failure).catch(() => {});
        } else {
            await interaction.reply(failure).catch(() => {});
        }
    } finally {
        releaseGambleLock(ownerId);
    }
}

async function startCommand(message, args, client) {
    if (!(await ensureRegistered(message, client))) return;

    const userId = message.author.id;
    const name = displayName(message);
    if (!acquireGambleLock(userId)) return;

    try {
        let game = await Snail.findOne({ userId }).lean();
        if (game && TERMINAL_STATES.has(game.status)) {
            await completeGame(game);
            game = await Snail.findOne({ userId }).lean();
        }
        if (game) {
            game = await prepareGame(userId, game);
            if (!game) {
                return sendTemporaryError(message, errorLine(name, `you don't have enough ${cfg.CASH_NAME} to start that game!`));
            }
            if (TERMINAL_STATES.has(game.status)) {
                await completeGame(game);
                game = await Snail.findOne({ userId }).lean();
            }
            if (game) {
                return await postBoard(message, game, client, { resumed: true })
                    || send(message, errorLine(name, `your game changed while resuming. Type \`${cfg.PREFIX}snail\` again.`));
            }
        }

        if (args.length > 2) {
            return send(message, errorLine(name, `use \`${cfg.PREFIX}snail <bet|all> [4-20 steps, default 10]\`.`));
        }
        const parsedSteps = parseSteps(args[1]);
        if (parsedSteps.error) return send(message, errorLine(name, parsedSteps.error));

        const balance = await Economy.getBetBalance(userId);
        const { bet, error, insufficientBalance } = resolveBet(args[0], balance);
        if (error) {
            const line = errorLine(name, error);
            return insufficientBalance ? sendTemporaryError(message, line) : send(message, line);
        }
        if (onCooldown(message, 'snail')) return;

        try {
            game = await Snail.create({ userId, bet, steps: parsedSteps.steps, status: 'pending' });
            game = game.toObject();
        } catch (error) {
            if (error?.code !== 11000) throw error;
            game = await Snail.findOne({ userId }).lean();
            if (!game) throw error;
            game = await prepareGame(userId, game);
            if (!game) return;
            return await postBoard(message, game, client, { resumed: true })
                || send(message, errorLine(name, `your game changed while resuming. Type \`${cfg.PREFIX}snail\` again.`));
        }

        game = await prepareGame(userId, game);
        if (!game) {
            return sendTemporaryError(message, errorLine(name, `you don't have enough ${cfg.CASH_NAME} to start that game!`));
        }
        if (game.status !== 'playing') {
            return send(message, errorLine(name, 'could not start your game. Please try again.'));
        }

        cooldown.start('snail', userId);
        return await postBoard(message, game, client)
            || send(message, errorLine(name, `your game changed while starting. Type \`${cfg.PREFIX}snail\` again.`));
    } finally {
        releaseGambleLock(userId);
    }
}

module.exports = { BUTTON_PREFIX, render, boardText, handleButton, startCommand, expireStaleGames };
