const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const matrixPath = path.join(root, 'docs', 'qualidade', 'MATRIZ_DE_RASTREABILIDADE.md');
const testRoots = [path.join(root, 'test'), path.join(root, 'web', 'src')];

function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(fullPath);
    return /\.(?:js|jsx|mjs|cjs)$/.test(entry.name) ? [fullPath] : [];
  });
}

if (!fs.existsSync(matrixPath)) {
  console.error(`Matriz não encontrada: ${matrixPath}`);
  process.exit(1);
}

const matrix = fs.readFileSync(matrixPath, 'utf8');
const automatedIds = [...matrix.matchAll(/^\|\s*(UC-[A-Z]+-\d+)\s*\|\s*Automatizado\s*\|/gm)]
  .map(match => match[1]);
const sources = testRoots.flatMap(walk)
  .map(file => ({ file, content: fs.readFileSync(file, 'utf8') }));

const missing = automatedIds.filter(id => !sources.some(source => source.content.includes(`[${id}]`)));
if (missing.length) {
  console.error(`Casos marcados como automatizados sem ID em testes: ${missing.join(', ')}`);
  process.exit(1);
}

// --- Versão e Novidades (fase 3, A1 / P6-S2: ENG-10; [UC-VERSAO-004]) ------------------
// O CHANGELOG.md começa por "## Não publicado" (o que cada grupo acrescenta) e a primeira
// versão abaixo dela é a do package.json da raiz (a fonte única, D7 do P6); o
// web/package.json tem a mesma versão.
const docProblems = [];
const rootPackage = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const webPackage = JSON.parse(fs.readFileSync(path.join(root, 'web', 'package.json'), 'utf8'));
if (webPackage.version !== rootPackage.version) docProblems.push(`web/package.json tem a versão ${webPackage.version} e o package.json da raiz, ${rootPackage.version}: as duas precisam ser iguais.`);
const changelogPath = path.join(root, 'CHANGELOG.md');
if (!fs.existsSync(changelogPath)) {
  docProblems.push('CHANGELOG.md não existe na raiz.');
} else {
  const headings = [...fs.readFileSync(changelogPath, 'utf8').matchAll(/^##\s+(.+?)\s*$/gm)].map(match => match[1]);
  if (headings[0] !== 'Não publicado') docProblems.push(`CHANGELOG.md precisa começar pela seção "## Não publicado" (achei "${headings[0] || 'nada'}").`);
  const released = headings.map(text => /^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/.exec(text)).filter(Boolean).map(match => match[1]);
  if (released[0] !== rootPackage.version) docProblems.push(`A primeira versão do CHANGELOG.md (${released[0] || 'nenhuma'}) não é a do package.json (${rootPackage.version}).`);
}

// --- Ajuda (fase 3, A1 / P6-S9: OPS-13; [UC-AJUDA-003]) ----------------------------------
// Só os cinco arquivos da D20 em conteudo/; âncoras {#id} bem formadas e sem repetição; e
// cada âncora que uma tela usa (helpTopic="..." no PageHeader, <HelpLink topic="..." />)
// existe no manual certo (instrutor.md, ou aluno.md com doc="aluno").
const helpDir = path.join(root, 'web', 'src', 'features', 'help', 'conteudo');
const HELP_FILES = ['aluno.md', 'instalacao-e-rede.md', 'instrutor.md', 'perguntas-frequentes.md', 'problemas.md'];
const helpFiles = fs.existsSync(helpDir) ? fs.readdirSync(helpDir).sort() : [];
if (JSON.stringify(helpFiles) !== JSON.stringify(HELP_FILES)) docProblems.push(`web/src/features/help/conteudo/ tem ${helpFiles.join(', ') || 'nada'}; precisam ser só os cinco: ${HELP_FILES.join(', ')} (escreva debaixo do título do seu tema em instrutor.md ou aluno.md).`);
const helpAnchors = {};
// Texto de cada tema, sem os comentários (<!-- -->): tema só com o título (ou só com o
// recado para quem escreve) não aparece na Ajuda (A22 / P6-S9b).
const helpBodies = {};
const helpTexts = {};
helpFiles.filter(name => HELP_FILES.includes(name)).forEach(name => {
  const text = fs.readFileSync(path.join(helpDir, name), 'utf8');
  const docId = name.replace(/\.md$/, '');
  helpTexts[docId] = text;
  const ids = [];
  const bodies = new Map();
  let current = null;
  let inFence = false;
  text.split(/\r?\n/).forEach(line => {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence || !/^##\s/.test(line)) { if (current) bodies.set(current, `${bodies.get(current)}\n${line}`); return; }
    current = null;
    const match = /\{#([^}]*)\}\s*$/.exec(line);
    if (!match) { if (name === 'instrutor.md' || name === 'aluno.md') docProblems.push(`${name}: o título "${line}" não tem âncora {#id}.`); return; }
    if (!/^[a-z0-9][a-z0-9-]*$/.test(match[1])) docProblems.push(`${name}: âncora {#${match[1]}} fora do formato (minúsculas sem acento, números e hífen).`);
    if (ids.includes(match[1])) docProblems.push(`${name}: âncora {#${match[1]}} repetida.`);
    ids.push(match[1]);
    current = match[1];
    bodies.set(current, '');
  });
  helpAnchors[docId] = new Set(ids);
  helpBodies[docId] = new Map([...bodies].map(([id, body]) => [id, body.replace(/<!--[\s\S]*?-->/g, '').trim()]));
});
const helpHasText = (docId, id) => !!(helpBodies[docId] && helpBodies[docId].get(id));
// Valor de um atributo JSX: "x", 'x', {"x"}, {'x'} ou {`x`} (sem ${}) dão o texto; outra
// expressão ({topico}, {cond ? 'a' : 'b'}) dá null, e a conferência recusa: a âncora
// precisa estar escrita na tela para o test:docs conferir.
function jsxAttribute(source, name) {
  const match = new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)'|\\{\\s*(?:"([^"]*)"|'([^']*)'|\`([^\`$]*)\`)\\s*\\}|(\\{))`).exec(source);
  if (!match) return undefined;
  if (match[6]) return null;
  return [1, 2, 3, 4, 5].map(index => match[index]).find(value => value !== undefined);
}

// O PageHeader repassa o helpTopic da tela ao HelpLink (topic={helpTopic}): é o único que
// pode usar uma expressão.
const HELP_FORWARDERS = new Set(['web/src/components/ui/PageHeader.jsx', 'web/src/components/ui/HelpLink.jsx']);
const screenSources = walk(path.join(root, 'web', 'src')).filter(file => /\.jsx$/.test(file) && !/\.test\.jsx$/.test(file)
  && !HELP_FORWARDERS.has(path.relative(root, file).replace(/\\/g, '/')));
const helpTopicsByFile = new Map();
screenSources.forEach(file => {
  // Comentários ficam de fora (o exemplo helpTopic="<âncora>" dos comentários não é uso).
  const content = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const relative = path.relative(root, file).replace(/\\/g, '/');
  const topics = [];
  for (const match of content.matchAll(/\bhelpTopic=[^\s>]*/g)) {
    const topic = jsxAttribute(content.slice(match.index), 'helpTopic');
    if (topic === null || topic === undefined) { docProblems.push(`${relative}: helpTopic precisa ser um texto escrito na tela (helpTopic="ancora"), para o test:docs conferir a âncora.`); continue; }
    topics.push(topic);
    if (!(helpAnchors.instrutor || new Set()).has(topic)) docProblems.push(`${relative}: helpTopic="${topic}" não existe em instrutor.md.`);
    else if (!helpHasText('instrutor', topic)) docProblems.push(`${relative}: helpTopic="${topic}" leva a um tema sem texto em instrutor.md (o "?" abriria "ainda está sendo escrito"): escreva o texto debaixo do título.`);
  }
  for (const match of content.matchAll(/<HelpLink\b([^>]*)>/g)) {
    const topic = jsxAttribute(match[1], 'topic');
    const doc = jsxAttribute(match[1], 'doc');
    if (topic === null || doc === null) { docProblems.push(`${relative}: <HelpLink> precisa de topic e doc escritos na tela (topic="ancora"), para o test:docs conferir a âncora.`); continue; }
    if (topic === undefined) continue;
    const docId = doc || 'instrutor';
    if (docId === 'instrutor') topics.push(topic);
    if (!(helpAnchors[docId] || new Set()).has(topic)) docProblems.push(`${relative}: <HelpLink topic="${topic}"${docId !== 'instrutor' ? ` doc="${docId}"` : ''}> aponta para uma âncora que não existe em ${docId}.md.`);
    else if (!helpHasText(docId, topic)) docProblems.push(`${relative}: <HelpLink topic="${topic}"${docId !== 'instrutor' ? ` doc="${docId}"` : ''}> leva a um tema sem texto em ${docId}.md: escreva o texto debaixo do título.`);
  }
  if (topics.length) helpTopicsByFile.set(relative, topics);
});

// As cinco telas com o botão "?" da D20 do P6 (UC-AJUDA-001). Chamada e Turmas eram da
// trilha B até a J2 e ganharam o botão no A22 (P6-S9b). Uma tela marcada "pendente" que
// já tem o botão, ou uma tela sem marca e sem o botão, reprova.
const HELP_LINK_SCREENS = [
  { arquivo: 'web/src/features/admin/ProvasPage.jsx', tema: 'provas' },
  { arquivo: 'web/src/features/admin/MonitorPage.jsx', tema: 'monitor' },
  { arquivo: 'web/src/features/admin/ChamadaPage.jsx', tema: 'chamada' },
  { arquivo: 'web/src/features/admin/SistemaPage.jsx', tema: 'sistema' },
  { arquivo: 'web/src/features/admin/TurmasPage.jsx', tema: 'turmas' },
];
const pendingHelpLinks = [];
HELP_LINK_SCREENS.forEach(screen => {
  if (!(helpAnchors.instrutor || new Set()).has(screen.tema)) docProblems.push(`instrutor.md: falta o tema {#${screen.tema}} da tela ${screen.arquivo}.`);
  const has = (helpTopicsByFile.get(screen.arquivo) || []).includes(screen.tema);
  if (screen.pendente && has) docProblems.push(`${screen.arquivo} já tem o botão de ajuda "${screen.tema}": tire a marca "pendente" dela em HELP_LINK_SCREENS (test/validate-traceability.js).`);
  if (!screen.pendente && !has) docProblems.push(`${screen.arquivo}: falta helpTopic="${screen.tema}" (ou <HelpLink topic="${screen.tema}" />), o botão "?" da D20.`);
  if (screen.pendente && !has) pendingHelpLinks.push(`${screen.arquivo.replace(/^.*\//, '')} (${screen.pendente})`);
});

// --- docs/README.md e menus citados na Ajuda (fase 3, A1 e A22 / P6-S9: D20 do P6;
// [UC-AJUDA-003]) ---------------------------------------------------------------------------
// Toda opção de menu citada ("[N] Rótulo") existe e confere com o rótulo de lá:
// - no README, a seção "## Início rápido (Windows)" é o menu do ligarIclassV3.bat (a pasta
//   do código, como o Alan usa hoje) e "## Menu do IClass (pacote)" é o menu do launcher em
//   Node (backend/scripts/launcher.js, o do pacote: atalho IClass e IClass.cmd);
// - nos textos da Ajuda para quem instala (instalacao-e-rede.md, perguntas-frequentes.md e
//   problemas.md), o menu do pacote.
// O README também leva ao manual (a Ajuda).
const readmePath = path.join(root, 'docs', 'README.md');
const launcherPath = path.join(root, 'ligarIclassV3.bat');
const nodeLauncherPath = path.join(root, 'backend', 'scripts', 'launcher.js');
const plainWords = text => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g) || [];
// "[N] Rótulo" citados num texto (Markdown): o rótulo vai até a pontuação ou o fim do negrito.
function citedMenuOptions(text) {
  return [...String(text).matchAll(/\[([0-9A-Z])\][*`]*\s*([^,.;:*`\u2014\n()]*)/g)].map(match => ({ key: match[1], label: match[2] }));
}
function checkCitedOptions(text, menu, where, menuName) {
  for (const { key, label } of citedMenuOptions(text)) {
    const words = menu.get(key);
    if (!words) { docProblems.push(`${where} cita a opção [${key}], que não existe no ${menuName}.`); continue; }
    const missing = plainWords(label).filter(word => word.length >= 3 && !words.has(word));
    if (missing.length) docProblems.push(`${where}: a opção [${key}] "${label.trim()}" não confere com o ${menuName} (${[...words].join(' ')}).`);
  }
}
// Menu do launcher em Node: as linhas { key: 'N', label: '...' } do launcher.js, também as
// que só aparecem na instalação pelo pacote ([9] e [V]); o que vem de ${...} fica de fora.
const nodeMenu = new Map();
if (fs.existsSync(nodeLauncherPath)) {
  for (const match of fs.readFileSync(nodeLauncherPath, 'utf8').matchAll(/\bkey:\s*'([0-9A-Z])',\s*label:\s*(['`])((?:(?!\2).)*)\2/g)) {
    const words = nodeMenu.get(match[1]) || new Set();
    plainWords(match[3].replace(/\$\{[^}]*\}/g, ' ')).forEach(word => words.add(word));
    nodeMenu.set(match[1], words);
  }
}
if (!nodeMenu.size) docProblems.push('backend/scripts/launcher.js: não achei as opções do menu ({ key: \'1\', label: \'...\' }).');
// Menu do ligarIclassV3.bat: as linhas "echo [N] - Rótulo".
const menu = new Map();
if (fs.existsSync(launcherPath)) {
  fs.readFileSync(launcherPath, 'utf8').split(/\r?\n/).forEach(line => {
    const match = /^\s*echo\s+(?:![A-Z]+!)?\[([0-9A-Z])\](?:![A-Z]+!)?\s+-\s+(.+)$/.exec(line);
    if (match) menu.set(match[1], new Set(plainWords(match[2].replace(/![A-Z]+!/g, ' '))));
  });
}
if (!fs.existsSync(readmePath) || !fs.existsSync(launcherPath)) {
  docProblems.push('docs/README.md ou ligarIclassV3.bat não existe.');
} else {
  const readme = fs.readFileSync(readmePath, 'utf8');
  const section = heading => new RegExp(`^## ${heading.replace(/[()]/g, '\\$&')}\\s*$([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(readme);
  const quick = section('Início rápido (Windows)');
  if (!menu.size) docProblems.push('ligarIclassV3.bat: não achei as opções do menu ("echo [N] - Rótulo").');
  if (!quick) docProblems.push('docs/README.md: falta a seção "## Início rápido (Windows)" com o menu do ligarIclassV3.bat.');
  else checkCitedOptions(quick[1], menu, 'docs/README.md', 'menu do ligarIclassV3.bat');
  const packaged = section('Menu do IClass (pacote)');
  if (!packaged) docProblems.push('docs/README.md: falta a seção "## Menu do IClass (pacote)" com o menu do launcher.js (o IClass instalado pelo pacote).');
  else {
    checkCitedOptions(packaged[1], nodeMenu, 'docs/README.md (Menu do IClass)', 'menu do launcher.js');
    const cited = new Set(citedMenuOptions(packaged[1]).map(option => option.key));
    const missingKeys = [...nodeMenu.keys()].filter(key => !cited.has(key));
    if (missingKeys.length) docProblems.push(`docs/README.md (Menu do IClass): faltam as opções ${missingKeys.map(key => `[${key}]`).join(', ')} do menu do launcher.js.`);
  }
  if (!readme.includes('../web/src/features/help/conteudo/')) docProblems.push('docs/README.md: falta o link para o manual de uso (../web/src/features/help/conteudo/, a Ajuda dentro do IClass).');
}
// O tema {#pasta-antiga} fala do IClass antigo, que se usa pelo menu do ligarIclassV3.bat.
// O manual do professor e a ajuda do aluno também são conferidos: uma opção citada ali
// ("[7] Fazer backup") precisa existir no menu do pacote com o mesmo rótulo.
['instalacao-e-rede', 'perguntas-frequentes', 'problemas', 'instrutor', 'aluno'].forEach(docId => {
  if (!helpBodies[docId]) return;
  helpBodies[docId].forEach((body, id) => {
    if (id === 'pasta-antiga') checkCitedOptions(body, menu, `${docId}.md {#${id}}`, 'menu do ligarIclassV3.bat');
    else checkCitedOptions(body, nodeMenu, `${docId}.md {#${id}}`, 'menu do IClass (launcher.js)');
  });
});

// --- Temas que a Ajuda precisa ter com texto (fase 3, A22 / P6-S9b: OPS-13) ---------------
// O guia de quem instala e os temas de entrar do aluno não podem ficar vazios: são o que se
// lê quando algo não funciona. O nome na rede (A21c) entra no guia com a porta UDP 5353.
const REQUIRED_HELP_TOPICS = {
  'instalacao-e-rede': ['como-funciona', 'requisitos', 'rede-e-firewall', 'instalar', 'menu', 'atualizar', 'backup', 'nome-na-rede', 'conexao-segura', 'pasta-antiga'],
  aluno: ['endereco', 'esqueci-a-senha', 'troca-de-senha', 'prova-e-conexao', 'conexao-segura'],
  instrutor: ['primeiros-passos', 'dashboard', 'endereco-da-sala', 'provas', 'monitor', 'chamada', 'turmas', 'sistema'],
};
Object.entries(REQUIRED_HELP_TOPICS).forEach(([docId, ids]) => ids.forEach(id => {
  if (!(helpAnchors[docId] || new Set()).has(id)) docProblems.push(`${docId}.md: falta o tema {#${id}}.`);
  else if (!helpHasText(docId, id)) docProblems.push(`${docId}.md: o tema {#${id}} está sem texto.`);
}));
if (helpBodies['instalacao-e-rede'] && !/UDP 5353/.test(helpBodies['instalacao-e-rede'].get('nome-na-rede') || '')) docProblems.push('instalacao-e-rede.md: o tema {#nome-na-rede} precisa citar a porta UDP 5353 (o firewall do nome na rede).');

// --- Rotas das provas na documentação (fase 3, A24 / P3-S14; [UC-PROVA-004]) -------------
// Índice das rotas da prova no docs/API.md igual ao código (rota e permissão), caminhos
// /api/ citados nos documentos existem, e os casos de uso da fase 3 das provas têm seção.
const examDocs = require('./docs-provas.js').checkExamDocs(root);
examDocs.problems.forEach(problem => docProblems.push(problem));

// --- Fechamento do P2 (notas e calendário) e do P4 (secretaria) (fase 3, B22 / P2-S10 e
// P4-S16) ------------------------------------------------------------------------------------
// A documentação técnica descreve o código de hoje, e o que o P2 e o P4 entregaram não volta
// a ficar sem documento:
// - docs/ARQUITETURA.md, item "7. Routers montados" de "server.js — ordem de montagem": os
//   routers que o server.js monta depois do guarda de /api/admin e, na linha "Dentro do
//   `admin.js`", o bloco de router.use do admin.js, os dois na ordem do código;
// - docs/ARQUITETURA.md cita cada arquivo de rotas e cada módulo de backend/utils do P2 e do P4;
// - docs/API.md tem cada rota desses arquivos (e as do P4 em adminAccounts.js): o caminho
//   inteiro ou, na seção (##) que traz o caminho pai, o fim dele como ".../close" ou "`/close`";
// - cada caso do P2 e do P4 (lista abaixo; caso novo desses grupos entra nela) marcado
//   Automatizado na MATRIZ tem a seção "## UC-... —" em docs/qualidade/casos-de-uso;
// - docs/MODELO_DADOS.md tem cada coleção de COLLECTION_TABLES (backend/database.js): a linha
//   "| `nome` |" da tabela das coleções ou o nome (ou o da tabela) no título de uma seção;
// - a Ajuda não tem recado "escreve aqui" só do P2 ou do P4: o que cita outro grupo, e o do
//   C22 (mesclar cadastros, outra trilha), ficam para quem escreve.
const readRoot = relative => {
  const file = path.join(root, relative);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
};
const architecture = readRoot('docs/ARQUITETURA.md');
const apiDoc = readRoot('docs/API.md');
const dataModel = readRoot('docs/MODELO_DADOS.md');
const serverSource = readRoot('backend/server.js');
const adminSource = readRoot('backend/routes/admin.js');
const routeFileExists = name => fs.existsSync(path.join(root, 'backend', 'routes', `${name}.js`));

// Ordem dos routers no server.js: os app.use depois do guarda de /api/admin, pelo nome do
// arquivo (require direto ou pela constante que o guarda).
const routeConstants = new Map([...serverSource.matchAll(/const\s+(\w+)\s*=\s*require\('\.\/routes\/(\w+)\.js'\)/g)].map(match => [match[1], match[2]]));
const guardAt = serverSource.indexOf("app.use('/api/admin', adminRbacGuard)");
const serverRouters = guardAt < 0 ? [] : [...serverSource.slice(guardAt).matchAll(/^app\.use\((.+)\);\s*$/gm)].map(match => {
  const argument = match[1].trim();
  const direct = /^require\('\.\/routes\/(\w+)\.js'\)/.exec(argument);
  return direct ? direct[1] : routeConstants.get(argument);
}).filter(Boolean);
if (!serverRouters.length) docProblems.push('backend/server.js: não achei os routers montados depois de app.use(\'/api/admin\', adminRbacGuard).');
const mountLine = architecture.split(/\r?\n/).find(line => /^7\. Routers montados/.test(line)) || '';
const documentedServerRouters = [...mountLine.matchAll(/`([A-Za-z]+)`/g)].map(match => match[1]).filter(routeFileExists);
if (JSON.stringify(documentedServerRouters) !== JSON.stringify(serverRouters)) {
  docProblems.push(`docs/ARQUITETURA.md, item "7. Routers montados": a ordem é ${documentedServerRouters.join(', ') || 'nenhuma'}, e o server.js monta ${serverRouters.join(', ')}.`);
}
const adminRouters = [...adminSource.matchAll(/^router\.use\((?:\w+\.)?(create\w+Router)\(/gm)].map(match => match[1]);
if (!adminRouters.length) docProblems.push('backend/routes/admin.js: não achei o bloco de router.use(create...Router()).');
const adminMountLine = architecture.split(/\r?\n/).find(line => line.includes('Dentro do `admin.js`')) || '';
const documentedAdminRouters = [...adminMountLine.matchAll(/`(create\w+Router)`/g)].map(match => match[1]);
if (JSON.stringify(documentedAdminRouters) !== JSON.stringify(adminRouters)) {
  docProblems.push(`docs/ARQUITETURA.md, linha "Dentro do \`admin.js\`": a ordem é ${documentedAdminRouters.join(', ') || 'nenhuma'}, e o admin.js monta ${adminRouters.join(', ')}.`);
}

// Arquivos de rotas e módulos do P2 e do P4.
const P2_P4_ROUTE_FILES = ['adminAcademic.js', 'adminGrading.js', 'adminDiary.js', 'adminReports.js', 'adminCertificates.js', 'adminStudentImport.js', 'adminGradeImport.js', 'adminCoursePackage.js', 'studentAcademic.js', 'public.js'];
const P2_P4_UTILS = ['gradingRules', 'gradebook', 'studentReport', 'academicCalendar', 'calendarFeed', 'icsCalendar', 'tabularFile', 'adminRoles', 'studentIdentity', 'enrollmentHistory', 'classDiary', 'reports', 'reportDefinitions', 'reportCards', 'materialReleases', 'studentLastAccess', 'studentImport', 'gradeImport', 'coursePackage', 'certificates'];
P2_P4_ROUTE_FILES.forEach(file => {
  if (!routeFileExists(file.replace(/\.js$/, ''))) docProblems.push(`backend/routes/${file} não existe: atualize a lista do P2 e do P4 no test/validate-traceability.js.`);
  else if (!architecture.includes(`\`${file}\``) && !architecture.includes(`\`routes/${file}\``)) docProblems.push(`docs/ARQUITETURA.md não cita o arquivo de rotas \`${file}\` (P2/P4).`);
});
P2_P4_UTILS.forEach(name => {
  if (!fs.existsSync(path.join(root, 'backend', 'utils', `${name}.js`))) docProblems.push(`backend/utils/${name}.js não existe: atualize a lista do P2 e do P4 no test/validate-traceability.js.`);
  else if (!architecture.includes(`utils/${name}.js`)) docProblems.push(`docs/ARQUITETURA.md não cita \`utils/${name}.js\` (P2/P4).`);
});

// Rotas do P2 e do P4 no API.md.
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const apiSections = apiDoc.split(/^(?=## )/m);
function apiDocuments(routePath) {
  if (apiDoc.includes(routePath)) return true;
  const parts = routePath.split('/');
  for (let at = parts.length - 1; at >= 3; at -= 1) {
    const parent = parts.slice(0, at).join('/');
    const suffix = escapeRegExp(parts.slice(at).join('/'));
    const bySuffix = new RegExp(`(?:\\.\\.\\.|…)/${suffix}(?![\\w-])|\`(?:[A-Z]+ )?/${suffix}(?![\\w/-])`);
    if (apiSections.some(section => section.includes(parent) && bySuffix.test(section))) return true;
  }
  return false;
}
const P4_ACCOUNT_ROUTES = ['/api/admin/roles', '/api/admin/account/profile', '/api/admin/account/end-other-sessions', '/api/admin/accounts/reset-password'];
const undocumentedRoutes = [];
P2_P4_ROUTE_FILES.forEach(file => {
  const source = readRoot(`backend/routes/${file}`);
  for (const match of source.matchAll(/router\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2/g)) {
    if (!apiDocuments(match[3])) undocumentedRoutes.push(`${match[1].toUpperCase()} ${match[3]} (${file})`);
  }
});
P4_ACCOUNT_ROUTES.forEach(route => { if (!apiDocuments(route)) undocumentedRoutes.push(`${route} (adminAccounts.js)`); });
if (undocumentedRoutes.length) docProblems.push(`docs/API.md não tem estas rotas do P2/P4: ${undocumentedRoutes.join('; ')}.`);

// Casos de uso do P2 e do P4 com a seção em docs/qualidade/casos-de-uso.
const P2_P4_CASES = [
  'UC-NOTAS-005', 'UC-NOTAS-006', 'UC-NOTAS-007', 'UC-NOTAS-008', 'UC-TENTATIVA-003', 'UC-CURSO-002', 'UC-CURSO-003',
  'UC-MATRICULA-002', 'UC-PRESENCA-005', 'UC-DASH-005', 'UC-BACKUP-008', 'UC-FUNDACAO-004',
  'UC-PAPEIS-001', 'UC-PAPEIS-002', 'UC-PAPEIS-003', 'UC-PAPEIS-004', 'UC-PAPEIS-005',
  'UC-CONTA-001', 'UC-CONTA-002', 'UC-CONTA-003', 'UC-CONTA-004', 'UC-IDENT-001', 'UC-IDENT-002', 'UC-IDENT-003',
  'UC-IMPORT-001', 'UC-IMPORT-002', 'UC-IMPORT-003', 'UC-IMPORT-004', 'UC-IMPORT-005',
  'UC-DIARIO-001', 'UC-DIARIO-002', 'UC-DIARIO-003', 'UC-DIARIO-004',
  'UC-RELATORIO-001', 'UC-RELATORIO-002', 'UC-RELATORIO-003', 'UC-RELATORIO-004', 'UC-RELATORIO-005',
  'UC-CERT-001', 'UC-CERT-002', 'UC-CERT-003', 'UC-CERT-004', 'UC-CERT-005', 'UC-CERT-006', 'UC-CERT-007', 'UC-CERT-008', 'UC-CERT-009',
  'UC-PACOTE-001', 'UC-PACOTE-002', 'UC-PACOTE-003', 'UC-PACOTE-004', 'UC-IMPRESSAO-001',
];
const caseDir = path.join(root, 'docs', 'qualidade', 'casos-de-uso');
const caseSections = new Map();
(fs.existsSync(caseDir) ? fs.readdirSync(caseDir).filter(name => name.endsWith('.md')) : []).forEach(name => {
  for (const match of fs.readFileSync(path.join(caseDir, name), 'utf8').matchAll(/^## (UC-[A-Z]+-\d+) — \S/gm)) {
    caseSections.set(match[1], [...(caseSections.get(match[1]) || []), name]);
  }
});
const automatedSet = new Set(automatedIds);
P2_P4_CASES.forEach(id => {
  if (!automatedSet.has(id)) docProblems.push(`${id} não está como Automatizado na MATRIZ: atualize a lista do P2 e do P4 no test/validate-traceability.js.`);
  else if (!caseSections.has(id)) docProblems.push(`docs/qualidade/casos-de-uso: falta a seção "## ${id} — ..." (caso do P2/P4).`);
  else if (caseSections.get(id).length > 1) docProblems.push(`docs/qualidade/casos-de-uso: ${id} tem seção em mais de um arquivo (${caseSections.get(id).join(', ')}).`);
});

// Coleções do banco no MODELO_DADOS.md.
const databaseSource = readRoot('backend/database.js');
const tablesBlock = databaseSource.slice(databaseSource.indexOf('const COLLECTION_TABLES'), databaseSource.indexOf('const TABLES_OUTSIDE_BACKUP'));
const collections = [...tablesBlock.matchAll(/tableEntry\(\s*'([^']+)',\s*'([^']+)'/g)].map(match => ({ collection: match[1], table: match[2] }));
if (!collections.length) docProblems.push('backend/database.js: não achei as coleções de COLLECTION_TABLES (tableEntry(\'coleção\', \'tabela\', ...)).');
const dataModelLines = dataModel.split(/\r?\n/);
collections.forEach(({ collection, table }) => {
  const row = dataModelLines.some(line => line.startsWith(`| \`${collection}\` |`));
  const heading = dataModelLines.some(line => /^#{2,3} /.test(line) && (line.includes(`\`${collection}\``) || line.includes(`\`${table}\``)));
  if (!row && !heading) docProblems.push(`docs/MODELO_DADOS.md não descreve a coleção \`${collection}\` (linha "| \`${collection}\` |" na tabela das coleções).`);
});

// docs/SEGURANCA.md: cada controle do P2 e do P4 tem a linha dele em "Controles
// implementados" (o login por matrícula, CRIT-05, e o documento impresso, C5, faltavam), e
// cada arquivo citado na coluna "Onde" dessas linhas existe; o "Histórico de correções" fica
// do mais novo para o mais antigo (a entrada de 2026-11-18 estava acima da de 2026-11-22).
const security = readRoot('docs/SEGURANCA.md');
const P2_P4_SECURITY_CONTROLS = [
  'Papéis e somente leitura', 'Turma encerrada', 'Importar planilha (alunos e notas)', 'Relatórios e documentos',
  'Diário de classe', 'Certificado e validação pública', 'Pacote de curso', 'Login por matrícula e aluno sem e-mail',
  'Documento impresso',
];
const controlsAt = security.indexOf('## Controles implementados');
const controlsEnd = controlsAt < 0 ? -1 : security.indexOf('\n## ', controlsAt + 1);
const controlsBlock = controlsAt < 0 ? '' : security.slice(controlsAt, controlsEnd < 0 ? undefined : controlsEnd);
const controlRows = new Map(controlsBlock.split(/\r?\n/).filter(line => line.startsWith('| ')).map(line => {
  const cells = line.split(' | ');
  return [cells[0].replace(/^\|\s*/, '').trim(), cells[cells.length - 1].replace(/\s*\|\s*$/, '')];
}));
const securityFileExists = cited => {
  const candidates = /^(web|test|backend|docs)\//.test(cited) ? [cited]
    : /^(utils|routes|scripts)\//.test(cited) ? [`backend/${cited}`]
    : /\.test\.js$/.test(cited) ? [`test/backend/${cited}`] : [cited, `backend/${cited}`];
  return candidates.some(candidate => fs.existsSync(path.join(root, candidate)));
};
P2_P4_SECURITY_CONTROLS.forEach(label => {
  if (!controlRows.has(label)) { docProblems.push(`docs/SEGURANCA.md: falta a linha "| ${label} |" em "Controles implementados" (controle do P2/P4).`); return; }
  for (const match of controlRows.get(label).matchAll(/`([^`\s]+\.(?:js|jsx|md))`/g)) {
    if (!securityFileExists(match[1])) docProblems.push(`docs/SEGURANCA.md, linha "${label}": o arquivo \`${match[1]}\` não existe.`);
  }
});
const historyAt = security.indexOf('## Histórico de correções');
const historyEnd = historyAt < 0 ? -1 : security.indexOf('### Pendências conhecidas', historyAt);
const historyDates = historyAt < 0 ? [] : [...security.slice(historyAt, historyEnd < 0 ? undefined : historyEnd).matchAll(/^### (\d{4}-\d{2}(?:-\d{2})?) /gm)].map(match => match[1]);
if (!historyDates.length) docProblems.push('docs/SEGURANCA.md: não achei as entradas "### AAAA-MM-DD — ..." do "Histórico de correções".');
historyDates.forEach((date, index) => {
  const previous = historyDates[index - 1];
  if (!previous) return;
  // Entrada só com o mês ('2026-11') compara só pelo mês: fica em qualquer lugar entre os dias dele.
  const size = Math.min(date.length, previous.length);
  if (date.slice(0, size) > previous.slice(0, size)) docProblems.push(`docs/SEGURANCA.md, "Histórico de correções": a entrada de ${date} está depois da de ${previous} (a ordem é do mais novo para o mais antigo).`);
});

// A planilha baixada não tem fórmula, mas o XLSX não é "só texto": números, notas,
// percentuais e datas saem como valores numéricos (`buildXlsx`, `reports.js` XLSX_FORMATS).
const reportsRow = controlsBlock.split(/\r?\n/).find(line => line.startsWith('| Relatórios e documentos |')) || '';
if (reportsRow && (/XLSX só com texto/.test(reportsRow) || !/sem fórmula/.test(reportsRow) || !/valores numéricos/.test(reportsRow))) {
  docProblems.push('docs/SEGURANCA.md, linha "Relatórios e documentos": diga que a planilha sai sem fórmula e que o XLSX leva números, notas, percentuais e datas como valores numéricos (não é "só texto inlineStr").');
}

// A aplicação de recuperação (finalidade `recuperacao`) é a recuperação da etapa do item,
// mas com a regra da etapa 'nenhuma' (o padrão dos critérios) ela entra como recuperação
// final, e o resultado é o da regra (gradingRules.js, applyRecovery), não sempre a maior.
['docs/API.md', 'docs/MODELO_DADOS.md'].forEach(relative => {
  readRoot(relative).split(/\r?\n/).forEach((line, index) => {
    if (!/finalidade/.test(line) || !/`recuperacao`/.test(line) || !/etapa do item/.test(line)) return;
    if (!/regra da etapa/.test(line) || !/recuperação final/.test(line) || !/`media`/.test(line)) {
      docProblems.push(`${relative}:${index + 1}: a aplicação de recuperação segue a regra da etapa e, com a regra da etapa \`nenhuma\` (o padrão), entra como recuperação final pela regra final (\`substitui_se_maior\`, \`media\` ou \`ate_a_minima\`); cite as duas regras.`);
    }
  });
});

// Promessa presa a uma junção que já passou ("a tela esconde até a J2", "depois da J2"):
// a documentação técnica descreve o código de hoje (a recuperação já aparece desde a J2).
const PAST_JUNCTION = /\b(?:até a|depois da|antes da) J[0-3]\b/g;
['docs/API.md', 'docs/ARQUITETURA.md', 'docs/MODELO_DADOS.md', 'docs/SEGURANCA.md'].forEach(relative => {
  readRoot(relative).split(/\r?\n/).forEach((line, index) => {
    for (const match of line.matchAll(PAST_JUNCTION)) {
      docProblems.push(`${relative}:${index + 1}: "${match[0]}" fala de uma junção que já passou; descreva o que o código faz hoje.`);
    }
  });
});

// Recados da Ajuda só do P2 ou do P4.
Object.entries(helpTexts).forEach(([docId, text]) => {
  for (const match of text.matchAll(/<!--([\s\S]*?)-->/g)) {
    const note = match[1];
    if (!/escrev/i.test(note) || !/\bP[24]\b/.test(note) || /\bP[1356]\b/.test(note) || /\bC22\b/.test(note)) continue;
    docProblems.push(`${docId}.md: o recado "${note.trim().slice(0, 80)}" é do P2 ou do P4, que já fecharam (B22): escreva o tema e tire o recado.`);
  }
});

if (docProblems.length) {
  console.error(`Documentação (versão, ajuda e provas) com problemas:\n- ${docProblems.join('\n- ')}`);
  process.exit(1);
}

console.log(`Rastreabilidade aprovada: ${automatedIds.length} casos automatizados possuem testes identificados.`);
console.log(`Versão ${rootPackage.version} no CHANGELOG.md e ajuda com ${helpFiles.length} textos e ${Object.values(helpAnchors).reduce((total, ids) => total + ids.size, 0)} temas conferidos.`);
console.log(`Provas: ${examDocs.index.rows} rotas no índice do API.md e ${examDocs.cited} caminhos /api/ citados nos documentos conferidos com o código.`);
if (pendingHelpLinks.length) console.log(`Botão de ajuda ainda pendente: ${pendingHelpLinks.join('; ')}.`);
