const { startCommand } = require('../race');

// sprace <biaya masuk> [pemenang 1-3], mis. "sprace 1m 3". Balapan berbayar: tiap pemain (termasuk host) membayar
// biaya masuk, dan semua bayaran masuk ke hadiah.
module.exports = {
    name: 'prace',
    aliases: ['racebet', 'paidrace'],
    async execute(message, args, client) {
        return startCommand(message, args, client, 'paid');
    }
};
