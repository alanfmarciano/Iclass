// O nome do site do instalar.sh (dominio_valido) alinhado com o endereço público que o IClass
// aceita (publicHostProblem de backend/utils/serverMode.js; trilha N, revisão do N1b).
//
// Antes: o instalador aceitava iclass.escola.local, sala.lan, iclass.corp, iclass.invalid,
// escola.home.arpa e iclass.localdomain, que o modo servidor recusa no boot. A instalação
// terminava, o iclass.service saía com 2 (configuração) e o instalador só dizia que o IClass
// não respondeu. Agora: tudo o que o dominio_valido aceita o IClass também aceita, e o nome só
// de dentro de uma rede é recusado logo, com o motivo. (Exceção conhecida: um rótulo xn--
// inventado, que não é punycode de verdade, passa no bash e o URL do Node recusa: o nome com
// acento o instalador já recusa como "não é um endereço válido", e o xn-- certo vem do registro
// do domínio.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const serverMode = require('../../backend/utils/serverMode.js');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const INSTALAR = path.resolve(__dirname, '..', '..', 'scripts', 'servidor', 'instalar.sh');

// As funções do instalador (dominio_valido e dominio_interno), tiradas do arquivo e rodadas
// no bash para cada nome: { nome: true|false }.
function instaladorAceita(nomes) {
    const texto = fs.readFileSync(INSTALAR, 'utf8');
    const funcao = nome => {
        const inicio = texto.indexOf(`\n${nome}() {`);
        assert.ok(inicio >= 0, `${nome} no instalar.sh`);
        return texto.slice(inicio + 1, texto.indexOf('\n}\n', inicio) + 2);
    };
    const script = `${funcao('dominio_valido')}\n${funcao('dominio_interno')}\n
for nome in "$@"; do if dominio_valido "$nome"; then echo "1 $nome"; else echo "0 $nome"; fi; done`;
    const r = spawnSync('bash', ['-c', script, 'teste', ...nomes], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return Object.fromEntries(r.stdout.trim().split('\n').map(linha => [linha.slice(2), linha[0] === '1']));
}

const iclassAceita = nome => serverMode.serverConfig({ ICLASS_MODO: 'servidor', ICLASS_URL_PUBLICA: `https://${nome}` }).problemas.length === 0;

const INTERNOS = [
    'iclass.escola.local', 'sala.lan', 'iclass.corp', 'iclass.invalid', 'escola.home.arpa', 'iclass.localdomain',
    'iclass.internal', 'iclass.intranet', 'iclass.localhost', 'a.b.local',
];
const BONS = [
    'iclass.escola.com.br', 'aulas.escola.com.br', 'escola.com', 'xn--escolao-2wa9a.com.br', 'iclass-2.escola.org',
    'local.escola.com.br', 'intranet.escola.com.br', 'iclass.corporativo.com.br', 'iclass.localizacao.com', 'a.io',
];
const RUINS = [
    'iclass', 'localhost', '127.0.0.1', '203.0.113.9', 'iclass escola', '*.escola.com.br', '.escola.com', 'escola.com.',
    'escola..com', '-a.escola.com', 'a-.escola.com', 'a_b.escola.com', `${'a'.repeat(64)}.escola.com`,
    `${Array(64).fill('abc').join('.')}.com`,
];

test('[UC-SERVIDOR-005] instalar.sh: o nome que o instalador aceita o IClass também aceita, e o nome só de dentro de uma rede é recusado', { skip: NO_WINDOWS }, () => {
    const resultado = instaladorAceita([...INTERNOS, ...BONS, ...RUINS]);
    for (const nome of INTERNOS) {
        assert.equal(resultado[nome], false, `${nome}: o instalador recusa`);
        assert.equal(iclassAceita(nome), false, `${nome}: o IClass recusa`);
    }
    for (const nome of BONS) {
        assert.equal(resultado[nome], true, `${nome}: o instalador aceita`);
        assert.equal(iclassAceita(nome), true, `${nome}: o IClass aceita`);
    }
    for (const nome of RUINS) assert.equal(resultado[nome], false, `${nome}: o instalador recusa`);
    // A regra que importa: nada que o instalador aceita faz o IClass recusar ligar.
    for (const [nome, aceito] of Object.entries(resultado)) {
        if (aceito) assert.equal(iclassAceita(nome), true, `${nome}: aceito pelo instalador e recusado pelo IClass`);
    }
});

test('[UC-SERVIDOR-005] instalar.sh com --dominio só de dentro de uma rede: código 2 e o motivo, antes de instalar qualquer coisa', { skip: NO_WINDOWS }, async () => {
    const s = sim.criarSimulacao({ ubuntu: '24.04' });
    try {
        const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), '3.2.0', {});
        const caminho = s.rcloneDeVersao('1.60.1');
        for (const nome of ['iclass.escola.local', 'IClass.Escola.Corp', 'https://iclass.invalid/']) {
            const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', nome, '--email', 'alan@escola.com.br'], { env: { PATH: caminho } });
            assert.equal(r.codigo, 2, r.tudo);
            assert.match(r.erro, /é um nome só de dentro de uma rede ou que não existe na internet \(terminado em \.local, .*\.invalid ou \.localhost\): os alunos de casa não chegam por ele, e o certificado HTTPS não sai\. Use o endereço do site na internet, como iclass\.escola\.com\.br\./, nome);
            assert.equal(fs.existsSync(path.join(s.raiz, 'etc/iclass/iclass.env')), false, `${nome}: nada gravado`);
        }
    } finally {
        s.apagar();
    }
});
