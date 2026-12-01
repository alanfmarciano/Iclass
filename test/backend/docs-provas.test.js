// [UC-PROVA-004] Documentação das rotas das provas conferida com o código (fase 3, A24 /
// P3-S14). A conferência mora em test/docs-provas.js e roda no `npm run test:docs`; aqui
// ela roda sobre o repositório (passa) e sobre cópias dos documentos com um erro cada
// (reprova com a frase certa): linha faltando no índice, permissão errada, rota que não
// existe, caminho citado que não existe, caso de uso sem seção e teste citado que não existe.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const { checkExamDocs, examRoutes, indexRows } = require('../docs-provas.js');

// Raiz de mentira: backend, test e web são os de verdade (links); docs é uma cópia que o
// teste pode estragar.
function fakeRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-docs-provas-'));
  ['backend', 'test', 'web'].forEach(name => fs.symlinkSync(path.join(root, name), path.join(dir, name), 'dir'));
  fs.cpSync(path.join(root, 'docs'), path.join(dir, 'docs'), { recursive: true });
  return dir;
}

function withBrokenDoc(relative, change, run) {
  const dir = fakeRoot();
  try {
    const file = path.join(dir, 'docs', relative);
    const before = fs.readFileSync(file, 'utf8');
    const after = change(before);
    assert.notEqual(after, before, `a mudança de ${relative} não pegou`);
    fs.writeFileSync(file, after);
    run(checkExamDocs(dir).problems);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('[UC-PROVA-004] índice das rotas das provas, caminhos citados e casos de uso conferem com o código', () => {
  const result = checkExamDocs(root);
  assert.deepEqual(result.problems, []);
  // Toda rota da prova tem linha, e o índice não é só um pedaço.
  assert.ok(result.index.routes >= 60, `${result.index.routes} rotas da prova achadas no código`);
  assert.equal(result.index.rows, result.index.routes);
  const routes = examRoutes(root).map(route => `${route.method} ${route.path}`);
  ['POST /api/student/exam-applications/:applicationId/start-attempt', 'POST /api/admin/exam-applications/:applicationId/attempt-action',
    'GET /api/admin/corrections', 'POST /api/admin/question-bank/import', 'POST /api/admin/upload-image'].forEach(route => assert.ok(routes.includes(route), route));
  const rows = indexRows(fs.readFileSync(path.join(root, 'docs', 'API.md'), 'utf8'));
  const attemptAction = rows.find(row => row.path.endsWith('/attempt-action'));
  assert.match(attemptAction.permission, /`page\.monitor`.*\(.*`page\.results`/);
});

test('[UC-PROVA-004] o test:docs reprova índice sem a linha de uma rota, com permissão errada ou com rota que não existe', () => {
  const startAttempt = '| POST | `/api/student/exam-applications/:applicationId/start-attempt` |';
  withBrokenDoc('API.md', text => text.split('\n').filter(line => !line.startsWith(startAttempt)).join('\n'), problems => {
    assert.ok(problems.some(problem => problem.includes('falta a linha POST /api/student/exam-applications/:applicationId/start-attempt')), problems.join('\n'));
  });
  withBrokenDoc('API.md', text => text.replace('| GET | `/api/admin/corrections` | `page.results` |', '| GET | `/api/admin/corrections` | `page.exams` |'), problems => {
    assert.ok(problems.some(problem => /GET \/api\/admin\/corrections diz page\.exams, o servidor exige page\.results/.test(problem)), problems.join('\n'));
  });
  withBrokenDoc('API.md', text => text.replace('`page.monitor` (e `page.results` para anular e desfazer a anulação)', '`page.monitor`'), problems => {
    assert.ok(problems.some(problem => problem.includes('attempt-action precisa dizer entre parênteses') && problem.includes('`page.results`')), problems.join('\n'));
  });
  withBrokenDoc('API.md', text => text.replace('| GET | `/api/admin/exam-applications` |', '| GET | `/api/admin/exam-aplicacoes` |'), problems => {
    assert.ok(problems.some(problem => problem.includes('GET /api/admin/exam-aplicacoes não existe no código')), problems.join('\n'));
  });
  withBrokenDoc('API.md', text => text.replace('| POST | `/api/student/submit` | sessão do aluno |', '| POST | `/api/student/submit` | `page.exams` |'), problems => {
    assert.ok(problems.some(problem => problem.includes('POST /api/student/submit é rota do aluno')), problems.join('\n'));
  });
});

test('[UC-PROVA-004] o test:docs reprova caminho /api/ citado que não existe (o antigo /api/student/start-attempt)', () => {
  withBrokenDoc('SEGURANCA.md', text => `${text}\n\nA tentativa começa em \`POST /api/student/start-attempt\`.\n`, problems => {
    assert.ok(problems.some(problem => problem === 'docs/SEGURANCA.md: cita /api/student/start-attempt, que não existe no código.'), problems.join('\n'));
  });
  // Dentro de bloco de código é exemplo e não conta.
  withBrokenDoc('SEGURANCA.md', text => `${text}\n\n\`\`\`\ncurl /api/exemplo-que-nao-existe\n\`\`\`\n`, problems => {
    assert.deepEqual(problems, []);
  });
});

test('[UC-PROVA-004] o test:docs reprova caso de uso das provas sem seção, sem campo ou com teste que não existe', () => {
  withBrokenDoc('qualidade/casos-de-uso/provas-fase3.md', text => text.replace('## UC-BANCO-001 — ', '## Banco — '), problems => {
    assert.ok(problems.includes('docs/qualidade/casos-de-uso: falta a seção "## UC-BANCO-001 — ...".'), problems.join('\n'));
  });
  withBrokenDoc('qualidade/casos-de-uso/provas-fase3.md', text => text.replace(/(## UC-PROVA-006 — [\s\S]*?)### Quando\n/, '$1'), problems => {
    assert.ok(problems.some(problem => problem.includes('UC-PROVA-006 sem "### Quando"')), problems.join('\n'));
  });
  withBrokenDoc('qualidade/casos-de-uso/provas-fase3.md', text => text.replace('- Testes: `exam-schedule.test.js`', '- Testes: `agenda-que-sumiu.test.js`, `exam-schedule.test.js`'), problems => {
    assert.ok(problems.some(problem => problem.includes('UC-PROVA-008 cita o teste agenda-que-sumiu.test.js, que não existe')), problems.join('\n'));
  });
  withBrokenDoc('qualidade/MATRIZ_DE_RASTREABILIDADE.md', text => text.replace('`exam-session-integrity.test.js`', '`sessao-que-sumiu.test.js`'), problems => {
    assert.ok(problems.some(problem => problem.includes('UC-TENTATIVA-005 cita o teste sessao-que-sumiu.test.js')), problems.join('\n'));
  });
});
