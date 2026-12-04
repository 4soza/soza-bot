/*
 * Based on OwO Bot by Christopher Thai, CC BY-NC-SA 4.0
 * (https://github.com/ChristopherBThai/Discord-OwO-Bot), adapted for this bot.
 *
 * Satu pintu untuk semua tombol battle/weapon (customId diawali "fbattle:"):
 *   fbattle:accept|decline:<senderId>:<receiverId>   battle teman
 *   fbattle:wp|wpf|wps|wph:...                         daftar senjata (halaman, filter, sort, bantuan)
 *   fbattle:rr:<confirm|cancel|again>:<ownerId>:<uwid> reroll senjata
 */
const emojis = require('../customEmoji');
const { MessageFlags } = require('discord.js');
const friend = require('./battleFriend.js');
const weaponDb = require('./weaponDb.js');
const weaponView = require('./weaponView.js');
const { userName } = require('./commandUtil.js');
const Economy = require('../../models/funeconomy/economy');
const teamUtil = require('./teamUtil.js');
const teamView = require('./teamView.js');
const challengeDb = require('./challengeDb.js');
const cfg = require('../config');
const { EXPIRED_COLOR } = require('../gameExpiry');
const crateDb = require('./crateDb.js');

const BUTTON_PREFIX = friend.BUTTON_PREFIX;
const ephemeral = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

const parseRank = (text) => (text === 'x' || text === undefined ? undefined : parseInt(text, 10));
const parseWid = (text) => parseInt(text, 10) || undefined;

async function refreshWeaponList(interaction, ownerId, options) {
	const message = await weaponView.listMessage(ownerId, userName(interaction.guild, interaction.user), options);
	if (!message) return interaction.update({ components: [] });
	return interaction.update({ components: message.components, flags: message.flags });
}

/* fbattle:wp:<owner>:<sort>:<wid>:<rank>:<page>:<act> */
async function handleWeaponPage(interaction, parts) {
	const [, , ownerId, sort, wid, rank, pageText, act] = parts;
	if (interaction.user.id !== ownerId) return ephemeral(interaction, "This isn't your weapon list!");
	const current = parseInt(pageText, 10) || 0;
	const page = { first: 0, prev: current - 1, next: current + 1, last: -1 }[act] ?? current;
	return refreshWeaponList(interaction, ownerId, { page, sort, wid: parseWid(wid), rank: parseRank(rank) });
}

/* fbattle:wpf:<owner>:<sort>:<wid>:<rank>  - filter rarity berganti: None > Common > ... > Fabled > None */
async function handleWeaponFilter(interaction, parts) {
	const [, , ownerId, sort, wid, rank] = parts;
	if (interaction.user.id !== ownerId) return ephemeral(interaction, "This isn't your weapon list!");
	const current = parseRank(rank);
	const next = current === undefined ? 0 : (current + 1 >= weaponView.RANK_NAMES.length ? undefined : current + 1);
	return refreshWeaponList(interaction, ownerId, { page: 0, sort, wid: parseWid(wid), rank: next });
}

/* fbattle:wps:<owner>:<wid>:<rank>  - select menu urutan */
async function handleWeaponSort(interaction, parts) {
	const [, , ownerId, wid, rank] = parts;
	if (interaction.user.id !== ownerId) return ephemeral(interaction, "This isn't your weapon list!");
	return refreshWeaponList(interaction, ownerId, { page: 0, sort: interaction.values?.[0], wid: parseWid(wid), rank: parseRank(rank) });
}

async function handleWeaponHelp(interaction, parts) {
	if (interaction.user.id !== parts[2]) return ephemeral(interaction, "This isn't your weapon list!");
	return ephemeral(interaction, weaponView.helpText());
}

async function handleReroll(interaction, parts) {
	const [, , action, ownerId, uwidText] = parts;
	const uwid = parseInt(uwidText, 10);
	if (interaction.user.id !== ownerId) return ephemeral(interaction, "This isn't your reroll!");
	const name = userName(interaction.guild, interaction.user);
	const doc = await weaponDb.getWeaponDoc(uwid, ownerId);
	const current = weaponDb.parseWeapon(doc);
	const next = weaponDb.pendingWeapon(doc);
	if (!current || !next) {
		return interaction.update({ content: 'This reroll is no longer active.', components: [] });
	}

	if (action === 'confirm') {
		const saved = await weaponDb.confirmReroll(ownerId, uwid);
		const msg = weaponView.rerollMessage(ownerId, name, current, next, { disabled: true, color: 0x00ff00, shards: await crateDb.getShards(ownerId) });
		if (!saved) msg.content = 'Failed to change weapon stats!';
		return interaction.update(msg);
	}
	if (action === 'cancel') {
		await weaponDb.cancelReroll(ownerId, uwid);
		return interaction.update(weaponView.rerollMessage(ownerId, name, current, next, { disabled: true, color: 0xff0000, shards: await crateDb.getShards(ownerId) }));
	}
	if (action === 'again') {
		const type = doc.pending.type;
		const result = await weaponDb.startReroll(ownerId, uwid, type);
		if (result.error === 'shards') {
			return interaction.update(weaponView.rerollMessage(ownerId, name, current, next, { note: `You don't have enough ${emojis.shard()} Weapon Shards!`, color: 0xff0000, shards: await crateDb.getShards(ownerId) }));
		}
		if (result.error) return interaction.update({ content: 'This reroll is no longer active.', components: [] });
		return interaction.update(weaponView.rerollMessage(ownerId, name, result.weapon, result.next, { shards: result.shards }));
	}
}

/* fbattle:sw:<sell|cancel>:<owner>:<rankIndex>  - konfirmasi jual senjata per rank */
async function handleWeaponSell(interaction, parts) {
	const [, , action, ownerId, rankText] = parts;
	const rank = parseInt(rankText, 10);
	if (interaction.user.id !== ownerId) return ephemeral(interaction, "This isn't your sell!");
	const current = await weaponDb.findRankWeapons(ownerId, rank);
	if (action === 'cancel') {
		return interaction.update({ ...weaponView.sellMessage(ownerId, rank, current, { disabled: true, color: EXPIRED_COLOR, withFile: false }) });
	}
	const removed = await weaponDb.removeRank(ownerId, rank);
	if (!removed.deleted) {
		return interaction.update({ ...weaponView.sellMessage(ownerId, rank, [], { disabled: true, color: 0xff0000, result: 'You do not have any weapons of that rank to sell!', withFile: false }) });
	}
	const price = weaponDb.SELL_PRICES[removed.rank] * removed.deleted;
	await Economy.add(ownerId, price);
	const cash = require('../config').CASH_EMOJI;
	const rankEmoji = removed.weapons[0].rank.emoji;
	// Seperti OwO: setelah dijual, pesan konfirmasi diganti jadi teks biasa (tanpa embed, tombol, dan gambar).
	const icons = removed.weapons.slice(0, 40).map((w) => w.emoji).join('');
	const more = removed.weapons.length > 40 ? ` +${removed.weapons.length - 40}` : '';
	return interaction.update({
		content: `**🔪 | ${userName(interaction.guild, interaction.user)}** sold **${removed.deleted}** ${rankEmoji} ${removed.rank} weapons for **${price.toLocaleString('en-US')}** ${cash}!\n**|** Sold: ${icons}${more}`,
		embeds: [], components: [], attachments: [], allowedMentions: { parse: [] }
	});
}

/* fbattle:sw1:<sell|cancel>:<owner>:<uwid>  - konfirmasi jual satu senjata */
async function handleSingleSell(interaction, parts) {
	const [, , action, ownerId, uwid] = parts;
	if (interaction.user.id !== ownerId) return ephemeral(interaction, "This isn't your sell!");
	const name = userName(interaction.guild, interaction.user);
	const doc = await weaponDb.getWeaponDoc(uwid, ownerId);
	const weapon = weaponDb.parseWeapon(doc);
	const gone = (text) => interaction.update({ content: `**🚫 | ${name}**, ${text}`, embeds: [], components: [], attachments: [], allowedMentions: { parse: [] } });
	if (!weapon) return gone('I could not find that weapon!');
	if (action === 'cancel') {
		return interaction.update({ ...weaponView.sellOneMessage(ownerId, weapon, { disabled: true, color: EXPIRED_COLOR, withFile: false }) });
	}
	const result = await weaponDb.removeWeapon(ownerId, uwid);
	if (result.error === 'equipped') return gone('please unequip the weapon to sell it!');
	if (result.error === 'unsellable') return gone('This weapon cannot be sold!');
	if (result.error === 'favorite') return gone('unfavorite this weapon to sell it!');
	if (result.error) return gone('I could not find that weapon!');
	const price = weaponDb.SELL_PRICES[result.weapon.rank.name];
	await Economy.add(ownerId, price);
	return interaction.update({
		content: `**🔪 | ${name}** sold ${result.weapon.rank.emoji}${result.weapon.emoji} **${result.weapon.name}** for **${cfg.CASH_EMOJI} ${price.toLocaleString('en-US')}**`,
		embeds: [], components: [], attachments: [], allowedMentions: { parse: [] }
	});
}

const avatarOf = (user) => user.displayAvatarURL?.({ extension: 'png', size: 128 });
const BUSY = `You cannot change your team while you have a pending battle! Use \`${cfg.PREFIX}db\` to decline`;

/* Perbarui pesan team asli (kalau masih ada) setelah pengaturan berubah */
async function refreshTeamMessage(interaction, ownerId, msgId) {
	try {
		const doc = await teamUtil.getTeamDoc(ownerId);
		const page = await teamView.teamPage(ownerId, userName(interaction.guild, interaction.user), avatarOf(interaction.user), doc?.active || 0);
		if (!page || !msgId || msgId === '0') return;
		const msg = await interaction.channel.messages.fetch(msgId);
		await msg.edit({ ...page, allowedMentions: { parse: [] } });
	} catch { /* pesan sudah dihapus */ }
}

/* fbattle:tv:<owner>:<index>:<prev|next|star|gear>  - tombol di pesan team */
async function handleTeamView(interaction, parts) {
	const [, , ownerId, indexText, act] = parts;
	if (interaction.user.id !== ownerId) return ephemeral(interaction, "This isn't your team!");
	let index = parseInt(indexText, 10) || 0;
	const name = userName(interaction.guild, interaction.user);
	if (act === 'gear') {
		const message = await teamView.settingsMessage(ownerId, { msgId: interaction.message.id });
		if (!message) return ephemeral(interaction, "You don't have a team!");
		return interaction.reply({ ...message, flags: message.flags | MessageFlags.Ephemeral });
	}
	if (act === 'star') {
		if (await challengeDb.inBattle(ownerId)) return ephemeral(interaction, BUSY);
		await teamUtil.setActive(ownerId, index + 1);
	} else if (act === 'prev') index -= 1;
	else if (act === 'next') index += 1;
	const page = await teamView.teamPage(ownerId, name, avatarOf(interaction.user), index);
	if (!page) return interaction.update({ components: [] });
	return interaction.update(page);
}

/* fbattle:tsa|tss|tsp:...  - pengaturan team (ephemeral) */
async function handleTeamSettings(interaction, parts) {
	const kind = parts[1];
	const [, , ownerId, msgId] = parts;
	if (interaction.user.id !== ownerId) return ephemeral(interaction, "This isn't your team!");
	let page = parseInt(parts[4], 10) || 0;
	let notice;
	if (kind === 'tsp') {
		page = Math.max(0, page);
	} else {
		if (await challengeDb.inBattle(ownerId)) return ephemeral(interaction, BUSY);
		const value = interaction.values?.[0];
		if (kind === 'tsa') {
			await teamUtil.setActive(ownerId, parseInt(value, 10) + 1);
			notice = '✅ Active battle team changed!';
		} else {
			const result = await teamUtil.setSlot(ownerId, parseInt(parts[5], 10), value === 'none' ? null : value);
			if (result.error === 'last') notice = '⚠️ You need to keep at least one animal in the team!';
			else if (result.error) notice = '⚠️ You can not use that animal!';
			else notice = '✅ Team updated!';
		}
		await refreshTeamMessage(interaction, ownerId, msgId);
	}
	const message = await teamView.settingsMessage(ownerId, { page, msgId, notice });
	if (!message) return interaction.update({ components: [] });
	return interaction.update({ components: message.components });
}

/* fbattle:cv:<owner>:<crateMessageId>:<index>:<act>  - detail senjata hasil buka crate */
const crateExpiryTimers = new Set();
/** Setelah 10 menit sejak crate dibuka, detail senjata jadi abu-abu dan tombolnya mati. */
function scheduleCrateExpiry(interaction, ownerId, crateMessageId, opened) {
	if (crateExpiryTimers.has(crateMessageId)) return;
	crateExpiryTimers.add(crateMessageId);
	const wait = Math.max(0, opened.at + crateDb.OPENED_TTL_MS - Date.now());
	const timer = setTimeout(async () => {
		crateExpiryTimers.delete(crateMessageId);
		try {
			const msg = await interaction.message.fetch();
			const star = JSON.stringify(msg.components).match(/fbattle:cv:\d+:\d+:(\d+):star/);
			const index = star ? parseInt(star[1], 10) : 0;
			const view = await weaponView.crateViewMessage(ownerId, weaponView.ownerTag(interaction.user), opened.uwids, index, crateMessageId, true);
			if (view) await msg.edit({ components: view.components, flags: view.flags });
		} catch { /* pesan sudah dihapus */ }
	}, wait);
	timer.unref?.();
}

async function handleCrateView(interaction, parts) {
	const [, , ownerId, crateMessageId, indexText, act] = parts;
	if (interaction.user.id !== ownerId) return ephemeral(interaction, "This isn't your crate!");
	const opened = crateDb.recallOpen(crateMessageId);
	if (!opened || opened.userId !== ownerId) return ephemeral(interaction, 'These crate results are no longer available. Use `' + cfg.PREFIX + 'weapon {weaponID}` to see a weapon.');
	let index = parseInt(indexText, 10) || 0;
	const total = opened.uwids.length;
	if (act === 'star') {
		const doc = await weaponDb.getWeaponDoc(opened.uwids[index], ownerId);
		if (doc) await weaponDb.setFavorite(ownerId, opened.uwids[index], !doc.favorite);
	} else if (act === 'first') index = 0;
	else if (act === 'prev') index -= 1;
	else if (act === 'next') index += 1;
	else if (act === 'last') index = total - 1;
	const message = await weaponView.crateViewMessage(ownerId, weaponView.ownerTag(interaction.user), opened.uwids, index, crateMessageId);
	if (!message) return ephemeral(interaction, 'That weapon no longer exists.');
	// Tombol 🔍 menggantikan pesan crate dengan detail senjata (seperti OwO); tombol halaman memperbarui pesan yang sama.
	if (act === 'open') scheduleCrateExpiry(interaction, ownerId, crateMessageId, opened);
	return interaction.update({ components: message.components, flags: message.flags });
}

async function handleButton(interaction) {
	const parts = interaction.customId.split(':');
	try {
		if (parts[1] === 'accept' || parts[1] === 'decline') return await friend.handleButton(interaction);
		if (parts[1] === 'wp') return await handleWeaponPage(interaction, parts);
		if (parts[1] === 'wpf') return await handleWeaponFilter(interaction, parts);
		if (parts[1] === 'wps') return await handleWeaponSort(interaction, parts);
		if (parts[1] === 'wph') return await handleWeaponHelp(interaction, parts);
		if (parts[1] === 'cv') return await handleCrateView(interaction, parts);
		if (parts[1] === 'rr') return await handleReroll(interaction, parts);
		if (parts[1] === 'sw') return await handleWeaponSell(interaction, parts);
		if (parts[1] === 'sw1') return await handleSingleSell(interaction, parts);
		if (parts[1] === 'tv') return await handleTeamView(interaction, parts);
		if (['tsa', 'tss', 'tsp'].includes(parts[1])) return await handleTeamSettings(interaction, parts);
	} catch (error) {
		console.error('[BATTLE] button failed:', error);
		if (!interaction.replied && !interaction.deferred) {
			await interaction.reply({ content: 'Something went wrong... Try again!', flags: MessageFlags.Ephemeral }).catch(() => {});
		}
	}
}

module.exports = { BUTTON_PREFIX, handleButton };
