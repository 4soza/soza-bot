const { startCommand } = require('../race');

// sice <hadiah> [pemenang 1-3], mis. "sice 1b 3" atau "sice 1b (3)".
module.exports = {
    name: 'ice',
    aliases: ['thinice'],
    async execute(message, args, client) {
        return startCommand(message, args, client);
    }
};
