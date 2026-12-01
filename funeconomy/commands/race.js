const { startCommand } = require('../race');

// srace <hadiah> [pemenang 1-3], mis. "srace 1b 3" atau "srace 1b (3)". Balapan hewan; "sice" = Thin Ice.
module.exports = {
    name: 'race',
    aliases: ['balap', 'lomba'],
    async execute(message, args, client) {
        return startCommand(message, args, client, 'race');
    }
};
