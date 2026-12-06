// ---------------------------------------------------------------------------
// Envio de arquivo pelo painel do instrutor: o multer em data/uploads com o limite de
// tamanho da configuração, as mensagens em português do envio recusado, a resposta à
// falha do disco e a conferência do arquivo recebido. Moravam no corpo do admin.js; na
// divisão por domínio (fase 4, F1b; ENG-11, decisão D10 do G5) vieram para cá, porque
// servem a vários roteadores (comprovante de justificativa, conteúdo, Biblioteca,
// recuperação, importar alunos e notas, pacote de curso). Continuam chegando a eles como
// dependência, pelo admin.js (createAdmin<Domínio>Router({ uploadForRequest, ... })),
// como o desenho do G5 pede ("helpers de upload por deps").
// ---------------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { sendInternalError } = require('../middlewares.js');
const fileStore = require('./storage.js');
const settingsUtil = require('./settings.js');
const runtimePaths = require('../runtimePaths.js');
const { isBlockedUploadName, validateUploadedFile } = require('./uploadSecurity.js');

const uploadDir = runtimePaths.UPLOADS_DIR;
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
    }
});
function uploadForRequest() {
    const maxSizeMb = Number(settingsUtil.getSettings().upload.maxSizeMb || 50);
    return multer({
        storage,
        limits: { fileSize: maxSizeMb * 1024 * 1024, files: 1, fields: 30 },
        fileFilter: (req, file, cb) => {
            if (isBlockedUploadName(file.originalname)) return cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname));
            cb(null, true);
        }
    });
}

// Mensagem do envio recusado em português (o multer responde em inglês: "Unexpected
// field", "File too large"). O tipo bloqueado (.exe, .bat...) chega como LIMIT_UNEXPECTED_FILE.
const UPLOAD_ERROR_MESSAGES = {
    LIMIT_UNEXPECTED_FILE: 'tipo de arquivo não permitido.',
    LIMIT_FILE_SIZE: 'arquivo maior que o limite de envio.',
    LIMIT_FILE_COUNT: 'envie um arquivo por vez.',
    LIMIT_PART_COUNT: 'envio com partes demais.',
    LIMIT_FIELD_COUNT: 'envio com campos demais.',
    LIMIT_FIELD_KEY: 'nome de campo grande demais.',
    LIMIT_FIELD_VALUE: 'campo grande demais.',
};
function uploadErrorMessage(err) {
    const detail = (err && UPLOAD_ERROR_MESSAGES[err.code]) || 'o arquivo não pôde ser recebido.';
    return `Erro no upload: ${detail}`;
}

// Erro do próprio envio: recusa do multer (tipo, tamanho, campos) ou formulário que o
// pedido estragou (cortado no meio, conexão caída, cabeçalho multipart inválido; as
// mensagens são as do busboy e do multer). O resto é falha do servidor ao gravar o
// arquivo recebido (disco cheio, pasta de envios sem permissão ou presa por outro
// programa no Windows).
const UPLOAD_REQUEST_ERROR = /^(Unexpected end of (form|file)|Malformed |Multipart: |Unsupported content type|Missing Content-Type|Request (aborted|closed|error)$|aborted$)/;
function isUploadRequestError(err) {
    if (!err) return false;
    if (err instanceof multer.MulterError || err.name === 'MulterError') return true;
    if (err.code === 'ECONNRESET' || err.code === 'ECONNABORTED') return true;
    return UPLOAD_REQUEST_ERROR.test(String(err.message || ''));
}

// Resposta ao erro do multer: o envio recusado responde 400 em português; a falha do
// disco responde o 500 com o código do erro e o stack no crash.log. Antes ela virava 400
// "Erro no upload: o arquivo não pôde ser recebido.", sem código e sem registro, e o
// professor e o suporte ficavam sem saber que o disco encheu (ENG-04).
function sendUploadError(err, req, res) {
    if (isUploadRequestError(err)) return res.status(400).json({ error: uploadErrorMessage(err) });
    return sendInternalError(err, req, res, 'Falha ao gravar no disco o arquivo enviado.');
}

// `discard`: apaga o arquivo recusado em vez de mandá-lo para a lixeira (arquivo de
// backup leva o banco inteiro e não pode reaparecer pela lixeira, SEG-X1).
function rejectInvalidUpload(req, res, { discard = false } = {}) {
    const result = validateUploadedFile(req.file);
    if (result.valid) return false;
    try {
        if (discard) fs.rmSync(req.file.path, { force: true });
        else fileStore.moveToTrash(req.file.path, { originalName: req.file.originalname });
    } catch (e) {}
    res.status(400).json({ error: result.reason });
    return true;
}

module.exports = {
    uploadDir,
    uploadForRequest,
    uploadErrorMessage,
    isUploadRequestError,
    sendUploadError,
    rejectInvalidUpload,
};
