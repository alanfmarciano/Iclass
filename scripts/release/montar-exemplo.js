#!/usr/bin/env node
// Monta o pacote do curso de exemplo (fase 3, A21 / P6-S7: OPS-09; D18 do desenho do P6).
// Uso:
//   node scripts/release/montar-exemplo.js [--conteudo <pasta>] [--saida <arquivo>]
// Gera exemplos/curso-exemplo.iclass-curso.zip no formato do pacote de curso (P4-S14,
// utils/coursePackage.js exportCoursePackage) a partir das 30 apostilas e avaliações
// canônicas de content/ (FUTEC, FECOP e IRCOM, 1 a 5) e das imagens que elas citam. As
// cópias (_JOYA, _CURSO_LEGACY_01_COPIA) e a Apostila_TEST_1 não entram: o pacote leva só
// o que a estrutura do curso cita. Sem alunos, turmas, notas ou qualquer dado de pessoa.
//
// O pacote só vai na pasta exemplos/ do pacote de release quando o Alan responder "sim" à
// pergunta P-F3 (as apostilas são dele). Até lá o montar-pacote.js não chama este script,
// o arquivo não existe na instalação e o botão "Carregar curso de exemplo" do assistente
// não aparece. Na instalação, POST /api/admin/setup/example-course importa este arquivo.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { exportCoursePackage } = require('../../backend/utils/coursePackage.js');
const { parseEvaluationMarkdownWithWarnings } = require('../../backend/utils/parser.js');
const { legacyDemoStructure } = require('../../backend/utils/demoCourse.js');

const ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_CONTENT = path.join(ROOT, 'content');
const DEFAULT_OUTPUT = path.join(ROOT, 'exemplos', 'curso-exemplo.iclass-curso.zip');
const EXAMPLE_COURSE = Object.freeze({
    id: 'curso_exemplo',
    name: 'Curso Técnico em TI (exemplo)',
    description: 'Curso de exemplo com os módulos FUTEC, FECOP e IRCOM: apostilas e avaliações para conhecer o IClass. Pode ser alterado ou excluído.',
});

class ExampleError extends Error {}

function parseArgs(argv) {
    const options = { conteudo: DEFAULT_CONTENT, saida: DEFAULT_OUTPUT, ajuda: false };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--ajuda' || arg === '-h') { options.ajuda = true; continue; }
        if (arg === '--conteudo' || arg === '--saida') {
            if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new ExampleError(`A opção ${arg} precisa de um valor.`);
            options[arg.slice(2)] = path.resolve(argv[i + 1]);
            i += 1;
            continue;
        }
        throw new ExampleError(`Opção desconhecida: ${arg}`);
    }
    return options;
}

// As avaliações do curso, lidas dos .md de content/ como o boot do modo demonstração faz.
function readEvaluations(contentDir, structure) {
    const evaluations = {};
    const problems = [];
    structure.forEach(module => module.units.forEach(unit => {
        const key = unit.avaliacaoKey;
        const file = path.join(contentDir, `${key}.md`);
        if (!fs.existsSync(file)) { problems.push(`falta ${key}.md`); return; }
        const { evaluation, avisos } = parseEvaluationMarkdownWithWarnings(fs.readFileSync(file, 'utf8'), key);
        if (!evaluation) { problems.push(`${key}.md não tem questões que o IClass entenda`); return; }
        avisos.forEach(aviso => problems.push(`${key}: ${aviso}`));
        evaluations[key] = evaluation;
    }));
    return { evaluations, problems };
}

// Monta o pacote e grava em saida. Devolve { arquivo, bytes, sha256, contagens }. Recusa
// (ExampleError) se alguma apostila, avaliação ou imagem citada faltar: um exemplo
// incompleto não vai para as escolas.
async function montarExemplo({ conteudo = DEFAULT_CONTENT, saida = DEFAULT_OUTPUT, now = Date.now() } = {}) {
    if (!fs.existsSync(conteudo) || !fs.statSync(conteudo).isDirectory()) throw new ExampleError(`Pasta de conteúdo não encontrada: ${conteudo}`);
    const structure = legacyDemoStructure();
    const { evaluations, problems } = readEvaluations(conteudo, structure);
    if (problems.length) throw new ExampleError(`As avaliações do exemplo têm problemas:\n  - ${problems.join('\n  - ')}`);
    const memory = {
        courses: [{ ...EXAMPLE_COURSE, structure, status: 'active', deleted: false, deletedAt: null }],
        evaluations,
        classes: [],
        library: [],
        questionBank: [],
    };
    // Nenhum arquivo de /uploads: a pasta vazia garante que nada desta máquina entra.
    const emptyUploads = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-exemplo-uploads-'));
    let built;
    try {
        built = await exportCoursePackage(memory, EXAMPLE_COURSE.id, {
            contentDir: conteudo,
            uploadsDir: emptyUploads,
            imagesDir: path.join(conteudo, 'imagens'),
            now,
        });
    } finally {
        fs.rmSync(emptyUploads, { recursive: true, force: true });
    }
    if (built.foraDoPacote.length) {
        const lista = built.foraDoPacote.map(item => `${item.arquivo} (${item.motivo})`).join('\n  - ');
        throw new ExampleError(`Faltam arquivos citados no curso de exemplo:\n  - ${lista}`);
    }
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    const temp = `${saida}.${process.pid}.tmp`;
    fs.writeFileSync(temp, built.buffer);
    fs.renameSync(temp, saida);
    return {
        arquivo: saida,
        bytes: built.bytes,
        sha256: crypto.createHash('sha256').update(built.buffer).digest('hex'),
        contagens: built.contagens,
    };
}

const HELP = `Monta o pacote do curso de exemplo do IClass (apostilas de TI).

  node scripts/release/montar-exemplo.js [--conteudo <pasta>] [--saida <arquivo>]

  --conteudo <pasta>   de onde vêm as apostilas e avaliações (padrão: content/)
  --saida <arquivo>    onde gravar o pacote (padrão: exemplos/curso-exemplo.iclass-curso.zip)`;

async function main(argv = process.argv.slice(2)) {
    let options;
    try {
        options = parseArgs(argv);
    } catch (error) {
        process.stderr.write(`${error.message}\n\n${HELP}\n`);
        return 1;
    }
    if (options.ajuda) { process.stdout.write(`${HELP}\n`); return 0; }
    try {
        const result = await montarExemplo(options);
        const c = result.contagens;
        process.stdout.write(`Curso de exemplo gravado em ${result.arquivo}\n`);
        process.stdout.write(`  ${c.modulos} módulos, ${c.unidades} unidades, ${c.apostilas} apostilas, ${c.avaliacoes} avaliações (${c.questoesNasAvaliacoes} questões), ${c.imagens} imagens\n`);
        process.stdout.write(`  ${(result.bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB, SHA-256 ${result.sha256}\n`);
        return 0;
    } catch (error) {
        process.stderr.write(`${error instanceof ExampleError ? error.message : (error && error.stack) || error}\n`);
        return 1;
    }
}

if (require.main === module) {
    main().then(code => { process.exitCode = code; });
}

module.exports = { EXAMPLE_COURSE, ExampleError, montarExemplo, parseArgs, main };
