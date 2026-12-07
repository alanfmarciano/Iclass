// Leitor de YAML só do pedaço que os workflows do GitHub do IClass usam (fase 4: AG13 criou
// no ci-workflow.test.js; o AG29 trouxe para cá para o visual-config.test.js ler o
// visual.yml com as mesmas regras). Sem pacote de YAML: mapas e listas por recuo, texto entre
// aspas, bloco '|' (ou '|-') e lista entre colchetes; o resto é recusado com a linha do
// problema ("<nome> linha N: ..."), para um workflow fora desse pedaço não passar calado.
'use strict';

function lerYaml(texto, nome = 'yaml') {
    const linhas = texto.replace(/\r\n?/g, '\n').split('\n').map((bruta, i) => ({ bruta, numero: i + 1 }));
    let pos = 0;
    const erro = (linha, mensagem) => { throw new Error(`${nome} linha ${linha.numero}: ${mensagem}`); };
    const recuo = linha => linha.bruta.length - linha.bruta.trimStart().length;
    for (const linha of linhas) if (/^\s*\t/.test(linha.bruta)) erro(linha, 'tabulação no recuo');

    function proxima() {
        while (pos < linhas.length) {
            const t = linhas[pos].bruta.trim();
            if (t === '' || t.startsWith('#')) pos += 1;
            else break;
        }
        return pos < linhas.length ? linhas[pos] : null;
    }

    // Tira o comentário do fim (' #' fora de aspas).
    function semComentario(texto) {
        let aspa = null;
        for (let i = 0; i < texto.length; i += 1) {
            const c = texto[i];
            if (aspa) {
                if (c === aspa) aspa = null;
            } else if (c === '"' || c === "'") {
                if (i === 0 || /[\s[,]/.test(texto[i - 1])) aspa = c;
            } else if (c === '#' && (i === 0 || /\s/.test(texto[i - 1]))) {
                return texto.slice(0, i).trimEnd();
            }
        }
        return texto.trimEnd();
    }

    function escalar(texto, linha) {
        const t = texto.trim();
        if (t.startsWith("'")) {
            if (!/^'(?:[^']|'')*'$/.test(t)) erro(linha, `texto entre aspas simples mal fechado: ${t}`);
            return t.slice(1, -1).replace(/''/g, "'");
        }
        if (t.startsWith('"')) {
            try { return JSON.parse(t); } catch (_e) { erro(linha, `texto entre aspas duplas inválido: ${t}`); }
        }
        if (/^[{&*!%@`]/.test(t)) erro(linha, `valor que este leitor não entende: ${t}`);
        if (/:\s/.test(t)) erro(linha, `': ' dentro de um valor sem aspas: ${t}`);
        if (t === 'true') return true;
        if (t === 'false') return false;
        if (/^-?\d+$/.test(t)) return Number(t);
        return t;
    }

    function listaEntreColchetes(texto, linha) {
        const dentro = texto.trim();
        if (!dentro.endsWith(']')) erro(linha, `lista entre colchetes mal fechada: ${dentro}`);
        const corpo = dentro.slice(1, -1).trim();
        return corpo ? corpo.split(',').map(item => escalar(item, linha)) : [];
    }

    // Bloco literal '|' (ou '|-', sem a quebra de linha final): as linhas mais recuadas que a
    // chave, sem o recuo comum.
    function blocoLiteral(recuoDaChave, final) {
        const partes = [];
        while (pos < linhas.length) {
            const linha = linhas[pos];
            if (linha.bruta.trim() !== '' && recuo(linha) <= recuoDaChave) break;
            partes.push(linha.bruta);
            pos += 1;
        }
        while (partes.length && partes[partes.length - 1].trim() === '') partes.pop();
        const comum = Math.min(...partes.filter(p => p.trim()).map(p => p.length - p.trimStart().length));
        return partes.map(p => p.slice(comum)).join('\n') + (partes.length ? final : '');
    }

    function valor(resto, linha, recuoDaChave) {
        const limpo = semComentario(resto).trim();
        if (limpo === '') {
            const seguinte = proxima();
            if (!seguinte || recuo(seguinte) <= recuoDaChave) return null;
            return bloco(recuo(seguinte));
        }
        if (limpo === '|' || limpo === '|-') return blocoLiteral(recuoDaChave, limpo === '|' ? '\n' : '');
        if (limpo.startsWith('[')) return listaEntreColchetes(limpo, linha);
        return escalar(limpo, linha);
    }

    // "chave: resto" de uma linha (sem o recuo). Devolve [chave, resto] ou null.
    function chaveValor(conteudo) {
        const m = /^("[^"]*"|'[^']*'|[^\s'"#][^:]*?):(?:\s+(.*)|)$/.exec(conteudo);
        if (!m) return null;
        return [escalar(m[1], { numero: 0 }), m[2] || ''];
    }

    function entrada(objeto, conteudo, linha, recuoDaChave) {
        const par = chaveValor(conteudo);
        if (!par) erro(linha, `esperava "chave: valor": ${conteudo}`);
        const [chave, resto] = par;
        if (Object.hasOwn(objeto, chave)) erro(linha, `chave repetida: ${chave}`);
        objeto[chave] = valor(resto, linha, recuoDaChave);
    }

    function mapa(nivel, objeto = {}) {
        for (;;) {
            const linha = proxima();
            if (!linha) break;
            const r = recuo(linha);
            if (r < nivel) break;
            if (r > nivel) erro(linha, 'recuo inesperado');
            const conteudo = linha.bruta.slice(r);
            if (conteudo === '-' || conteudo.startsWith('- ')) erro(linha, 'item de lista no lugar de uma chave (recue a lista para dentro da chave)');
            pos += 1;
            entrada(objeto, conteudo, linha, r);
        }
        return objeto;
    }

    function sequencia(nivel) {
        const itens = [];
        for (;;) {
            const linha = proxima();
            if (!linha) break;
            const r = recuo(linha);
            if (r < nivel) break;
            if (r > nivel) erro(linha, 'recuo inesperado');
            const conteudo = linha.bruta.slice(r);
            if (!(conteudo === '-' || conteudo.startsWith('- '))) erro(linha, 'esperava um item de lista');
            pos += 1;
            const depois = conteudo.slice(1).trimStart();
            const recuoDoItem = r + (conteudo.length - depois.length);
            if (depois === '' || depois.startsWith('#')) {
                itens.push(valor('', linha, r));
            } else if (chaveValor(semComentario(depois))) {
                const objeto = {};
                entrada(objeto, depois, linha, recuoDoItem);
                itens.push(mapa(recuoDoItem, objeto));
            } else {
                itens.push(valor(depois, linha, r));
            }
        }
        return itens;
    }

    function bloco(nivel) {
        const linha = proxima();
        if (!linha) return null;
        const conteudo = linha.bruta.slice(recuo(linha));
        return conteudo === '-' || conteudo.startsWith('- ') ? sequencia(nivel) : mapa(nivel);
    }

    const primeira = proxima();
    if (!primeira) return {};
    if (recuo(primeira) !== 0) erro(primeira, 'o documento precisa começar sem recuo');
    const resultado = bloco(0);
    const sobra = proxima();
    if (sobra) erro(sobra, 'linha fora da estrutura');
    return resultado;
}

module.exports = { lerYaml };
