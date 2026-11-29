/*
 * Queue musik dengan tombol halaman, supaya seluruh antrean bisa dilihat (bukan hanya 15 pertama).
 * Dipakai oleh tombol Queue di panel musik (events/music.js) dan /music queue (commands/lavalink/mplay.js).
 * customId tombol diawali "qpg:" supaya tidak bentrok dengan handler tombol "v2_*".
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');

// Emoji yang sama dengan embed Now Playing
const E = {
    nowPlaying: '<:nowplaying:1563476977531224115>',
    stats: '<:trackstats:1563476992853278830>',
    queue: '<:1000004993:1559504553844547584>',
    artist: '<:artist:1563476979968381008>',
    requester: '<:requestedby:1563476988105195583>',
    duration: '<:duration:1563476982044426342>',
    volume: '<:volume:1563476990558994432>',
    loop: '<:1000004995:1559504557917216878>'
};

const PER_PAGE = 10;
const IDLE_MS = 3 * 60 * 1000;
const PREFIX = 'qpg:';
const clip = (text, max) => {
    const value = String(text ?? '');
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

function pageCount(player) {
    return Math.max(1, Math.ceil((player?.queue?.length || 0) / PER_PAGE));
}

function buildQueuePayload({ player, page, makeContainer, formatTime }) {
    const queue = player.queue || [];
    const pages = pageCount(player);
    page = Math.min(Math.max(0, page), pages - 1);
    const start = page * PER_PAGE;
    const current = player.current;

    const container = makeContainer()
        .addTextDisplayComponents((t) => t.setContent(`**${E.nowPlaying} MUSIC QUEUE**`))
        .addSeparatorComponents((s) => s);

    if (current) {
        container.addSectionComponents((section) => section
            .addTextDisplayComponents((t) => t.setContent(
                `**${E.nowPlaying} Currently Playing:**\n**${clip(current.info.title, 100)}**\n*${clip(current.info.author, 50)} • ${formatTime(current.info.length)}*`
            ))
            .setThumbnailAccessory((thumb) => thumb
                .setURL(current.info.thumbnail || 'https://via.placeholder.com/300x300/DC92FF/FFFFFF?text=Music')
                .setDescription('Now Playing')))
            .addSeparatorComponents((s) => s);
    }

    container.addTextDisplayComponents((t) => t.setContent([
        `**${E.stats} Queue Statistics:**`,
        `• **Total Tracks:** ${queue.length}`,
        `• **Estimated Time:** ~${Math.round(queue.length * 3.5)} minutes`,
        `• **${E.loop} Loop Mode:** ${player.loop || 'None'}`,
        `• **Shuffle:** ${queue.shuffled ? 'Enabled' : 'Disabled'}`,
        `• **${E.volume} Volume:** ${player.volume}%`
    ].join('\n'))).addSeparatorComponents((s) => s);

    if (!queue.length) {
        container.addTextDisplayComponents((t) => t.setContent(
            '**📭 No tracks in queue**\n\nAdd more tracks with `/music play` or enable autoplay for continuous music.'
        ));
    } else {
        const items = Array.from(queue).slice(start, start + PER_PAGE).map((track, i) =>
            `**${start + i + 1}.** **${clip(track.info.title, 100)}**\n> *${E.artist} ${clip(track.info.author, 40)} • ${E.requester} ${clip(track.requester?.username || 'Unknown', 30)} • ${E.duration} ${formatTime(track.info.length)}*`
        );
        container.addTextDisplayComponents((t) => t.setContent(
            [`**${E.queue} Up Next:**`, '', items.join('\n\n'), '', `*Page ${page + 1}/${pages}*`].join('\n')
        ));
    }

    if (pages > 1) {
        const button = (id, label, disabled) => new ButtonBuilder()
            .setCustomId(`${PREFIX}${id}`)
            .setLabel(label)
            .setStyle(id === 'page' ? ButtonStyle.Secondary : ButtonStyle.Primary)
            .setDisabled(disabled);
        container.addActionRowComponents(new ActionRowBuilder().addComponents(
            button('first', '⏮', page === 0),
            button('prev', '◀', page === 0),
            button('page', `${page + 1}/${pages}`, true),
            button('next', '▶', page >= pages - 1),
            button('last', '⏭', page >= pages - 1)
        ));
    }

    return { payload: { components: [container], flags: MessageFlags.IsComponentsV2 }, page, pages };
}

/* Pasang tombol halaman pada pesan queue yang sudah terkirim. getPlayer() mengembalikan player terbaru (atau null). */
function attachQueuePager(message, { getPlayer, makeContainer, formatTime, onActivity, idleMs = IDLE_MS }) {
    let page = 0;
    const collector = message.createMessageComponentCollector({
        idle: idleMs,
        filter: (i) => i.customId.startsWith(PREFIX)
    });

    collector.on('collect', async (i) => {
        try {
            const player = getPlayer();
            if (!player) {
                await i.update({
                    components: [makeContainer().addTextDisplayComponents((t) => t.setContent('**📭 Music session ended**'))],
                    flags: MessageFlags.IsComponentsV2
                });
                collector.stop('ended');
                return;
            }
            const pages = pageCount(player);
            const action = i.customId.slice(PREFIX.length);
            if (action === 'first') page = 0;
            else if (action === 'prev') page -= 1;
            else if (action === 'next') page += 1;
            else if (action === 'last') page = pages - 1;
            page = Math.min(Math.max(0, page), pages - 1);

            const built = buildQueuePayload({ player, page, makeContainer, formatTime });
            page = built.page;
            await i.update(built.payload);
            if (onActivity) onActivity();
        } catch (error) {
            console.error('[QUEUE PAGER] update failed:', error.message);
        }
    });

    return collector;
}

module.exports = { buildQueuePayload, attachQueuePager, PER_PAGE, IDLE_MS };
