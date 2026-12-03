const { SlashCommandBuilder, ChannelType, MessageFlags } = require('discord.js');
const adminOrBotOwner = require('../../utils/adminOrBotOwner');
const channelSettings = require('../../models/funeconomy/channelSettings');
const cfg = require('../../funeconomy/config');
const { parsePrize, DEFAULT_PAID_LIMIT, MIN_PRIZE } = require('../../funeconomy/raceMath');

const MAX_LIMIT = 1_000_000_000_000; // 1 triliun

const money = (value) => `${cfg.CASH_EMOJI} ${Math.floor(value || 0).toLocaleString('en-US')} ${cfg.CASH_NAME}`;

module.exports = {
    category: 'fun',
    registerGuildOnly: true,
    // Izin dicek di handler (Administrator atau pemilik bot), bukan lewat default permission Discord.
    data: new SlashCommandBuilder()
        .setName('racelimit')
        .setDescription('Set the paid race (spr) entry fee limit for a channel (admin or bot owner only)')
        .addStringOption(option => option
            .setName('amount')
            .setDescription('Limit, e.g. 500m or 1b. Use "default" to go back to 500m. Leave empty to see the current one')
            .setRequired(false))
        .addChannelOption(option => option
            .setName('channel')
            .setDescription('Channel to set (default: this channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread)
            .setRequired(false)),

    async execute(interaction) {
        const reply = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        if (!interaction.guild) return reply('This command can only be used in a server.');
        if (!adminOrBotOwner(interaction)) return reply('Only server administrators or the bot owner can use this command.');

        const channel = interaction.options.getChannel('channel') || interaction.channel;
        const raw = interaction.options.getString('amount')?.trim();

        try {
            if (!raw) {
                const current = await channelSettings.getRaceLimit(channel.id);
                return reply(current > 0
                    ? `Paid race limit for <#${channel.id}>: **${money(current)}**.`
                    : `<#${channel.id}> uses the default paid race limit: **${money(DEFAULT_PAID_LIMIT)}**.`);
            }

            if (['default', 'reset', 'off', 'none', '0'].includes(raw.toLowerCase())) {
                await channelSettings.setRaceLimit(channel.id, interaction.guild.id, 0);
                return reply(`Paid race limit for <#${channel.id}> is back to the default: **${money(DEFAULT_PAID_LIMIT)}**.`);
            }

            const amount = parsePrize(raw, 0);
            if (amount === null || amount < MIN_PRIZE || amount > MAX_LIMIT) {
                return reply(`Enter an amount between **${money(MIN_PRIZE)}** and **${money(MAX_LIMIT)}**, like \`500m\` or \`1b\`.`);
            }
            await channelSettings.setRaceLimit(channel.id, interaction.guild.id, amount);
            return reply(`Paid race limit for <#${channel.id}> is now **${money(amount)}**.\n`
                + `• \`spr all\` uses your balance, up to this amount.\n`
                + `• \`spr\` entry fees can't be higher than this.\n`
                + `• \`srace\` and \`sice\` are not affected.`);
        } catch (error) {
            console.error('[FUNECONOMY] Race limit update failed:', error);
            return reply('The race limit could not be saved. Please try again later.');
        }
    }
};
