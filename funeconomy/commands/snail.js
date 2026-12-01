const { startCommand } = require('../snail');

module.exports = {
    name: 'snail',
    aliases: ['snailgarden'],
    async execute(message, args, client) {
        return startCommand(message, args, client);
    }
};
