// Conferência das rotas das provas na documentação (fase 3, A24 / P3-S14; [UC-PROVA-004]).
// Roda no `npm run test:docs` (validate-traceability.js) e no teste
// test/backend/docs-provas.test.js, que a usa sobre cópias alteradas dos documentos.
//
// 1. Índice "## Rotas das provas: índice" do docs/API.md: toda rota da prova online no
//    código tem uma linha (método e caminho), toda linha é uma rota que existe, e a
//    permissão escrita é a do servidor (resolveAdminApiPermission, "ou" quando a regra
//    aceita mais de uma, e a permissão a mais do corpo entre parênteses).
// 2. Todo caminho /api/... citado em API.md, ARQUITETURA.md, MODELO_DADOS.md,
//    SEGURANCA.md e casos-de-uso/provas-fase3.md existe no código (fora dos blocos de código).
// 3. Os casos de uso da fase 3 das provas têm a seção "## UC-... —" num arquivo de
//    docs/qualidade/casos-de-uso/ com os campos do PADRAO_DE_CASO_DE_USO.md; os testes
//    citados ali e na linha da matriz existem, e pelo menos um deles leva o [UC-...].
const fs = require('node:fs');
const path = require('node:path');

const EXAM_ROUTE_FILES = ['adminExamConfig.js', 'adminCorrections.js', 'adminQuestionBank.js', 'proctoring.js'];
const ADMIN_DOMAIN_FILES = ['admin.js', 'adminSubmissions.js', 'adminLiveExam.js', 'adminContent.js'];
// O student.js só monta roteadores desde a divisão por domínio (fase 4, F1c): as rotas que
// moravam nele estão na sessão, na prova, no conteúdo do aluno e no fórum.
const STUDENT_DOMAIN_FILES = ['student.js', 'studentSession.js', 'studentExam.js', 'studentContent.js', 'forum.js'];
const ADMIN_EXAM_ROUTE = /\/evaluation|\/upload-image|monitor-|exam-analytics|export-grades|server-exam-control|\/submissions|flush-exam-state/;
const STUDENT_EXAM_ROUTE = /exam|submission|\/submit$|\/sync$|report-question|\/api\/status$|acknowledge-message|message-history/;
const CITING_DOCS = ['API.md', 'ARQUITETURA.md', 'MODELO_DADOS.md', 'SEGURANCA.md', 'qualidade/casos-de-uso/provas-fase3.md'];
const INDEX_HEADING = '## Rotas das provas: índice';
const EXAM_USE_CASES = ['UC-PROVA-004', 'UC-PROVA-005', 'UC-PROVA-006', 'UC-PROVA-007', 'UC-PROVA-008', 'UC-CORRECAO-001', 'UC-BANCO-001', 'UC-TENTATIVA-004', 'UC-TENTATIVA-005'];
const UC_FIELDS = ['- Estado:', '- Atores:', '- Telas:', '- APIs:', '- Testes:', '### Dado', '### Quando', '### Então'];

// Rotas declaradas com caminho escrito: router.get('/api/...'), também em lista
// (router.get(['/a', '/b'], ...)) e por constante (const X = '/api/...'; router.post(X, ...)).
function declaredRoutes(source) {
  const constants = new Map([...source.matchAll(/\bconst\s+([A-Z_][A-Z0-9_]*)\s*=\s*(['"`])(\/api\/[^'"`]*)\2/g)].map(match => [match[1], match[3]]));
  const routes = [];
  for (const match of source.matchAll(/\b(?:router|app)\.(get|post|put|delete|patch)\(\s*(?:(['"`])(\/[^'"`]*)\2|\[([^\]]*)\]|([A-Z_][A-Z0-9_]*)\s*,)/g)) {
    const method = match[1].toUpperCase();
    if (match[3]) routes.push({ method, path: match[3] });
    else if (match[4]) [...match[4].matchAll(/['"`](\/[^'"`]*)['"`]/g)].forEach(item => routes.push({ method, path: item[1] }));
    else if (constants.has(match[5])) routes.push({ method, path: constants.get(match[5]) });
  }
  return routes;
}

function allRoutes(root) {
  const routesDir = path.join(root, 'backend', 'routes');
  const files = fs.readdirSync(routesDir).filter(name => name.endsWith('.js')).map(name => path.join(routesDir, name));
  files.push(path.join(root, 'backend', 'server.js'));
  return files.flatMap(file => declaredRoutes(fs.readFileSync(file, 'utf8')).map(route => ({ ...route, file: path.basename(file) })));
}

function examRoutes(root) {
  const routesDir = path.join(root, 'backend', 'routes');
  const read = name => declaredRoutes(fs.readFileSync(path.join(routesDir, name), 'utf8'));
  const routes = EXAM_ROUTE_FILES.flatMap(read);
  // O admin.js só monta roteadores desde a divisão por domínio (fase 4, F1b): as rotas da
  // prova que moravam nele estão nas notas, na prova ao vivo e no conteúdo.
  ADMIN_DOMAIN_FILES.filter(name => fs.existsSync(path.join(routesDir, name))).flatMap(read)
    .filter(route => route.path.startsWith('/api/admin/') && ADMIN_EXAM_ROUTE.test(route.path)).forEach(route => routes.push(route));
  STUDENT_DOMAIN_FILES.filter(name => fs.existsSync(path.join(routesDir, name))).flatMap(read)
    .filter(route => STUDENT_EXAM_ROUTE.test(route.path)).forEach(route => routes.push(route));
  // "Limpar estado de prova" (Sistema) e a imagem da questão (server.js, D11).
  read('adminSystem.js').filter(route => route.path === '/api/admin/flush-exam-state').forEach(route => routes.push(route));
  declaredRoutes(fs.readFileSync(path.join(root, 'backend', 'server.js'), 'utf8'))
    .filter(route => route.path === '/uploads/:filename').forEach(route => routes.push(route));
  const seen = new Set();
  return routes.filter(route => {
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const segmentPattern = segment => (segment.startsWith(':') || segment === '*' ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const routeRegExp = routePath => new RegExp(`^${routePath.split('/').map(segmentPattern).join('/')}$`);
// Um caminho citado casa com uma rota quando, trocando os :parâmetros dos dois por um valor
// qualquer, um casa com o outro.
function routeMatches(routePath, citedPath) {
  const sample = value => value.replace(/:[A-Za-z_]+/g, 'x1').replace(/\{[^}]*\}/g, 'x1');
  return routeRegExp(routePath).test(sample(citedPath)) || routeRegExp(citedPath.replace(/\{[^}]*\}/g, ':x')).test(sample(routePath));
}

function withoutCodeBlocks(text) {
  return text.replace(/^```[\s\S]*?^```/gm, '');
}

function indexRows(apiText) {
  const start = apiText.indexOf(INDEX_HEADING);
  if (start < 0) return null;
  const after = apiText.slice(start + INDEX_HEADING.length);
  const next = after.search(/^## /m);
  const section = next < 0 ? after : after.slice(0, next);
  return [...section.matchAll(/^\|\s*(GET|POST|PUT|DELETE|PATCH)\s*\|\s*`([^`]+)`\s*\|([^|]*)\|([^|]*)\|\s*$/gm)]
    .map(match => ({ method: match[1], path: match[2].trim(), permission: match[3].trim(), what: match[4].trim() }));
}

// Permissão que o servidor exige, como lista; e a permissão a mais pelo corpo do pedido.
function serverPermission(permissions, method, routePath) {
  const relative = routePath.replace(/^\/api\/admin/, '').replace(/:[A-Za-z_]+/g, 'x1');
  const rule = permissions.resolveAdminApiPermission(method, relative);
  const anyBody = new Proxy({}, { get: () => 'qualquer-acao' });
  const extra = permissions.resolveAdminApiExtraPermission(method, relative, anyBody);
  return { required: rule === undefined ? [] : [].concat(rule), extra };
}

function checkIndex(root, apiText, problems) {
  const rows = indexRows(apiText);
  if (!rows) {
    problems.push(`docs/API.md: falta a seção "${INDEX_HEADING}".`);
    return { rows: 0, routes: 0 };
  }
  const permissions = require(path.join(root, 'backend', 'utils', 'adminPermissions.js'));
  const routes = examRoutes(root);
  const everyRoute = allRoutes(root);
  routes.forEach(route => {
    if (!rows.some(row => row.method === route.method && row.path === route.path)) {
      problems.push(`docs/API.md (índice das provas): falta a linha ${route.method} ${route.path}.`);
    }
  });
  const seenRows = new Set();
  rows.forEach(row => {
    const key = `${row.method} ${row.path}`;
    if (seenRows.has(key)) problems.push(`docs/API.md (índice das provas): ${key} aparece duas vezes.`);
    seenRows.add(key);
    if (!everyRoute.some(route => route.method === row.method && route.path === row.path)) {
      problems.push(`docs/API.md (índice das provas): ${key} não existe no código.`);
      return;
    }
    if (!row.what) problems.push(`docs/API.md (índice das provas): ${key} está sem "O que faz".`);
    if (row.path.startsWith('/api/admin/')) {
      const { required, extra } = serverPermission(permissions, row.method, row.path);
      const main = row.permission.split('(')[0];
      const written = [...main.matchAll(/`([^`]+)`/g)].map(match => match[1]).sort();
      const expected = [...required].sort();
      if (written.join(',') !== expected.join(',')) {
        problems.push(`docs/API.md (índice das provas): ${key} diz ${written.join(' ou ') || '(nada)'}, o servidor exige ${expected.join(' ou ') || 'só o login do painel'}.`);
      }
      const inParens = (row.permission.split('(')[1] || '');
      if (extra && !inParens.includes(`\`${extra}\``)) problems.push(`docs/API.md (índice das provas): ${key} precisa dizer entre parênteses que algumas ações pedem também \`${extra}\`.`);
      if (!extra && inParens.trim()) problems.push(`docs/API.md (índice das provas): ${key} cita uma permissão a mais que o servidor não pede.`);
    } else if (!/aluno/.test(row.permission)) {
      problems.push(`docs/API.md (índice das provas): ${key} é rota do aluno; a permissão diz "sessão do aluno".`);
    }
  });
  return { rows: rows.length, routes: routes.length };
}

// Caminhos citados: /api/... até o primeiro caractere que não é de caminho; "a|b" no último
// trecho vale como duas citações; reticências e ponto final ficam de fora; ?consulta também.
function citedApiPaths(text) {
  const cited = new Set();
  for (const match of withoutCodeBlocks(text).matchAll(/\/api\/[A-Za-z0-9_\-/:.{}|*]*/g)) {
    let cited0 = match[0].replace(/\.+$/, '').replace(/\/$/, '');
    if (/\*|\.\.\./.test(cited0) || cited0.endsWith('/api')) continue;
    const parts = cited0.split('/');
    const last = parts.pop();
    last.split('|').forEach(option => cited.add([...parts, option].join('/')));
  }
  return [...cited];
}

function checkCitedPaths(root, docsDir, problems) {
  const routes = allRoutes(root);
  let total = 0;
  CITING_DOCS.forEach(name => {
    const file = path.join(docsDir, name);
    if (!fs.existsSync(file)) return;
    citedApiPaths(fs.readFileSync(file, 'utf8')).forEach(cited => {
      total += 1;
      // Prefixo citado como grupo ("/api/admin/question-bank/" ou "/api/student") também vale.
      const exists = routes.some(route => routeMatches(route.path, cited) || route.path.startsWith(`${cited}/`));
      if (!exists) problems.push(`docs/${name}: cita ${cited}, que não existe no código.`);
    });
  });
  return total;
}

function testFilesByName(root) {
  const byName = new Map();
  const walk = directory => {
    if (!fs.existsSync(directory)) return;
    fs.readdirSync(directory, { withFileTypes: true }).forEach(entry => {
      if (entry.name === 'node_modules') return;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:test|spec)\.(?:js|jsx)$/.test(entry.name) && !byName.has(entry.name)) byName.set(entry.name, full);
    });
  };
  walk(path.join(root, 'test'));
  walk(path.join(root, 'web', 'src'));
  return byName;
}

// Testes citados (`nome.test.js` ou `nome.spec.js`, com ou sem pasta): os que não existem e
// se algum leva o ID.
function citedTests(text, id, byName) {
  const names = [...new Set([...text.matchAll(/`([^`\s]+\.(?:test|spec)\.(?:js|jsx))`/g)].map(match => path.basename(match[1])))];
  const missing = names.filter(name => !byName.has(name));
  const tagged = names.some(name => byName.has(name) && fs.readFileSync(byName.get(name), 'utf8').includes(`[${id}]`));
  return { names, missing, tagged };
}

function checkUseCases(root, problems) {
  const casesDir = path.join(root, 'docs', 'qualidade', 'casos-de-uso');
  const files = fs.existsSync(casesDir) ? fs.readdirSync(casesDir).filter(name => name.endsWith('.md')) : [];
  const texts = files.map(name => ({ name, text: fs.readFileSync(path.join(casesDir, name), 'utf8') }));
  const matrixPath = path.join(root, 'docs', 'qualidade', 'MATRIZ_DE_RASTREABILIDADE.md');
  const matrix = fs.existsSync(matrixPath) ? fs.readFileSync(matrixPath, 'utf8') : '';
  const byName = testFilesByName(root);
  EXAM_USE_CASES.forEach(id => {
    const row = matrix.split('\n').find(line => new RegExp(`^\\|\\s*${id}\\s*\\|`).test(line));
    if (!row) problems.push(`MATRIZ_DE_RASTREABILIDADE.md: falta a linha de ${id}.`);
    else {
      const cells = row.split('|');
      if (cells[2].trim() !== 'Automatizado') problems.push(`MATRIZ_DE_RASTREABILIDADE.md: ${id} deveria estar Automatizado.`);
      const { names, missing, tagged } = citedTests(cells[cells.length - 2], id, byName);
      missing.forEach(name => problems.push(`MATRIZ_DE_RASTREABILIDADE.md: ${id} cita o teste ${name}, que não existe.`));
      if (!names.length || !tagged) problems.push(`MATRIZ_DE_RASTREABILIDADE.md: nenhum teste citado em ${id} leva o [${id}].`);
    }
    const holder = texts.find(item => new RegExp(`^## ${id} —`, 'm').test(item.text));
    if (!holder) {
      problems.push(`docs/qualidade/casos-de-uso: falta a seção "## ${id} — ...".`);
      return;
    }
    const start = holder.text.search(new RegExp(`^## ${id} —`, 'm'));
    const rest = holder.text.slice(start + 3);
    const end = rest.search(/^## /m);
    const section = end < 0 ? rest : rest.slice(0, end);
    UC_FIELDS.forEach(field => {
      if (!section.split('\n').some(line => line.startsWith(field))) problems.push(`casos-de-uso/${holder.name}: ${id} sem "${field}".`);
    });
    const testsLine = section.split('\n').find(line => line.startsWith('- Testes:')) || '';
    const { names, missing, tagged } = citedTests(testsLine, id, byName);
    missing.forEach(name => problems.push(`casos-de-uso/${holder.name}: ${id} cita o teste ${name}, que não existe.`));
    if (names.length && !tagged) problems.push(`casos-de-uso/${holder.name}: nenhum teste citado em ${id} leva o [${id}].`);
  });
}

function checkExamDocs(root, { docsDir = path.join(root, 'docs') } = {}) {
  const problems = [];
  const apiPath = path.join(docsDir, 'API.md');
  const apiText = fs.existsSync(apiPath) ? fs.readFileSync(apiPath, 'utf8') : '';
  const index = checkIndex(root, apiText, problems);
  const cited = checkCitedPaths(root, docsDir, problems);
  checkUseCases(root, problems);
  return { problems, index, cited };
}

module.exports = { checkExamDocs, examRoutes, allRoutes, citedApiPaths, indexRows, EXAM_USE_CASES };
