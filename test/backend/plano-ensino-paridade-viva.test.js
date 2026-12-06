// Motor do Plano de Ensino, paridade com o gerador do Word rodando de verdade (opcional). A paridade
// que sempre roda é a dos resultados gravados em test/fixtures/plano-ensino/esperado/ (os outros
// testes plano-ensino-*). Este roda o gerar_plano_ensino.py apontado por ICLASS_GERADOR_PLANO, com
// um Python que tenha python-docx (ICLASS_PYTHON, python3 ou python), nos dois exemplos da
// especificação (sem e com logo) e nos casos do critério de aceite 3, e confere com conferirPlano:
// erros, avisos, tabela de validação, campos a preencher, código de saída e se o Word sai. Sem a
// variável ou sem o Python, pula e diz por quê. O gerador não fica no repositório.
//
//   ICLASS_GERADOR_PLANO=/caminho/gerar_plano_ensino.py node --test test/backend/plano-ensino-paridade-viva.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');
const GERADOR = process.env.ICLASS_GERADOR_PLANO ? path.resolve(process.env.ICLASS_GERADOR_PLANO) : '';
const ARQUIVOS = [
    'entrada/minimo.json', 'entrada/lpv.json',
    // Critério de aceite 3: um encontro a menos, capacidade sem encontro, bloco somando 3h40,
    // critério apontando para resultado inexistente.
    'casos/a1_encontro_a_menos_cru.json', 'casos/b_CS03_sem_encontro.json', 'casos/c_bloco_3h40.json', 'casos/d_criterio_R8.json',
];

// Chama o validar() do gerador e devolve o que ele retorna, em JSON.
const VALIDAR_PY = [
    'import importlib.util, json, sys',
    'sys.dont_write_bytecode = True',
    'spec = importlib.util.spec_from_file_location("gerar_plano_ensino", sys.argv[1])',
    'g = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(g)',
    'with open(sys.argv[2], encoding="utf-8") as fh:',
    '    d = json.load(fh)',
    'erros, avisos, tabela, cob = g.validar(d)',
    'sys.stdout.write(json.dumps({"erros": erros, "avisos": avisos, "tabela": tabela, "pendentes": cob["pendentes"]}, ensure_ascii=False))',
].join('\n');

function pythonComDocx() {
    const candidatos = [process.env.ICLASS_PYTHON, 'python3', 'python'].filter(Boolean);
    return candidatos.find(exe => spawnSync(exe, ['-X', 'utf8', '-c', 'import docx'], { encoding: 'utf8', timeout: 60000 }).status === 0) || null;
}

function motivoParaPular() {
    if (!GERADOR) return 'ICLASS_GERADOR_PLANO não está definida: defina com o caminho do gerar_plano_ensino.py para conferir com o gerador de verdade (a paridade com os resultados gravados em esperado/ roda sempre).';
    if (!fs.existsSync(GERADOR)) return `ICLASS_GERADOR_PLANO aponta para um arquivo que não existe: ${GERADOR}.`;
    if (!pythonComDocx()) return 'Não achei um Python com python-docx (ICLASS_PYTHON, python3 ou python): instale o python-docx para rodar o gerador.';
    return null;
}
const MOTIVO = motivoParaPular();

function rodar(python, args, tmp) {
    const env = { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp, PYTHONDONTWRITEBYTECODE: '1' };
    const r = spawnSync(python, ['-X', 'utf8', ...args], { cwd: FIXTURES, env, encoding: 'utf8', timeout: 180000 });
    assert.equal(r.error, undefined, String(r.error));
    return r;
}

test('[UC-PLANO-003] paridade viva: conferirPlano igual ao gerador rodando de verdade', { skip: MOTIVO || false }, async () => {
    const M = await import(pathToFileURL(path.join(ROOT, 'backend', 'utils', 'planoEnsino', 'index.mjs')).href);
    const python = pythonComDocx();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-plano-viva-'));
    const logoExiste = caminho => {
        try {
            return fs.statSync(path.resolve(FIXTURES, caminho)).isFile();
        } catch {
            return false;
        }
    };
    try {
        const execucoes = ARQUIVOS.map(relativo => ({ relativo, logo: null }));
        // Os exemplos também com o logo de teste na cópia do gerador (5.1).
        const logo = path.join(FIXTURES, 'logo-teste.png');
        execucoes.push({ relativo: 'entrada/minimo.json', logo }, { relativo: 'entrada/lpv.json', logo });
        for (const { relativo, logo: logoPath } of execucoes) {
            const rotulo = `${relativo}${logoPath ? ' com logo' : ''}`;
            const texto = fs.readFileSync(path.join(FIXTURES, relativo), 'utf8');
            const plano = JSON.parse(texto);
            let arquivo = path.join(FIXTURES, relativo);
            if (logoPath) {
                arquivo = path.join(tmp, 'com-logo.json');
                fs.writeFileSync(arquivo, JSON.stringify({ ...plano, meta: { ...plano.meta, marca: { ...plano.meta.marca, logo_path: logoPath } } }));
            }
            const validar = rodar(python, ['-c', VALIDAR_PY, GERADOR, arquivo], tmp);
            assert.equal(validar.status, 0, `${rotulo}: validar() do gerador\n${validar.stderr}`);
            const py = JSON.parse(validar.stdout);
            const docx = path.join(tmp, 'plano.docx');
            const cli = rodar(python, [GERADOR, arquivo, docx], tmp);
            const wordGerado = fs.existsSync(docx);
            fs.rmSync(docx, { force: true });

            const r = M.conferirPlano(plano, { textoJson: texto, logoExiste, ...(logoPath ? { logoPath } : {}) });
            assert.deepStrictEqual(r.gerador.erros, py.erros, `${rotulo}: erros`);
            assert.deepStrictEqual(r.gerador.avisos, py.avisos, `${rotulo}: avisos`);
            assert.deepStrictEqual(r.tabela.map(l => [l.item, l.resultado, l.situacao]), py.tabela, `${rotulo}: tabela`);
            // A V14 do gerador; as linhas "A preencher" dentro de um campo "linhas" vêm à parte (iclass).
            const v14 = r.porRegra.V14.filter(x => x.conferencia === 'gerador');
            assert.deepStrictEqual(v14.flatMap(x => x.caminhos), py.pendentes, `${rotulo}: campos a preencher`);
            assert.equal(r.gerador.codigoSaida, cli.status, `${rotulo}: código de saída\n${cli.stdout}${cli.stderr}`);
            if (r.podeGerarWord) assert.ok(wordGerado, `${rotulo}: o gerador fez o Word`);
            if (relativo.startsWith('entrada/')) {
                assert.deepStrictEqual([cli.status, r.podeGerarWord, r.podeEnviar], [0, true, true], rotulo);
            } else {
                assert.deepStrictEqual([cli.status, r.podeEnviar], [1, false], rotulo);
            }
        }
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
