// Fase 4, A11 (CRIT-09; G2-S12 do desenho): legenda e transcrição dos vídeos da Biblioteca.
// - backend/utils/captions.js: o .srt e o .vtt saem num WebVTT limpo (tempos com ponto,
//   falas em ordem, só <i>, <b> e <u>, nada de HTML, NOTE/STYLE/REGION fora), até 512 KB;
// - painel: PUT e DELETE /api/admin/library/:id/legenda e GET e PUT .../transcricao, com
//   recordAudit (library_caption_set, library_caption_removed, library_transcript_set,
//   library_transcript_removed), o curso e a turma do próprio item conferidos, e a lista da
//   Biblioteca só com o resumo da legenda (sem o VTT) e os indicadores;
// - aluno: a lista diz temLegenda e temTranscricao, e GET /api/student/library/:id/legenda
//   (text/vtt) e .../transcricao seguem a regra da lista (fora da turma, 404); a prévia
//   como aluno lê sem gravar nada.
// Antes não havia legenda: o vídeo da Biblioteca abria sem <track> (CRIT-09).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-library-captions-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

// Módulos antes do servidor: server.js registra o process.on('uncaughtException'), que
// engoliria a falha destes require e o arquivo passaria sem rodar nenhum teste.
const captions = require('../../backend/utils/captions.js');
const { actionLabel, inferAuditCategory } = require('../../backend/utils/audit.js');
const { resolveAdminApiPermission } = require('../../backend/utils/adminPermissions.js');
const { isPreviewReadRoute } = require('../../backend/utils/previewAccess.js');
const runtimePaths = require('../../backend/runtimePaths.js');
const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso-legenda';
const OTHER_COURSE = 'curso-outro';
const CLASS = '1DES';
const OTHER_CLASS = '2DES';
const ANA = 'ana@legenda.local';
const BIA = 'bia@legenda.local';
const tokens = {
    admin: 'token-admin-legenda',
    prof: 'token-prof-legenda',
    prof2: 'token-prof2-legenda',
    monitor: 'token-monitor-legenda',
    ana: 'token-ana-legenda',
    bia: 'token-bia-legenda',
};
const Q = `courseId=${COURSE}&studentClass=${CLASS}`;
let app;

const SRT = [
    '1',
    '00:00:01,000 --> 00:00:04,000',
    '<font color="#ffff00">Olá, <i>turma</i></font> & bem-vindos',
    '',
    '2',
    '00:00:05,500 --> 00:00:07,250',
    'Hoje: cabos <script>alert(1)</script>e conectores',
    '',
].join('\r\n');

function seed() {
    const now = Date.now();
    db.memory.schools = [{ id: 'escola_a', name: 'Escola A', info: {}, branding: {} }];
    db.memory.courses = [
        { id: COURSE, name: 'Redes', schoolId: 'escola_a', structure: [{ id: 'm1', name: 'Cabeamento', units: [] }] },
        { id: OTHER_COURSE, name: 'Outro', schoolId: 'escola_a', structure: [] },
    ];
    db.memory.classes = [
        { name: CLASS, courseId: COURSE, period: 'Manhã' },
        { name: OTHER_CLASS, courseId: COURSE, period: 'Tarde' },
        { name: '1OUT', courseId: OTHER_COURSE, period: 'Noite' },
    ];
    db.memory.admins = [
        { email: 'admin@legenda.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') },
        { email: 'prof@legenda.local', name: 'Professora', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: CLASS }] },
        { email: 'prof2@legenda.local', name: 'Outro professor', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: OTHER_COURSE, className: '1OUT' }] },
        // Professor auxiliar: sem o Editor e Biblioteca (page.editor).
        { email: 'monitor@legenda.local', name: 'Auxiliar', role: 'monitor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: CLASS }] },
    ];
    db.memory.adminSessions = {};
    for (const [name, email] of [['admin', 'admin@legenda.local'], ['prof', 'prof@legenda.local'], ['prof2', 'prof2@legenda.local'], ['monitor', 'monitor@legenda.local']]) {
        db.memory.adminSessions[tokens[name]] = { email, createdAt: now, lastSeen: now };
    }
    db.memory.students = [
        { id: 'alu_000000000000leg1', name: 'Ana', email: ANA, status: 'Ativo', password: db.hashPassword('123'), classes: [{ name: CLASS, courseId: COURSE }], studentClass: CLASS },
        { id: 'alu_000000000000leg2', name: 'Bia', email: BIA, status: 'Ativo', password: db.hashPassword('123'), classes: [{ name: OTHER_CLASS, courseId: COURSE }], studentClass: OTHER_CLASS },
    ];
    db.memory.sessions = {
        [ANA]: { token: tokens.ana, createdAt: now, lastSeen: now, ip: '::ffff:127.0.0.1' },
        [BIA]: { token: tokens.bia, createdAt: now, lastSeen: now, ip: '::ffff:127.0.0.1' },
    };
    // Itens como a Biblioteca grava hoje (sem legenda nem transcrição): o vídeo do curso, a
    // cópia dele na 2DES (editada só nessa turma), um vídeo só da 1DES, um vídeo de link
    // (YouTube), um PDF e um vídeo de outro curso.
    db.memory.library = [
        { id: 'lib_video', kind: 'file', type: 'video', name: 'Aula de cabos', filename: 'aula.mp4', url: '/uploads/aula.mp4', ext: '.mp4', courseId: COURSE, studentClass: '', moduleId: 'm1', tags: [], createdAt: 5 },
        { id: 'lib_video_2des', kind: 'file', type: 'video', name: 'Aula de cabos (2DES)', filename: 'aula.mp4', url: '/uploads/aula.mp4', ext: '.mp4', courseId: COURSE, studentClass: OTHER_CLASS, sourceLibraryId: 'lib_video', tags: [], createdAt: 6 },
        { id: 'lib_turma', kind: 'file', type: 'video', name: 'Vídeo da turma', filename: 'turma.mp4', url: '/uploads/turma.mp4', ext: '.mp4', courseId: COURSE, studentClass: CLASS, tags: [], createdAt: 4 },
        { id: 'lib_yt', kind: 'link', type: 'video', name: 'Vídeo do YouTube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', courseId: COURSE, studentClass: '', tags: [], createdAt: 3 },
        { id: 'lib_pdf', kind: 'file', type: 'pdf', name: 'Apostila', filename: 'apostila.pdf', url: '/uploads/apostila.pdf', ext: '.pdf', courseId: COURSE, studentClass: '', tags: [], createdAt: 2 },
        { id: 'lib_outro', kind: 'file', type: 'video', name: 'Vídeo de outro curso', filename: 'outro.mp4', url: '/uploads/outro.mp4', ext: '.mp4', courseId: OTHER_COURSE, studentClass: '', tags: [], createdAt: 1 },
    ];
    db.memory.auditLogs = [];
    delete db.memory.previewSessions;
}

const as = (who, req) => req.set('x-admin-session', tokens[who]);
const student = (who, req) => req.set('x-session-token', tokens[who]);
const item = id => db.memory.library.find(entry => entry.id === id);
const entries = action => db.memory.auditLogs.filter(entry => entry.action === action);

test.before(async () => {
    await db.init();
    fs.mkdirSync(runtimePaths.UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(path.join(runtimePaths.UPLOADS_DIR, 'aula.mp4'), 'video');
    app = createApp();
});
test.beforeEach(() => { seed(); });
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------- captions.js
test('[UC-MATERIAL-205] SRT vira WebVTT: tempos com ponto, número da fala fora, <i> fica, <font> e <script> saem, & escapado', () => {
    const result = captions.captionToVtt(`\uFEFF${SRT}`, { fileName: 'aula.srt' });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.formato, 'srt');
    assert.equal(result.trechos, 2);
    assert.equal(result.vtt, [
        'WEBVTT',
        '',
        '00:00:01.000 --> 00:00:04.000',
        'Olá, <i>turma</i> &amp; bem-vindos',
        '',
        '00:00:05.500 --> 00:00:07.250',
        'Hoje: cabos alert(1)e conectores',
        '',
    ].join('\n'));
});

test('[UC-MATERIAL-205] SRT mal formado: sem linha em branco entre as falas, milésimos curtos, {\\an8} e tempo invertido ignorado', () => {
    const text = '1\n00:00:01,5 --> 00:00:02,000\n{\\an8}Primeira\n2\n00:00:03,000 --> 00:00:04,000\nSegunda --> seta\n\n3\n00:00:09,000 --> 00:00:08,000\nFim antes do início\n\n4\n00:00:10,000 --> 00:00:11,000\n<b></b>\n';
    const result = captions.captionToVtt(text, { fileName: 'x.srt' });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.trechos, 2);
    assert.equal(result.ignoradas, 2, 'o tempo invertido e a fala sem texto');
    assert.match(result.vtt, /^WEBVTT\n\n00:00:01\.500 --> 00:00:02\.000\nPrimeira\n\n00:00:03\.000 --> 00:00:04\.000\nSegunda -&gt; seta\n$/);
});

test('[UC-MATERIAL-205] VTT: cabeçalho, NOTE, STYLE e REGION saem; posição fica; falas em ordem; HTML perigoso limpo', () => {
    const vtt = [
        'WEBVTT - Aula 3', 'Kind: captions', '',
        'NOTE revisar', 'com duas linhas', '',
        'STYLE', '::cue { color: red }', '',
        'fala-2', '00:02.000 --> 00:03.000 align:start region:r1 position:10% x:1',
        '<v Professora>Veja <img src=x onerror=alert(1)><b>isto</b></v> 2<3 &copy;', '',
        '00:00:00.500 --> 00:00:01.000', '<c.amarelo>primeira</c>', '',
    ].join('\n');
    const result = captions.captionToVtt(vtt, { fileName: 'AULA.VTT' });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.formato, 'vtt');
    assert.equal(result.vtt, 'WEBVTT\n\n00:00:00.500 --> 00:00:01.000\nprimeira\n\n00:00:02.000 --> 00:00:03.000 align:start position:10%\nVeja <b>isto</b> 2&lt;3 &amp;copy;\n');
    assert.doesNotMatch(result.vtt, /<(?!\/?[ibu]>)/, 'só <i>, <b> e <u> como marcação');
});

test('[UC-MATERIAL-205] legenda recusada: vazia, sem fala com tempo, tempo inválido, extensão errada e acima de 512 KB (413)', () => {
    assert.equal(captions.captionToVtt('', { fileName: 'a.srt' }).status, 400);
    const notCaption = captions.captionToVtt('Só texto, sem tempo nenhum.', { fileName: 'a.srt' });
    assert.equal(notCaption.ok, false);
    assert.match(notCaption.error, /não parece uma legenda/);
    assert.match(captions.captionToVtt('WEBVTT\n\n00:00:05.000 --> 00:00:01.000\nx\n', { fileName: 'a.vtt' }).error, /fim de cada fala precisa vir depois do início/);
    assert.match(captions.captionToVtt(SRT, { fileName: 'legenda.txt' }).error, /\.vtt ou \.srt/);
    const big = `${SRT}\n${'á'.repeat(captions.CAPTION_MAX_BYTES / 2)}`;
    const tooBig = captions.captionToVtt(big, { fileName: 'a.srt' });
    assert.deepEqual([tooBig.ok, tooBig.status], [false, 413]);
    assert.match(tooBig.error, /512 KB/);
    // Os tempos: hora opcional, vírgula ou ponto; minuto e segundo até 59.
    assert.equal(captions.parseTimestamp('01:02.5'), 62500);
    assert.equal(captions.parseTimestamp('1:00:00,001'), 3600001);
    assert.equal(captions.parseTimestamp('00:60.000'), null);
    assert.equal(captions.formatTimestamp(3723004), '01:02:03.004');
});

// ---------------------------------------------------------------- painel
test('[UC-MATERIAL-205] o professor envia a legenda SRT do vídeo: vira VTT no item, vale na cópia da turma e fica na auditoria', async () => {
    const res = await as('prof', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'C:\\aulas\\aula-cabos.srt', conteudo: SRT });
    assert.equal(res.status, 200, res.body.error);
    assert.equal(res.body.formato, 'srt');
    assert.equal(res.body.itens, 2, 'o vídeo do curso e a cópia da 2DES');
    assert.deepEqual({ ...res.body.legenda, enviadaEm: typeof res.body.legenda.enviadaEm }, { nomeArquivo: 'aula-cabos.srt', idioma: 'pt-BR', enviadaEm: 'number', trechos: 2 });
    const saved = item('lib_video').legenda;
    assert.match(saved.vtt, /^WEBVTT\n\n00:00:01\.000 --> 00:00:04\.000\n/);
    assert.equal(item('lib_video_2des').legenda.vtt, saved.vtt);
    assert.equal(item('lib_turma').legenda, undefined, 'outro vídeo não muda');

    const [entry] = entries('library_caption_set');
    assert.ok(entry, 'antes não havia legenda nem auditoria');
    assert.equal(entry.category, 'content');
    assert.equal(entry.actor, 'prof@legenda.local');
    assert.equal(entry.courseId, COURSE);
    assert.deepEqual(entry.details, { id: 'lib_video', nome: 'Aula de cabos', nomeArquivo: 'aula-cabos.srt', formato: 'srt', trechos: 2, ignoradas: 0, substituiu: false, itens: 2, mantidas: 0 });
    assert.equal(JSON.stringify(entry).includes('WEBVTT'), false, 'o texto da legenda não vai para a auditoria');

    // A lista do painel leva o resumo e os indicadores, nunca o VTT inteiro.
    const list = await as('prof', request(app).get(`/api/admin/library?${Q}`));
    assert.equal(list.status, 200);
    const video = list.body.find(row => row.id === 'lib_video');
    assert.equal(video.temLegenda, true);
    assert.equal(video.temTranscricao, false);
    assert.equal(video.legenda.nomeArquivo, 'aula-cabos.srt');
    assert.equal(video.legenda.vtt, undefined);
    assert.equal(JSON.stringify(list.body).includes('WEBVTT'), false);
    assert.equal(list.body.find(row => row.id === 'lib_turma').temLegenda, false);

    // Trocar a legenda: a nova substitui (substituiu: true).
    const again = await as('prof', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'nova.vtt', conteudo: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nNova\n' });
    assert.equal(again.status, 200, again.body.error);
    assert.equal(item('lib_video').legenda.nomeArquivo, 'nova.vtt');
    assert.equal(entries('library_caption_set').length, 2);
    assert.equal(entries('library_caption_set')[1].details.substituiu, true);
});

test('[UC-MATERIAL-205] legenda recusada no painel: arquivo grande (413), não é legenda (400 no campo), link, PDF, outro curso e sem permissão', async () => {
    const big = await as('prof', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'a.srt', conteudo: `${SRT}${'x'.repeat(captions.CAPTION_MAX_BYTES)}` });
    assert.equal(big.status, 413);
    assert.match(big.body.error, /512 KB/);
    const notCaption = await as('prof', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'a.srt', conteudo: 'não é legenda' });
    assert.equal(notCaption.status, 400);
    assert.equal(notCaption.body.field, 'legenda');
    const wrongType = await as('prof', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'a.srt', conteudo: 123 });
    assert.equal(wrongType.status, 400, 'tipo errado barrado pelo inputSchema');
    const link = await as('prof', request(app).put('/api/admin/library/lib_yt/legenda')).send({ nomeArquivo: 'a.srt', conteudo: SRT });
    assert.equal(link.status, 400);
    assert.match(link.body.error, /YouTube/);
    const pdf = await as('prof', request(app).put('/api/admin/library/lib_pdf/legenda')).send({ nomeArquivo: 'a.srt', conteudo: SRT });
    assert.equal(pdf.status, 400);
    assert.equal((await as('prof', request(app).put('/api/admin/library/lib_pdf/transcricao')).send({ transcricao: 'x' })).status, 400);
    // Item de outro curso: o curso conferido é o do item, não o do pedido.
    const otherCourse = await as('prof', request(app).put(`/api/admin/library/lib_outro/legenda?courseId=${COURSE}`)).send({ nomeArquivo: 'a.srt', conteudo: SRT, courseId: COURSE });
    assert.equal(otherCourse.status, 403);
    // Professor de outro curso no vídeo deste.
    assert.equal((await as('prof2', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'a.srt', conteudo: SRT })).status, 403);
    // Professor auxiliar: sem o Editor e Biblioteca.
    assert.equal((await as('monitor', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'a.srt', conteudo: SRT })).status, 403);
    assert.equal((await as('prof', request(app).put('/api/admin/library/lib_nada/legenda')).send({ nomeArquivo: 'a.srt', conteudo: SRT })).status, 404);
    assert.equal(db.memory.library.some(entry => entry.legenda), false, 'nada gravado');
    assert.equal(entries('library_caption_set').length, 0);
});

test('[UC-MATERIAL-205] remover a legenda mantém o vídeo (item e arquivo) e fica na auditoria', async () => {
    assert.equal((await as('prof', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'aula.srt', conteudo: SRT })).status, 200);
    // A cópia da 2DES com outra legenda (enviada só nela) fica com a dela.
    assert.equal((await as('admin', request(app).put('/api/admin/library/lib_video_2des/legenda')).send({ nomeArquivo: 'turma.vtt', conteudo: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nDa turma\n' })).status, 200);
    const removed = await as('prof', request(app).delete('/api/admin/library/lib_video/legenda'));
    assert.equal(removed.status, 200, removed.body.error);
    assert.equal(removed.body.itens, 1);
    assert.equal(item('lib_video').legenda, undefined);
    assert.equal(item('lib_video_2des').legenda.nomeArquivo, 'turma.vtt');
    assert.ok(item('lib_video'), 'o vídeo continua na biblioteca');
    assert.ok(fs.existsSync(path.join(runtimePaths.UPLOADS_DIR, 'aula.mp4')), 'o arquivo do vídeo continua');
    const [entry] = entries('library_caption_removed');
    assert.equal(entry.category, 'content');
    assert.deepEqual(entry.details, { id: 'lib_video', nome: 'Aula de cabos', nomeArquivo: 'aula.srt', itens: 1, mantidas: 1 });
    // Sem legenda: 404, nada na auditoria.
    assert.equal((await as('prof', request(app).delete('/api/admin/library/lib_video/legenda'))).status, 404);
    assert.equal(entries('library_caption_removed').length, 1);
});

test('[UC-MATERIAL-205] a legenda e a transcrição que a turma pôs só na cópia dela ficam com ela quando o curso põe as dele', async () => {
    // A 2DES pôs a legenda e a transcrição só na cópia dela antes de o curso ter as dele.
    const vttTurma = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nDa turma\n';
    assert.equal((await as('admin', request(app).put('/api/admin/library/lib_video_2des/legenda')).send({ nomeArquivo: 'turma.vtt', conteudo: vttTurma })).status, 200);
    assert.equal((await as('admin', request(app).put('/api/admin/library/lib_video_2des/transcricao')).send({ transcricao: 'Texto da turma' })).status, 200);
    // Uma segunda cópia (3DES, criada pelo "Somente esta turma"), sem nada próprio.
    db.memory.library.push({ ...item('lib_video'), id: 'lib_video_3des', name: 'Aula de cabos (3DES)', studentClass: '3DES', sourceLibraryId: 'lib_video', createdAt: 7 });

    // Antes, o item do curso escrevia por cima da legenda e da transcrição da 2DES.
    const set = await as('prof', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'curso.srt', conteudo: SRT });
    assert.equal(set.status, 200, set.body.error);
    assert.deepEqual([set.body.itens, set.body.mantidas], [2, 1]);
    assert.equal(item('lib_video_2des').legenda.nomeArquivo, 'turma.vtt', 'a legenda própria da 2DES fica');
    assert.equal(item('lib_video_3des').legenda.nomeArquivo, 'curso.srt', 'a cópia sem legenda segue o curso');
    const transcript = await as('prof', request(app).put('/api/admin/library/lib_video/transcricao')).send({ transcricao: 'Texto do curso' });
    assert.deepEqual([transcript.body.itens, transcript.body.mantidas], [2, 1]);
    assert.equal(item('lib_video_2des').transcricao, 'Texto da turma', 'a transcrição própria da 2DES fica');
    assert.equal(item('lib_video_3des').transcricao, 'Texto do curso');
    assert.deepEqual(entries('library_caption_set').map(row => [row.details.id, row.details.itens, row.details.mantidas]), [['lib_video_2des', 1, 0], ['lib_video', 2, 1]]);

    // Trocar a do curso leva a nova a quem seguia o curso (a 3DES), não à 2DES.
    const swap = await as('prof', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'curso2.vtt', conteudo: 'WEBVTT\n\n00:00:03.000 --> 00:00:04.000\nNova do curso\n' });
    assert.deepEqual([swap.body.itens, swap.body.mantidas], [2, 1]);
    assert.equal(item('lib_video_3des').legenda.nomeArquivo, 'curso2.vtt');
    assert.equal(item('lib_video_2des').legenda.nomeArquivo, 'turma.vtt');
    assert.equal((await as('prof', request(app).put('/api/admin/library/lib_video/transcricao')).send({ transcricao: 'Texto novo do curso' })).body.itens, 2);
    assert.equal(item('lib_video_3des').transcricao, 'Texto novo do curso');
    assert.equal(item('lib_video_2des').transcricao, 'Texto da turma');

    // Tirar no curso também não mexe na 2DES.
    assert.deepEqual((await as('prof', request(app).put('/api/admin/library/lib_video/transcricao')).send({ transcricao: '' })).body.itens, 2);
    assert.equal(item('lib_video_3des').transcricao, undefined);
    assert.equal(item('lib_video_2des').transcricao, 'Texto da turma');
    const removed = await as('prof', request(app).delete('/api/admin/library/lib_video/legenda'));
    assert.deepEqual([removed.body.itens, removed.body.mantidas], [2, 1]);
    assert.equal(item('lib_video_3des').legenda, undefined);
    assert.equal(item('lib_video_2des').legenda.nomeArquivo, 'turma.vtt');
});

test('[UC-MATERIAL-205] transcrição: gravar, ler, gravar igual não registra de novo, apagar e o limite de 100.000 caracteres', async () => {
    const texto = 'Bom dia, turma.\r\nHoje vamos falar de cabos.  ';
    const saved = await as('prof', request(app).put('/api/admin/library/lib_yt/transcricao')).send({ transcricao: texto });
    assert.equal(saved.status, 200, saved.body.error);
    assert.equal(saved.body.temTranscricao, true);
    assert.equal(item('lib_yt').transcricao, 'Bom dia, turma.\nHoje vamos falar de cabos.');
    const read = await as('prof', request(app).get('/api/admin/library/lib_yt/transcricao'));
    assert.deepEqual(read.body, { success: true, transcricao: 'Bom dia, turma.\nHoje vamos falar de cabos.' });
    assert.equal((await as('prof', request(app).get('/api/admin/library/lib_video/transcricao'))).body.transcricao, '');
    const [entry] = entries('library_transcript_set');
    assert.equal(entry.category, 'content');
    assert.deepEqual(entry.details, { id: 'lib_yt', nome: 'Vídeo do YouTube', caracteres: 42, substituiu: false, itens: 1, mantidas: 0 });
    assert.equal(JSON.stringify(entry).includes('cabos'), false, 'o texto não vai para a auditoria');

    assert.equal((await as('prof', request(app).put('/api/admin/library/lib_yt/transcricao')).send({ transcricao: texto })).status, 200);
    assert.equal(entries('library_transcript_set').length, 1, 'o mesmo texto não grava de novo');

    const tooLong = await as('prof', request(app).put('/api/admin/library/lib_yt/transcricao')).send({ transcricao: 'a'.repeat(captions.TRANSCRIPT_MAX_CHARS + 1) });
    assert.equal(tooLong.status, 400);
    assert.equal(tooLong.body.field, 'transcricao');
    assert.match(tooLong.body.error, /100\.000 caracteres/);

    const cleared = await as('prof', request(app).put('/api/admin/library/lib_yt/transcricao')).send({ transcricao: '   ' });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.temTranscricao, false);
    assert.equal(Object.prototype.hasOwnProperty.call(item('lib_yt'), 'transcricao'), false);
    assert.deepEqual(entries('library_transcript_removed').map(row => row.details), [{ id: 'lib_yt', nome: 'Vídeo do YouTube', caracteres: 0, substituiu: true, itens: 1, mantidas: 0 }]);
    // Vídeo do curso: a transcrição vale também na cópia da 2DES.
    assert.equal((await as('prof', request(app).put('/api/admin/library/lib_video/transcricao')).send({ transcricao: 'Texto do vídeo' })).body.itens, 2);
    assert.equal(item('lib_video_2des').transcricao, 'Texto do vídeo');
});

test('[UC-MATERIAL-205] rótulo, categoria e permissão das rotas novas', () => {
    for (const action of ['library_caption_set', 'library_caption_removed', 'library_transcript_set', 'library_transcript_removed']) {
        assert.doesNotMatch(actionLabel(action), /^Outro evento/, action);
        assert.equal(inferAuditCategory(action), 'content', action);
    }
    assert.equal(resolveAdminApiPermission('PUT', '/library/lib_1/legenda'), 'page.editor');
    assert.equal(resolveAdminApiPermission('DELETE', '/library/lib_1/legenda'), 'page.editor');
    assert.equal(resolveAdminApiPermission('PUT', '/library/lib_1/transcricao'), 'page.editor');
    assert.equal(resolveAdminApiPermission('GET', '/library/lib_1/transcricao'), 'page.editor');
    assert.equal(resolveAdminApiPermission('DELETE', '/library/lib_1/transcricao'), undefined, 'não há DELETE da transcrição');
    assert.equal(isPreviewReadRoute('GET', '/api/student/library/lib_1/legenda'), true);
    assert.equal(isPreviewReadRoute('GET', '/api/student/library/lib_1/transcricao'), true);
});

// ---------------------------------------------------------------- aluno
test('[UC-MATERIAL-205] aluno: a lista diz se o vídeo tem legenda e transcrição, e a legenda chega em text/vtt', async () => {
    item('lib_video').legenda = { nomeArquivo: 'aula.srt', idioma: 'pt-BR', vtt: captions.captionToVtt(SRT).vtt, enviadaEm: 1, trechos: 2 };
    item('lib_video').transcricao = 'Bom dia, turma.';
    const list = await student('ana', request(app).get(`/api/student/library?${Q}`));
    assert.equal(list.status, 200);
    const byId = Object.fromEntries(list.body.map(row => [row.id, row]));
    assert.deepEqual([byId.lib_video.temLegenda, byId.lib_video.temTranscricao], [true, true]);
    assert.deepEqual([byId.lib_pdf.temLegenda, byId.lib_pdf.temTranscricao], [false, false]);
    assert.equal(JSON.stringify(list.body).includes('WEBVTT'), false, 'o texto não vai na lista');

    const vtt = await student('ana', request(app).get(`/api/student/library/lib_video/legenda?${Q}`));
    assert.equal(vtt.status, 200);
    assert.match(vtt.headers['content-type'], /^text\/vtt; charset=utf-8/);
    assert.equal(vtt.text, item('lib_video').legenda.vtt);
    const transcript = await student('ana', request(app).get(`/api/student/library/lib_video/transcricao?${Q}`));
    assert.deepEqual(transcript.body, { transcricao: 'Bom dia, turma.' });
    // Vídeo sem legenda ou sem transcrição: 404.
    assert.equal((await student('ana', request(app).get(`/api/student/library/lib_turma/legenda?${Q}`))).status, 404);
    assert.equal((await student('ana', request(app).get(`/api/student/library/lib_turma/transcricao?${Q}`))).status, 404);
});

test('[UC-MATERIAL-205] aluno sem acesso ao vídeo recebe 404 (item de outra turma ou de outro curso) e turma que não é dele 403', async () => {
    item('lib_turma').legenda = { nomeArquivo: 'a.vtt', idioma: 'pt-BR', vtt: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nx\n', enviadaEm: 1, trechos: 1 };
    item('lib_outro').legenda = { ...item('lib_turma').legenda };
    item('lib_video').legenda = { ...item('lib_turma').legenda };
    // A Bia é da 2DES: o vídeo só da 1DES não está na Biblioteca dela.
    assert.equal((await student('bia', request(app).get(`/api/student/library/lib_turma/legenda?courseId=${COURSE}&studentClass=${OTHER_CLASS}`))).status, 404);
    // Na 2DES vale a cópia da turma (lib_video_2des); o item do curso fica escondido por ela.
    assert.equal((await student('bia', request(app).get(`/api/student/library/lib_video/legenda?courseId=${COURSE}&studentClass=${OTHER_CLASS}`))).status, 404);
    // Pedir pela turma de outra pessoa: 403, como a lista.
    assert.equal((await student('bia', request(app).get(`/api/student/library/lib_turma/legenda?${Q}`))).status, 403);
    // Outro curso, pela turma da Ana: o item não é do curso dela.
    assert.equal((await student('ana', request(app).get(`/api/student/library/lib_outro/legenda?${Q}`))).status, 404);
    // Item escondido para a turma (marcador lib_hidden_*): some também a legenda.
    db.memory.library.push({ id: 'lib_hidden_x', courseId: COURSE, studentClass: CLASS, sourceLibraryId: 'lib_video', hidden: true });
    assert.equal((await student('ana', request(app).get(`/api/student/library/lib_video/legenda?${Q}`))).status, 404);
    // Sem sessão: recusado antes da rota (400 "e-mail obrigatório", como as outras rotas do
    // aluno sem e-mail na query), sem a legenda.
    const anonymous = await request(app).get(`/api/student/library/lib_turma/legenda?${Q}`);
    assert.ok([400, 401].includes(anonymous.status), String(anonymous.status));
    assert.doesNotMatch(anonymous.text, /WEBVTT/);
});

test('[UC-MATERIAL-205] prévia como aluno lê a legenda e a transcrição sem gravar nada', async () => {
    item('lib_video').legenda = { nomeArquivo: 'aula.srt', idioma: 'pt-BR', vtt: captions.captionToVtt(SRT).vtt, enviadaEm: 1, trechos: 2 };
    item('lib_video').transcricao = 'Bom dia.';
    const opened = await as('prof', request(app).post('/api/admin/preview-sessions')).send({ courseId: COURSE, studentClass: CLASS });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    const before = JSON.stringify(db.memory.library);
    const vtt = await request(app).get(`/api/student/library/lib_video/legenda?${Q}`).set('x-preview-session', opened.body.previewToken);
    assert.equal(vtt.status, 200, vtt.text);
    assert.match(vtt.text, /^WEBVTT/);
    const transcript = await request(app).get(`/api/student/library/lib_video/transcricao?${Q}`).set('x-preview-session', opened.body.previewToken);
    assert.deepEqual(transcript.body, { transcricao: 'Bom dia.' });
    assert.equal(JSON.stringify(db.memory.library), before);
});

test('[UC-MATERIAL-205] dado antigo: item sem os campos ou com legenda estragada segue como antes, sem erro', async () => {
    item('lib_video').legenda = 'texto solto de um banco antigo';
    item('lib_turma').transcricao = { texto: 'formato inesperado' };
    const list = await student('ana', request(app).get(`/api/student/library?${Q}`));
    assert.equal(list.status, 200);
    const byId = Object.fromEntries(list.body.map(row => [row.id, row]));
    assert.deepEqual([byId.lib_video.temLegenda, byId.lib_turma.temTranscricao], [false, false]);
    assert.equal((await student('ana', request(app).get(`/api/student/library/lib_video/legenda?${Q}`))).status, 404);
    const admin = await as('admin', request(app).get(`/api/admin/library?${Q}`));
    assert.equal(admin.status, 200);
    assert.equal(admin.body.find(row => row.id === 'lib_video').temLegenda, false);
    // Enviar a legenda troca o valor estragado.
    assert.equal((await as('admin', request(app).put('/api/admin/library/lib_video/legenda')).send({ nomeArquivo: 'a.srt', conteudo: SRT })).status, 200);
    assert.equal(entries('library_caption_set')[0].details.substituiu, false);
});
