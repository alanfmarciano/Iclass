// Datas do modo de demonstração no relógio da escola (fase 3, C23 / P1-k, rodada de
// ajuste 1). [UC-TAREFAS-010]
// O seed (POST /api/test/seed) monta a chamada dos últimos dias de aula, os eventos do
// calendário e os prazos das tarefas a partir de "hoje". Antes, "hoje" era a data local do
// servidor: com o servidor em UTC (a nuvem), das 21h à meia-noite de Brasília a data já
// era a de amanhã, então a chamada do dia da escola nascia lançada (o e2e
// [UC-PRESENCA-005] não via "Chamada de hoje não lançada") e os prazos andavam um dia.
// Aqui o processo roda em UTC com o relógio parado em 30/11/2026 23:55 de Brasília
// (01/12/2026 02:55 UTC); a escola usa o fuso padrão, America/Sao_Paulo.
process.env.TZ = 'UTC';
const RealDate = Date;
const FIXED = RealDate.parse('2026-12-01T02:55:00Z');
const startedAt = RealDate.now();
// O relógio anda a partir de FIXED (prazos e sessões continuam fazendo sentido).
const fakeNow = () => FIXED + (RealDate.now() - startedAt);
global.Date = class extends RealDate {
    constructor(...args) {
        super(...(args.length ? args : [fakeNow()]));
    }

    static now() {
        return fakeNow();
    }
};

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-seed-datas-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const schoolTime = require('../../backend/utils/schoolTime.js');
const settingsUtil = require('../../backend/utils/settings.js');
const { createApp } = require('../../backend/server.js');

let app;

test.before(async () => {
    await db.init();
    app = createApp();
});
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 300));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
    global.Date = RealDate;
});

test('[UC-TAREFAS-010] o seed usa a data da escola: às 23:55 de Brasília (servidor em UTC), hoje continua sem chamada e os prazos contam de hoje', async () => {
    assert.equal(settingsUtil.getSettings().timezone, 'America/Sao_Paulo');
    assert.equal(new Date().toISOString().slice(0, 10), '2026-12-01', 'o servidor já está no dia seguinte');
    assert.equal(schoolTime.schoolDateOf(Date.now()), '2026-11-30');

    const seeded = await request(app).post('/api/test/seed');
    assert.equal(seeded.status, 200, JSON.stringify(seeded.body));

    // Chamada lançada nos 16 dias de aula antes de hoje (segunda, 30/11): a última é a
    // sexta, 27/11, e nenhuma é de hoje nem de amanhã.
    const dates = [...new Set((db.memory.attendance || []).filter(record => record && record.studentClass === '1DES').map(record => record.date))].sort();
    assert.equal(dates.length, 16, JSON.stringify(dates));
    assert.equal(dates.at(-1), '2026-11-27');
    assert.equal(dates.includes('2026-11-30'), false);
    assert.equal(dates.includes('2026-12-01'), false);
    dates.forEach(date => assert.ok(![0, 6].includes(new RealDate(`${date}T12:00:00Z`).getUTCDay()), `${date} é dia de semana`));
    // A rota pública diz o mesmo "hoje" que o e2e usa.
    const { today } = (await request(app).get('/api/settings/public')).body;
    assert.equal(today, '2026-11-30');

    // Eventos do calendário: a aula prática é amanhã (01/12) no relógio da escola.
    const aula = (db.memory.announcements || []).find(item => item.id === 'seed_cal_1');
    assert.equal(aula.eventDate, '2026-12-01');

    // Prazos das tarefas: projeto em 8 dias às 23:00 e questionário vencido há 3 dias.
    const task = id => (db.memory.assignments || []).find(item => item.id === id);
    const projeto = task('asg_1767225600001_5eed01');
    const cabos = task('asg_1767225600003_5eed03');
    assert.deepEqual(schoolTime.localParts(projeto.dueAt), { ...schoolTime.localParts(projeto.dueAt), date: '2026-12-08', time: '23:00' });
    assert.equal(schoolTime.schoolDateOf(cabos.dueAt), '2026-11-27');
});
