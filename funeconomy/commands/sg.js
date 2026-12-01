const { startCommand } = require('../snail');
const { isAmountToken } = require('../utils');

// "ssg" juga dipakai orang sebagai singkatan lain di chat, jadi bot hanya menanggapi kalau ada taruhannya
// (mis. "ssg 100" atau "ssg all"). "ssg" saja atau "ssg halo" diabaikan tanpa membalas apa pun.
module.exports = {
    name: 'sg',
    ignore(args) {
        return args.length === 0 || !isAmountToken(args[0]);
    },
    async execute(message, args, client) {
        if (this.ignore(args)) return;
        return startCommand(message, args, client);
    }
};
