// Rotas públicas fora de /api/admin e do aluno (fase 3, contrato ordem_no_createApp do
// plano: montadas logo depois do setupModeRoutes). Abrem sem login, em qualquer aparelho,
// por http e por https, e não gravam nada.
// - GET /iclass-licencas.txt (A21b / P6-S10: OPS-21, CRIT-12): a licença de uso do IClass e
//   os avisos de terceiros, em texto puro, para a página /licencas (do React) e para quem
//   quiser guardar o arquivo. O texto vem do LICENSE.txt e do THIRD_PARTY_NOTICES.txt da
//   pasta do programa (utils/license.js). O certificado (P4-S11) entra aqui também.
const express = require('express');
const license = require('../utils/license.js');

function createPublicRouter(options = {}) {
    const router = express.Router();
    const textFor = typeof options.licensesText === 'function' ? options.licensesText : () => license.licensesText();

    router.get('/iclass-licencas.txt', (req, res) => {
        res.set('Cache-Control', 'no-cache');
        res.set('X-Content-Type-Options', 'nosniff');
        res.set('Content-Security-Policy', "default-src 'none'; sandbox");
        res.type('text/plain; charset=utf-8');
        res.send(textFor());
    });

    return router;
}

module.exports = createPublicRouter();
module.exports.createPublicRouter = createPublicRouter;
