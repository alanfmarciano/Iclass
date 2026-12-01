// ---------------------------------------------------------------------------
// Rotas públicas da fase 3 (sem login; fora de /api/admin e do aluno, então fora do
// adminRbacGuard). Contrato ordem_no_createApp do plano: montadas logo depois do
// setupModeRoutes e antes de commonRoutes e privacy.js. Abrem em qualquer aparelho, por
// http e por https, e não gravam nada. Cada subetapa acrescenta a sua num bloco próprio
// (P4-S11 e P6-S10 no plano); rota nova ganha linha em test/backend/public-routes.test.js.
//
// GET /iclass-licencas.txt               licença de uso e avisos de terceiros (A21b /
//                                        P6-S10: OPS-21, CRIT-12)
// GET /api/public/certificates/:codigo   validação do certificado (B16 / P4-S11, FUN-07;
//                                        D14 do P4)
//
// Licenças: a licença de uso do IClass e os avisos de terceiros, em texto puro, para a
// página /licencas (do React) e para quem quiser guardar o arquivo. O texto vem do
// LICENSE.txt e do THIRD_PARTY_NOTICES.txt da pasta do programa (utils/license.js).
//
// Validação do certificado:
// - o código como está no papel: 'IC-XXXX-XXXX-XXXX' (sem diferenciar maiúscula, com ou
//   sem hífens, O lido como 0 e I/L como 1) ou o antigo 'CERT-...'. Fora disso, 400;
// - 30 consultas por minuto por IP (utils/rateLimit.js); acima, 429 com Retry-After. Com
//   60 bits de código, ninguém acha um certificado por tentativa;
// - responde só o que está impresso e a situação: { valido, situacao ('Emitido' ou
//   'Cancelado'), codigo, nome (null quando o cadastro foi anonimizado ou apagado),
//   nomeDisponivel, curso, cargaHoraria, dataConclusao, escola, emitidoEm, formatoAntigo }.
//   Nunca o e-mail, quem emitiu nem o motivo do cancelamento. Código que não existe:
//   404 { valido: false };
// - só lê: nada é gravado (nem auditoria; a consulta é pública por natureza).
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const { normalizeIp } = require('../middlewares.js');
const rateLimit = require('../utils/rateLimit.js');
const certificates = require('../utils/certificates.js');
const license = require('../utils/license.js');

const CERTIFICATE_LOOKUP_LIMIT = Object.freeze({ max: 30, windowMs: 60 * 1000 });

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

    router.get('/api/public/certificates/:codigo', (req, res) => {
        res.set('Cache-Control', 'no-store');
        const ip = normalizeIp(req.ip || (req.socket && req.socket.remoteAddress) || '') || 'desconhecido';
        const limit = rateLimit.hit(`public-certificate:${ip}`, CERTIFICATE_LOOKUP_LIMIT);
        if (!limit.allowed) {
            const seconds = Math.max(1, Math.ceil(limit.retryAfterMs / 1000));
            res.set('Retry-After', String(seconds));
            return res.status(429).json({
                valido: false,
                code: 'rate_limited',
                retryAfterSeconds: seconds,
                error: `Muitas consultas seguidas. Tente de novo em ${seconds} segundo${seconds === 1 ? '' : 's'}.`,
            });
        }
        const code = certificates.normalizeCertificateCode(String(req.params.codigo || ''));
        if (!code) {
            return res.status(400).json({
                valido: false,
                code: 'invalid_code',
                error: 'Código em formato inválido. Confira as letras e os números (exemplo: IC-7K3M-Q9XW-2HDA).',
            });
        }
        const cert = certificates.findCertificateByCode(db.memory, code);
        if (!cert) {
            return res.status(404).json({ valido: false, code: 'not_found', codigo: code, error: 'Nenhum certificado com este código.' });
        }
        return res.json(certificates.publicCertificateView(db.memory, cert));
    });

    return router;
}

module.exports = createPublicRouter();
module.exports.createPublicRouter = createPublicRouter;
module.exports.CERTIFICATE_LOOKUP_LIMIT = CERTIFICATE_LOOKUP_LIMIT;
