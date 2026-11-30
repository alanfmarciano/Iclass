// ---------------------------------------------------------------------------
// Rotas públicas da fase 3 (sem login; fora de /api/admin, então fora do adminRbacGuard).
// Cada subetapa acrescenta a sua num bloco próprio (P4-S11 e P6-S10 no plano).
//
// GET /api/public/certificates/:codigo   validação do certificado (B16 / P4-S11, FUN-07;
//                                        D14 do P4)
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

const router = express.Router();

const CERTIFICATE_LOOKUP_LIMIT = Object.freeze({ max: 30, windowMs: 60 * 1000 });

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

module.exports = router;
module.exports.CERTIFICATE_LOOKUP_LIMIT = CERTIFICATE_LOOKUP_LIMIT;
