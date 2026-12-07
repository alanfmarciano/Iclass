const crypto = require('crypto');
const net = require('net');
const express = require('express');
const db = require('../database.js');
const { recordAudit } = require('../utils/audit.js');
const { issueAdminSession, normalizeIp, SERVER_INSTANCE_ID } = require('../middlewares.js');
const { DEMO_ACCOUNTS } = require('../utils/demoAccounts.js');
const { createStudentSession, revokeAdminSessions } = require('../utils/authSessions.js');
const { adminPasswordChangeState, passwordChanged } = require('../utils/passwordChange.js');
const { studentSessionProfile } = require('../utils/studentProfile.js');
const { isFullAdmin, isProfessorAccount, adminAccessSummary } = require('../utils/adminPermissions.js');
const setupState = require('../utils/setupState.js');
const { adminSessionPayload } = require('./adminAccounts.js');
const { passwordPolicyRefusal, validateNewPassword } = require('../utils/passwordPolicy.js');
const { recordLoginLog } = require('../utils/security.js');
const { isValidEmail } = require('../utils/students.js');
const { body, bool, str } = require('../utils/inputSchema.js');
const license = require('../utils/license.js');
const serverMode = require('../utils/serverMode.js');

const DEFAULT_TTL_MS = 60 * 60 * 1000;

function isLoopbackAddress(address) {
    const value = String(address || '').toLowerCase();
    return value === '127.0.0.1' || value === '::1' || value === '::ffff:127.0.0.1';
}

// Trilha N (N1b): o loopback como "este computador" nas rotas de configuração (acesso
// rápido local e modo administrativo local). No modo servidor (utils/serverMode.js) não
// vale: atrás do proxy (Caddy) todo pedido chega do loopback, e isso daria a qualquer
// visitante da internet o que só o computador do IClass recebe.
function isSetupLoopback(address) {
    return !serverMode.isServerMode() && isLoopbackAddress(address);
}

// --- Primeiro acesso (fase 3, A20 / P6-S6: OPS-09, UXI-04, SEG-21; D16 do P6) ----------
// GET /api/setup/state e POST /api/setup/first-admin, públicas e fora de /api/admin. Só
// valem no próprio computador do IClass: o endereço de quem conecta (o socket, nunca um
// cabeçalho) é de loopback, como no modo setup acima. Com TEST_MODE=1, os IPs de
// ICLASS_TEST_REMOTE_IPS contam como outro aparelho (a mesma regra de
// utils/networkPolicy.js), para conferir a recusa numa máquina só. No modo servidor
// (trilha N, N1b) nenhum pedido é deste computador (isSetupComputer false).
const FIRST_ADMIN_MAX_BODY_BYTES = 4 * 1024;
const FIRST_ADMIN_PATH = '/api/setup/first-admin';
const FIRST_ADMIN_NAME_MIN = 3;
const FIRST_ADMIN_NAME_MAX = 80;
const FIRST_ADMIN_SCHEMA = body({
    nome: str({ max: FIRST_ADMIN_NAME_MAX, nullable: true, label: 'seu nome' }),
    email: str({ max: 254, nullable: true, label: 'seu e-mail' }),
    senha: str({ max: 200, trim: false, nullable: true, label: 'senha' }),
    // Aceite da licença de uso (A21b / P6-S10, OPS-21): obrigatório na instalação nova.
    aceitarLicenca: bool({ nullable: true, label: 'aceite da licença' }),
});
const LICENSE_REQUIRED_MESSAGE = 'Para continuar, leia e aceite a licença de uso do IClass.';
const OTHER_DEVICE_MESSAGE = 'O primeiro acesso só funciona no computador onde o IClass foi instalado. Abra o IClass nele, pelo endereço http://localhost.';
const ALREADY_CONFIGURED_MESSAGE = 'O IClass já está configurado. Entre com a sua conta.';
const BOOTSTRAP_USED_MESSAGE = 'A conta admin@local já foi aberta com a senha temporária. Entre com ela na tela de entrada e escolha a senha nova.';

function normalizeAddress(value) {
    let ip = String(value || '').trim().toLowerCase();
    const zone = ip.indexOf('%');
    if (zone !== -1) ip = ip.slice(0, zone);
    if (ip.startsWith('::ffff:') && ip.includes('.')) ip = ip.slice(7);
    return ip;
}

// O Express casa a rota sem olhar maiúsculas nem a barra final: o leitor de 4 KB do
// server.js usa a mesma regra para não deixar passar /API/Setup/First-Admin/.
function isFirstAdminPath(pathname) {
    return String(pathname || '').toLowerCase().replace(/\/+$/, '') === FIRST_ADMIN_PATH;
}

function testRemoteAddresses() {
    if (process.env.TEST_MODE !== '1') return null;
    const list = String(process.env.ICLASS_TEST_REMOTE_IPS || '').split(',').map(normalizeAddress).filter(Boolean);
    return list.length ? new Set(list) : null;
}

function isSetupComputer(req) {
    if (serverMode.isServerMode()) return false;
    const ip = normalizeAddress(req && req.socket && req.socket.remoteAddress);
    if (!ip) return false;
    const remote = testRemoteAddresses();
    if (remote && remote.has(ip)) return false;
    return ip === '::1' || /^127\./.test(ip);
}

// Nome de máquina que só pode ser este computador: 'localhost' ou um IP literal de laço
// (127.0.0.0/8 ou ::1). Um nome qualquer que só COMEÇA com '127.' (127.0.0.1.site.example)
// é de DNS e pode apontar para cá por DNS rebinding, então não conta.
function isLoopbackHostname(hostname) {
    const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    if (host === 'localhost') return true;
    const kind = net.isIP(host);
    if (kind === 4) return host.startsWith('127.');
    if (kind === 6) return host === '::1';
    return false;
}

// Pedido de outra página aberta no navegador deste computador (um site qualquer mandando
// o formulário, ou um nome de DNS que passou a apontar para 127.0.0.1): o Host tem de ser
// localhost ou o IP de laço (o navegador manda o nome que está na barra de endereço) e,
// com Origin, só a do próprio IClass no loopback passa. O CORS já barra o JSON vindo de
// fora; isto vale também para o envio sem pré-consulta.
function hostnameOf(value) {
    try {
        return new URL(value).hostname;
    } catch (e) {
        return null;
    }
}

function isLocalHost(req) {
    const host = req.get('host');
    if (!host) return false;
    const hostname = hostnameOf(`http://${host}`);
    return hostname !== null && isLoopbackHostname(hostname);
}

function isLocalOrigin(req) {
    if (!isLocalHost(req)) return false;
    const origin = req.get('origin');
    if (!origin) return true;
    const hostname = hostnameOf(origin);
    return hostname !== null && isLoopbackHostname(hostname);
}

// Modo servidor (trilha N, N1b): não há "computador do IClass" para abrir. Até o código de
// primeiro acesso (N2), a entrada é pela admin@local com a senha temporária.
const SERVER_MODE_FIRST_ACCESS_MESSAGE = 'No servidor alugado, o primeiro acesso é pela tela de entrada: use a conta admin@local com a senha temporária do arquivo bootstrap-admin.txt, na pasta de dados do servidor (o docs/SERVIDOR.md mostra como ler), e escolha a senha nova.';

function otherDeviceMessage(req) {
    if (serverMode.isServerMode()) return SERVER_MODE_FIRST_ACCESS_MESSAGE;
    const port = req && req.socket && req.socket.localPort;
    return port ? OTHER_DEVICE_MESSAGE.replace('http://localhost', `http://localhost:${port}`) : OTHER_DEVICE_MESSAGE;
}

function firstAccessRefusal(state) {
    if (state.reason === 'conta-usada') return { status: 409, body: { error: BOOTSTRAP_USED_MESSAGE, code: 'bootstrap_in_use' } };
    return { status: 409, body: { error: ALREADY_CONFIGURED_MESSAGE, code: 'setup_done' } };
}

function firstAdminEmailError(email) {
    if (!email) return 'Informe o seu e-mail.';
    if (!isValidEmail(email) || /\.invalid$/i.test(email) || email === setupState.BOOTSTRAP_ADMIN_EMAIL) {
        return 'Informe um e-mail válido, como nome@escola.com.br.';
    }
    return null;
}

function constantTimeEqual(received, expected) {
    const left = Buffer.from(String(received || ''), 'utf8');
    const right = Buffer.from(String(expected || ''), 'utf8');
    if (left.length !== right.length || left.length === 0) return false;
    return crypto.timingSafeEqual(left, right);
}

function findAccountByEmail(accounts, email) {
    const expectedEmail = String(email || '').trim().toLowerCase();
    return (accounts || []).find(item => String(item?.email || '').trim().toLowerCase() === expectedEmail);
}

function normalizeStudentForQuickAccess(student) {
    const { password, ...safeStudent } = student;
    const classes = [];
    const courses = [];
    const rawClasses = Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student.studentClass ? [student.studentClass] : []);
    rawClasses.forEach(value => {
        const className = typeof value === 'string' ? value : String(value?.name || '');
        if (!className) return;
        const linkedClass = (db.memory.classes || []).find(item => item.name === className
            && (!value?.courseId || item.courseId === value.courseId));
        const courseId = typeof value === 'object' && value?.courseId ? value.courseId : linkedClass?.courseId || null;
        const period = typeof value === 'object' && value?.period ? value.period : linkedClass?.period || student.period || null;
        const course = courseId ? (db.memory.courses || []).find(item => item.id === courseId) : null;
        if (course && (course.deleted === true || course.status === 'deleted' || course.status === 'inactive' || course.deletedAt)) return;
        classes.push({ name: className, courseId, period });
        if (course && !courses.some(item => item.id === course.id)) {
            courses.push({ id: course.id, name: course.name, description: course.description, className });
        }
    });
    safeStudent.classes = classes;
    safeStudent.courses = courses;
    safeStudent.studentClass = classes[0]?.name || '';
    return safeStudent;
}

// Troca de senha pedida, como no login e no whoami (adminAccounts.js adminSessionPayload):
// o que vale agora e o motivo, para a tela já mostrar a senha atual quando ela é pedida.
function passwordChangeFields(admin) {
    const state = adminPasswordChangeState(admin);
    return { mustChangePassword: state.required === true, ...(state.required ? { passwordChangeReason: state.reason } : {}) };
}

function createSetupModeRouter(options = {}) {
    const router = express.Router();
    const enabled = options.enabled !== undefined ? options.enabled : process.env.ICLASS_ADMIN_SETUP_MODE === '1';
    const expectedToken = options.setupToken !== undefined ? options.setupToken : process.env.ICLASS_ADMIN_SETUP_TOKEN;
    const now = options.now || Date.now;
    const startedAt = options.startedAt !== undefined ? options.startedAt : now();
    const ttlMs = options.ttlMs || DEFAULT_TTL_MS;
    let consumed = false;

    function validateLocalToken(req, res) {
        const remoteAddress = req.socket && req.socket.remoteAddress;
        if (!enabled || !expectedToken) {
            res.status(404).json({ error: 'Acesso rápido local indisponível.' });
            return false;
        }
        if (!isSetupLoopback(remoteAddress)) {
            res.status(403).json({ error: 'Acesso permitido somente neste computador.' });
            return false;
        }
        if (now() - startedAt > ttlMs) {
            res.status(410).json({ error: 'Autorização local expirada. Reinicie a opção 5.' });
            return false;
        }
        if (!constantTimeEqual(req.body && req.body.token, expectedToken)) {
            res.status(403).json({ error: 'Autorização local inválida.' });
            return false;
        }
        return true;
    }

    router.post('/api/setup/quick-session', async (req, res) => {
        if (!validateLocalToken(req, res)) return;
        const profile = String(req.body?.profile || '').trim().toLowerCase();
        if (!['admin', 'professor', 'student'].includes(profile)) {
            return res.status(400).json({ error: 'Perfil de acesso rápido inválido.' });
        }

        const remoteAddress = req.socket && req.socket.remoteAddress;
        let response;
        let actorEmail;
        if (profile === 'student') {
            const expectedStudent = DEMO_ACCOUNTS.student;
            const student = findAccountByEmail(db.memory.students, expectedStudent.email);
            const studentStatus = String(student?.status || '').trim().toLowerCase();
            if (!student || !['ativo', 'active'].includes(studentStatus)) {
                return res.status(404).json({ error: `A conta oficial de aluno ${expectedStudent.email} não está cadastrada ou ativa.` });
            }
            const email = String(student.email).trim().toLowerCase();
            const clientIp = normalizeIp(remoteAddress);
            // Só o hash do token fica no servidor; origin 'setup': a sessão do acesso rápido
            // local só pode voltar depois de um reinício com o modo setup ligado.
            const sessionToken = createStudentSession(db.memory, email, { ip: clientIp, now: now(), origin: 'setup' });
            student.lastLoginAt = now();
            student.lastLoginIp = clientIp;
            actorEmail = email;
            response = {
                sessionType: 'student', role: 'student', email,
                student: studentSessionProfile(normalizeStudentForQuickAccess(student)), sessionToken, instanceId: SERVER_INSTANCE_ID,
                localSetupMode: true,
            };
        } else {
            const expectedAccount = DEMO_ACCOUNTS[profile];
            const admin = findAccountByEmail(db.memory.admins, expectedAccount.email);
            // Papéis (FUN-13): o perfil 'admin' só abre a conta de administrador pleno; uma
            // conta de Secretaria ou Coordenação com o e-mail de demonstração não serve.
            const hasExpectedRole = profile === 'professor' ? isProfessorAccount(admin) : isFullAdmin(admin);
            if (!admin || !hasExpectedRole) {
                return res.status(404).json({ error: `A conta oficial de ${profile === 'professor' ? 'professor' : 'administrador'} ${expectedAccount.email} não está cadastrada corretamente.` });
            }
            actorEmail = String(admin.email).trim().toLowerCase();
            response = {
                sessionType: 'admin', email: actorEmail, name: admin.name || '', role: admin.role || 'admin',
                assignedSchoolIds: Array.isArray(admin.assignedSchoolIds) ? admin.assignedSchoolIds : [],
                assignedCourseIds: Array.isArray(admin.assignedCourseIds) ? admin.assignedCourseIds : [],
                assignedClasses: Array.isArray(admin.assignedClasses) ? admin.assignedClasses : [],
                additionalPermissions: Array.isArray(admin.additionalPermissions) ? admin.additionalPermissions : [],
                // Mesmos campos do admin-login e do whoami (D18 do P4).
                ...adminAccessSummary(admin),
                ...passwordChangeFields(admin),
                sessionToken: issueAdminSession(actorEmail, { origin: 'setup' }), instanceId: SERVER_INSTANCE_ID, localSetupMode: true,
            };
        }

        // Mesmo registro de antes (type/profile/actorEmail/at em ISO), pelo recordAudit.
        const quickAt = Date.now();
        recordAudit(db.memory, { req, actor: actorEmail, action: 'local_quick_login', category: 'security' }, {
            timestamp: quickAt,
            legacy: { type: 'local_quick_login', profile, actorEmail, at: new Date(quickAt).toISOString() },
        });
        await db.save();
        res.json(response);
    });

    router.post('/api/setup/admin-session', async (req, res) => {
        if (!enabled || !expectedToken) return res.status(404).json({ error: 'Modo administrativo local indisponível.' });
        const remoteAddress = req.socket && req.socket.remoteAddress;
        if (!isSetupLoopback(remoteAddress)) return res.status(403).json({ error: 'Acesso permitido somente neste computador.' });
        if (consumed) return res.status(410).json({ error: 'Autorização administrativa já utilizada.' });
        if (now() - startedAt > ttlMs) return res.status(410).json({ error: 'Autorização administrativa expirada.' });
        if (!constantTimeEqual(req.body && req.body.token, expectedToken)) {
            return res.status(403).json({ error: 'Autorização administrativa inválida.' });
        }

        const eligibleAdmins = (db.memory.admins || []).filter(account => account && account.email && isFullAdmin(account));
        const admin = eligibleAdmins.find(account => account.mustChangePassword !== true) || eligibleAdmins[0];
        if (!admin) return res.status(503).json({ error: 'Nenhuma conta administradora disponível.' });

        consumed = true;
        const sessionToken = issueAdminSession(admin.email, { origin: 'setup' });
        const setupAt = Date.now();
        recordAudit(db.memory, { req, actor: admin, action: 'admin_local_setup_login', category: 'security', targetEmail: admin.email }, {
            timestamp: setupAt,
            legacy: { type: 'admin_local_setup_login', actorEmail: admin.email, at: new Date(setupAt).toISOString() },
        });
        await db.save();

        res.json({
            email: admin.email,
            name: admin.name || '',
            role: admin.role || 'admin',
            assignedSchoolIds: Array.isArray(admin.assignedSchoolIds) ? admin.assignedSchoolIds : [],
            assignedCourseIds: Array.isArray(admin.assignedCourseIds) ? admin.assignedCourseIds : [],
            assignedClasses: Array.isArray(admin.assignedClasses) ? admin.assignedClasses : [],
            additionalPermissions: Array.isArray(admin.additionalPermissions) ? admin.additionalPermissions : [],
            ...adminAccessSummary(admin),
            ...passwordChangeFields(admin),
            sessionToken,
            instanceId: SERVER_INSTANCE_ID,
            localSetupMode: true,
        });
    });

    // Estado do primeiro acesso, só em booleanos (nada do banco sai daqui):
    // primeiroAcesso: este computador pode criar o administrador agora;
    // esteComputador: o pedido veio do próprio computador do IClass.
    // O primeiro acesso só existe na instalação nova, e nela o aceite da licença é
    // obrigatório (A21b): a página mostra a caixa sempre que o formulário aparece.
    router.get('/api/setup/state', (req, res) => {
        const local = isSetupComputer(req) && isLocalHost(req);
        res.json({ primeiroAcesso: local && setupState.isFirstAccessPending(db.memory), esteComputador: local });
    });

    // Cria o administrador de verdade sem a senha temporária (D16 do P6): a própria conta
    // admin@local, ainda não usada, recebe o nome, o e-mail e a senha escolhidos; a troca
    // obrigatória sai, setup.administradorEm é marcado, o bootstrap-admin.txt é apagado e a
    // resposta traz a sessão do instrutor (igual ao admin-login). 403 de outro aparelho;
    // 409 quando o IClass já está configurado (ou a admin@local já foi aberta com a senha
    // temporária); 400 com o campo para o resto. Na instalação nova o corpo leva também
    // aceitarLicenca: true (A21b / P6-S10): settings.install.licenca e eula_accepted, na
    // mesma gravação.
    router.post(FIRST_ADMIN_PATH, async (req, res) => {
        if (!isSetupComputer(req)) return res.status(403).json({ error: otherDeviceMessage(req), code: 'setup_other_device' });
        if (!isLocalOrigin(req)) return res.status(403).json({ error: 'Pedido recusado: abra o IClass pelo endereço http://localhost neste computador.', code: 'setup_other_origin' });
        // O leitor de JSON desta rota já para em 4 KB, com ou sem Content-Length (server.js,
        // firstAdminJsonParser); a conta abaixo vale para qualquer outro caminho até aqui.
        if (Number(req.get('content-length') || 0) > FIRST_ADMIN_MAX_BODY_BYTES
            || Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8') > FIRST_ADMIN_MAX_BODY_BYTES) {
            return res.status(413).json({ error: 'Os dados enviados são grandes demais.' });
        }
        const before = setupState.firstAccessState(db.memory);
        if (!before.pending) {
            const refusal = firstAccessRefusal(before);
            return res.status(refusal.status).json(refusal.body);
        }
        if (!FIRST_ADMIN_SCHEMA.check(req, res)) return;
        const nome = typeof req.body.nome === 'string' ? req.body.nome.trim().replace(/\s+/g, ' ') : '';
        const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const senha = typeof req.body.senha === 'string' ? req.body.senha : '';
        if (nome.length < FIRST_ADMIN_NAME_MIN) {
            return res.status(400).json({ success: false, error: nome ? `O nome precisa ter pelo menos ${FIRST_ADMIN_NAME_MIN} letras.` : 'Informe o seu nome.', field: 'nome' });
        }
        const emailError = firstAdminEmailError(email);
        if (emailError) return res.status(400).json({ success: false, error: emailError, field: 'email' });
        if (!senha.trim()) return res.status(400).json({ success: false, error: 'Escolha uma senha.', field: 'senha' });
        const policy = validateNewPassword(senha, { kind: 'instructor', email, name: nome });
        if (!policy.ok) return res.status(400).json(passwordPolicyRefusal(policy, 'senha'));
        // Instalação nova: a licença de uso é aceita aqui, por quem cria o administrador
        // (A21b / P6-S10). A instalação que já estava em uso nunca chega ao primeiro acesso.
        const licenseRequired = license.licenseAcceptanceRequired(db.memory);
        if (licenseRequired && req.body.aceitarLicenca !== true) {
            return res.status(400).json({ success: false, error: LICENSE_REQUIRED_MESSAGE, field: 'aceitarLicenca', code: 'license_not_accepted' });
        }
        // scrypt assíncrono (DES-07). Outro pedido pode ter terminado na espera: confere de
        // novo, e daqui até a gravação nada espera (dois cliques não criam duas contas).
        const passwordHash = await db.hashPasswordAsync(senha.trim());
        const state = setupState.firstAccessState(db.memory);
        if (!state.pending || state.account !== before.account) {
            const refusal = firstAccessRefusal(state.pending ? { reason: 'configurado' } : state);
            return res.status(refusal.status).json(refusal.body);
        }
        const account = state.account;
        const now = Date.now();
        const previousEmail = String(account.email || '').trim().toLowerCase();
        account.name = nome;
        account.email = email;
        account.password = passwordHash;
        account.role = 'admin';
        passwordChanged(account, now);
        // Sessão que tivesse ficado de uma conta excluída com o mesmo e-mail não é herdada.
        revokeAdminSessions(db.memory, previousEmail);
        revokeAdminSessions(db.memory, email);
        setupState.markAdministratorCreated(db.memory, now);
        recordAudit(db.memory, {
            req,
            actor: account,
            action: 'setup_admin_created',
            category: 'account',
            targetEmail: email,
            details: { origem: 'primeiro-acesso' },
        });
        if (licenseRequired) {
            const accepted = license.recordLicenseAcceptance(db.memory, { email, now });
            if (accepted.changed) {
                recordAudit(db.memory, {
                    req,
                    actor: account,
                    action: 'eula_accepted',
                    category: 'system',
                    details: { versao: accepted.versao, origem: 'primeiro-acesso' },
                });
            }
        }
        db.removeBootstrapCredential(db.memory, { quando: 'primeiro-acesso', req, actor: account });
        const sessionToken = issueAdminSession(email);
        recordLoginLog(db.memory, { email, role: 'admin', status: 'success', req });
        await db.save({ only: ['admins', 'config', 'schemaMeta', 'auditLogs', 'authSessions', 'loginLogs'] });
        // A tela segue para o assistente de primeiro uso (A21 / P6-S7, D17 do P6).
        res.json({ success: true, ...adminSessionPayload(account, sessionToken), redirect: '/bem-vindo' });
    });

    return router;
}

module.exports = createSetupModeRouter();
module.exports.createSetupModeRouter = createSetupModeRouter;
module.exports.isLoopbackAddress = isLoopbackAddress;
module.exports.isSetupComputer = isSetupComputer;
module.exports.isSetupLoopback = isSetupLoopback;
module.exports.isLoopbackHostname = isLoopbackHostname;
module.exports.isFirstAdminPath = isFirstAdminPath;
module.exports.FIRST_ADMIN_MAX_BODY_BYTES = FIRST_ADMIN_MAX_BODY_BYTES;
