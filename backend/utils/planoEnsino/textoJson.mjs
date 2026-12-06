// Motor do Plano de Ensino: o texto do arquivo JSON antes do JSON.parse (seção 7.5). Lê a entrada
// (texto ou bytes em UTF-8), dá o erro de sintaxe com linha e coluna iguais no Node e no navegador
// (as mensagens do JSON.parse mudam de um para o outro) e acha as chaves repetidas no mesmo objeto,
// que o JSON.parse esconde (fica a última). Funções puras, sem recursão: um arquivo fundo não estoura
// a pilha aqui. Quem usa: importarExportar.mjs.
const ESPACOS_JSON = ' \t\n\r';
const RE_NUMERO = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

const comecaValor = c => c === '"' || c === '{' || c === '[' || c === '-' || (c >= '0' && c <= '9') || 'tfn'.includes(c);

function caractere(c) {
    if (c === '"') return 'aspas';
    const codigo = c.codePointAt(0);
    return codigo < 0x20 || codigo === 0xfeff || codigo === 0xa0
        ? `U+${codigo.toString(16).toUpperCase().padStart(4, '0')}` : `"${c}"`;
}

// Percorre o texto pela gramática do JSON (a mesma do JSON.parse) sem recursão. Devolve o primeiro
// erro de sintaxe { posicao, motivo } e os caminhos das chaves repetidas no mesmo objeto. Serve
// para dar linha e coluna iguais no Node e no navegador, cujas mensagens do JSON.parse mudam.
export function examinarTextoJson(texto) {
    const n = texto.length;
    const pilha = [];
    const repetidas = [];
    let i = 0;
    let estado = 'valor';
    const falha = (posicao, motivo) => ({ erro: { posicao, motivo }, repetidas });
    // Fim do texto entre aspas que começa em i, ou falha.
    const lerTexto = () => {
        for (let j = i + 1; ; j += 1) {
            if (j >= n) return falha(i, 'texto entre aspas sem as aspas de fechamento');
            const c = texto.charCodeAt(j);
            if (c === 0x22) return j + 1;
            if (c < 0x20) return falha(j, `caractere de controle ${caractere(texto[j])} dentro das aspas (a quebra de linha se escreve \\n)`);
            if (c !== 0x5c) continue;
            const e = texto[j + 1];
            if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(texto.slice(j + 2, j + 6))) j += 5;
            else if (e !== undefined && '"\\/bfnrt'.includes(e)) j += 1;
            else return falha(Math.min(j + 1, n), 'barra invertida com escape inválido');
        }
    };
    for (;;) {
        while (i < n && ESPACOS_JSON.includes(texto[i])) i += 1;
        const topo = pilha[pilha.length - 1];
        const c = texto[i];
        if (estado === 'fim') {
            if (!topo) return i < n ? falha(i, 'há conteúdo depois do fim do JSON') : { erro: null, repetidas };
            const fecha = topo.objeto ? '}' : ']';
            if (c === fecha) {
                pilha.pop();
                i += 1;
            } else if (c === ',') {
                i += 1;
                estado = topo.objeto ? 'chave' : 'valor';
                if (!topo.objeto) topo.indice += 1;
                topo.aberto = false;
            } else if (i >= n) {
                return falha(i, `o arquivo terminou antes de fechar ${topo.objeto ? 'o objeto' : 'a lista'}`);
            } else {
                return falha(i, comecaValor(c) ? `falta uma vírgula antes deste ${topo.objeto ? 'campo' : 'item'}`
                    : `esperava "," ou "${fecha}" e encontrou ${caractere(c)}`);
            }
            continue;
        }
        if (i >= n) return falha(i, pilha.length ? 'o arquivo terminou no meio do JSON' : 'o arquivo está vazio');
        const virgula = topo && !topo.aberto;
        if (estado === 'chave') {
            if (c === '}' && !virgula) {
                pilha.pop();
                i += 1;
                estado = 'fim';
                continue;
            }
            if (c !== '"') return falha(i, c === '}' ? 'vírgula sobrando antes de "}"' : `esperava o nome de um campo entre aspas e encontrou ${caractere(c)}`);
            const fim = lerTexto();
            if (typeof fim !== 'number') return fim;
            const chave = JSON.parse(texto.slice(i, fim));
            if (topo.chaves.has(chave)) repetidas.push([...pilha.slice(0, -1).map(q => (q.objeto ? q.chave : q.indice)), chave]);
            topo.chaves.add(chave);
            topo.chave = chave;
            i = fim;
            while (i < n && ESPACOS_JSON.includes(texto[i])) i += 1;
            if (texto[i] !== ':') return falha(i, 'esperava ":" depois do nome do campo');
            i += 1;
            estado = 'valor';
            continue;
        }
        if (c === '{' || c === '[') {
            pilha.push(c === '{' ? { objeto: true, chaves: new Set(), chave: null, aberto: true } : { objeto: false, indice: 0, aberto: true });
            i += 1;
            estado = c === '{' ? 'chave' : 'valor';
            continue;
        }
        if (c === ']' && topo && !topo.objeto && !virgula) {
            pilha.pop();
            i += 1;
            estado = 'fim';
            continue;
        }
        if (c === '"') {
            const fim = lerTexto();
            if (typeof fim !== 'number') return fim;
            i = fim;
        } else if (c === '-' || (c >= '0' && c <= '9')) {
            RE_NUMERO.lastIndex = i;
            const m = RE_NUMERO.exec(texto);
            const fim = i + (m ? m[0].length : 1);
            if (!m || (fim < n && '0123456789.eE+-'.includes(texto[fim]))) return falha(Math.min(fim, n), 'número inválido');
            i = fim;
        } else {
            const literal = ['true', 'false', 'null'].find(w => texto.startsWith(w, i));
            if (!literal) {
                if (c === ']' || c === '}') {
                    return falha(i, c === ']' && topo && !topo.objeto ? 'vírgula sobrando antes de "]"' : `esperava um valor antes de "${c}"`);
                }
                if (c === ',') return falha(i, 'vírgula a mais: falta um valor antes dela');
                if (c === "'") return falha(i, 'o JSON usa aspas duplas ("), não aspas simples');
                if (c === '/') return falha(i, 'o JSON não aceita comentários');
                return falha(i, `valor inválido começando por ${caractere(c)}`);
            }
            i += literal.length;
        }
        if (topo) topo.aberto = false;
        estado = 'fim';
    }
}

function linhaColuna(texto, posicao) {
    const linhas = texto.slice(0, posicao).split(/\r\n|\r|\n/);
    return { linha: linhas.length, coluna: Array.from(linhas[linhas.length - 1]).length + 1 };
}

export function erroDeSintaxe(texto, excecao) {
    const { erro } = examinarTextoJson(texto);
    if (!erro) return { codigo: 'json', caminho: '', mensagem: `O arquivo não é um JSON válido (${excecao.message}).` };
    const { linha, coluna } = linhaColuna(texto, erro.posicao);
    return {
        codigo: 'json', caminho: '', linha, coluna, posicao: erro.posicao,
        mensagem: `O arquivo não é um JSON válido: ${erro.motivo} (linha ${linha}, coluna ${coluna}).`,
    };
}

// Texto do arquivo: string ou bytes em UTF-8 (Buffer, Uint8Array, ArrayBuffer). Devolve { texto } ou
// { erro } (codigo 'utf8').
export function lerEntrada(entrada) {
    if (typeof entrada === 'string') return { texto: entrada };
    let bytes = null;
    if (entrada instanceof ArrayBuffer) bytes = new Uint8Array(entrada);
    else if (ArrayBuffer.isView(entrada)) bytes = new Uint8Array(entrada.buffer, entrada.byteOffset, entrada.byteLength);
    if (!bytes) throw new TypeError('importarJson recebe o texto do arquivo (string) ou os bytes (Uint8Array ou ArrayBuffer).');
    try {
        return { texto: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) };
    } catch {
        return { erro: { codigo: 'utf8', caminho: '', mensagem: 'O arquivo não está em UTF-8: salve-o como UTF-8 e importe de novo.' } };
    }
}
