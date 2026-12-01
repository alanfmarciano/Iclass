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

if (docProblems.length) {
  console.error(`Documentação (versão, ajuda e provas) com problemas:\n- ${docProblems.join('\n- ')}`);
  process.exit(1);
}

console.log(`Rastreabilidade aprovada: ${automatedIds.length} casos automatizados possuem testes identificados.`);
console.log(`Versão ${rootPackage.version} no CHANGELOG.md e ajuda com ${helpFiles.length} textos e ${Object.values(helpAnchors).reduce((total, ids) => total + ids.size, 0)} temas conferidos.`);
console.log(`Provas: ${examDocs.index.rows} rotas no índice do API.md e ${examDocs.cited} caminhos /api/ citados nos documentos conferidos com o código.`);
if (pendingHelpLinks.length) console.log(`Botão de ajuda ainda pendente: ${pendingHelpLinks.join('; ')}.`);
