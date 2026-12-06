// Conferidor do esquema JSON do Plano de Ensino (JSON Schema draft 2020-12), base da regra V16
// (especificação, seção 6, e seção 9). Escrito sem pacote, só com o que o Node 20 e o navegador
// têm: a tela (Vite) e o servidor (await import()) usam o mesmo código.
//
// Conhece as palavras-chave que o esquema do plano usa e algumas vizinhas. Palavra desconhecida
// faz a preparação falhar: ninguém pode achar que uma regra está sendo conferida quando não está.
//
// Referência: o jsonschema do Python (Draft202012Validator com FormatChecker), com que a
// especificação testou o esquema. As respostas em test/fixtures/plano-ensino/esperado/ saíram
// dele, e o conjunto de (caminho, palavra) dos erros tem de bater. As mensagens são nossas.
//
// Diferença de propósito: o "pattern" segue o ECMA-262 (RegExp com a flag u), como o draft 2020-12
// manda, e não o "re" do Python. Aqui o "$" não aceita um \n no fim, o \d é só 0-9, o \s inclui
// U+FEFF e não inclui U+0085 nem U+001C a U+001F, e o "." não casa \r, U+2028 nem U+2029 (o do
// Python só não casa \n). A limpeza de texto (seção 5.0) tira esses caracteres antes de validar.
// Os casos ficam fixados em DIVERGENCIAS (test/backend/plano-ensino-esquema.test.js).
//
// Plano com mais de LIMITE_PROFUNDIDADE níveis (ou circular) sai com um erro só, sem descer nele.
import { LIMITE_PROFUNDIDADE, mensagemProfundidade, profundidade } from './comum.mjs';
import esquemaPlano from './esquemaPlano.mjs';
import { CLASSE_DIGITO_PYTHON } from './unicodePython.mjs';

const DIALETO = 'https://json-schema.org/draft/2020-12/schema';
const TIPOS = ['null', 'boolean', 'object', 'array', 'number', 'string', 'integer'];

// Só anotam: não validam nada. Chave que começa com "x-" (como x-origem) também é anotação.
const ANOTACOES = ['title', 'description', 'examples', 'default', '$comment', 'deprecated', 'readOnly', 'writeOnly'];
const VALIDACAO = [
    '$schema', '$id', '$defs', '$ref',
    'type', 'enum', 'const',
    'required', 'properties', 'patternProperties', 'additionalProperties', 'dependentRequired',
    'items', 'prefixItems', 'minItems', 'maxItems', 'uniqueItems',
    'minLength', 'maxLength', 'pattern', 'format',
    'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
    'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else',
];
export const PALAVRAS_CONHECIDAS = Object.freeze([...VALIDACAO, ...ANOTACOES]);

// Formatos que o FormatChecker do jsonschema 4.26 confere de verdade, com o pacote idna e sem os
// opcionais (rfc3339-validator, fqdn, rfc3987, webcolors...). Os demais nomes, como "date-time" e
// "hostname", ele aceita sem conferir; aqui também. O esquema do plano não usa "format".
const FORMATOS = new Map([
    // is_date: ^\d{4}-\d{2}-\d{2}$ em ASCII e date.fromisoformat (ano de 1 a 9999).
    ['date', { descricao: 'uma data válida no formato aaaa-mm-dd', confere: eData }],
    // is_email: só procura o @.
    ['email', { descricao: 'um e-mail (falta o @)', confere: (s) => s.includes('@') }],
    ['idn-email', { descricao: 'um e-mail (falta o @)', confere: (s) => s.includes('@') }],
    // is_ipv4: ipaddress.IPv4Address (quatro partes em ASCII, sem zero à esquerda, até 255).
    ['ipv4', { descricao: 'um endereço IPv4 válido', confere: eIpv4 }],
    // O "time" do FormatChecker() sem rascunho é o do draft 3: strptime(s, '%H:%M:%S').
    ['time', { descricao: 'um horário válido (hh:mm:ss)', confere: (s) => HORA_STRPTIME.test(s) }],
]);
// Conferidos pelo jsonschema com regras do Python que este código não repete fielmente
// (ipaddress, re, idna, uuid.UUID): usar um deles no esquema faz a preparação falhar.
const FORMATOS_RECUSADOS = ['ipv6', 'regex', 'idn-hostname', 'uuid'];

// %H do Python 3.13 é 2[0-3]|[0-1]\d|\d| \d e o \d dele é qualquer dígito Unicode (Nd) do
// Unicode 15.1 (a tabela do Python, unicodePython.mjs; o \p{Nd} do Node 22 já tem dígitos mais
// novos). Segundo 60 ou 61 passa no strptime, mas o datetime recusa, então só 0-59 vale.
const D = `[${CLASSE_DIGITO_PYTHON}]`;
const HORA_STRPTIME = new RegExp(`^(?:2[0-3]|[01]${D}|${D}| ${D}):(?:[0-5]${D}|${D}):(?:[0-5]${D}|${D})$`, 'u');

function eData(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return false;
    const ano = Number(m[1]);
    const mes = Number(m[2]);
    const dia = Number(m[3]);
    if (ano < 1 || mes < 1 || mes > 12 || dia < 1) return false;
    const bissexto = ano % 4 === 0 && (ano % 100 !== 0 || ano % 400 === 0);
    const dias = mes === 2 ? (bissexto ? 29 : 28) : [4, 6, 9, 11].includes(mes) ? 30 : 31;
    return dia <= dias;
}

function eIpv4(s) {
    const partes = s.split('.');
    return partes.length === 4 && partes.every((p) => /^(?:0|[1-9][0-9]{0,2})$/.test(p) && Number(p) <= 255);
}

// ----------------------------------------------------------------------------- preparação
const SEMPRE = Object.freeze({ booleano: true });
const NUNCA = Object.freeze({ booleano: false });
const preparados = new WeakMap();

function eObjeto(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function temCampo(obj, chave) {
    // undefined conta como ausente: é o que o JSON.stringify da exportação faz com a chave.
    return Object.prototype.hasOwnProperty.call(obj, chave) && obj[chave] !== undefined;
}

function chavesPresentes(obj) {
    return Object.keys(obj).filter((k) => obj[k] !== undefined);
}

function falhar(onde, motivo) {
    throw new Error(`Esquema inválido em ${onde}: ${motivo}.`);
}

function trechoPonteiro(chave) {
    return String(chave).replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * Prepara o validador de um esquema uma vez só (fica guardado para o mesmo objeto). Lança Error
 * com o lugar do problema se o esquema tiver palavra-chave desconhecida, $ref que não é local,
 * pattern que o JavaScript não aceita ou valor malformado. O esquema não pode mudar depois.
 */
export function prepararEsquema(esquema = esquemaPlano) {
    if (typeof esquema === 'boolean') return esquema ? SEMPRE : NUNCA;
    if (!eObjeto(esquema)) throw new TypeError('O esquema precisa ser um objeto JSON Schema.');
    let raiz = preparados.get(esquema);
    if (!raiz) {
        raiz = new Preparador(esquema).raiz;
        preparados.set(esquema, raiz);
    }
    return raiz;
}

class Preparador {
    constructor(esquema) {
        this.esquema = esquema;
        this.nos = new Map(); // objeto do esquema -> nó; o $ref recursivo (noConhecimento) reaproveita o nó
        this.base = null;
        if (esquema.$id !== undefined) {
            if (typeof esquema.$id !== 'string') falhar('#/$id', '$id precisa ser texto');
            this.base = esquema.$id.split('#')[0];
        }
        this.raiz = this.no(esquema, '#');
    }

    no(sub, onde) {
        if (sub === true) return SEMPRE;
        if (sub === false) return NUNCA;
        if (!eObjeto(sub)) falhar(onde, 'o esquema precisa ser um objeto, true ou false');
        const pronto = this.nos.get(sub);
        if (pronto) return pronto;
        const n = { onde };
        this.nos.set(sub, n);
        for (const [palavra, valor] of Object.entries(sub)) {
            this.palavra(n, sub, palavra, valor, `${onde}/${trechoPonteiro(palavra)}`);
        }
        return n;
    }

    lista(valor, onde) {
        if (!Array.isArray(valor) || valor.length === 0) falhar(onde, 'precisa ser uma lista de esquemas com pelo menos 1 item');
        return valor.map((s, i) => this.no(s, `${onde}/${i}`));
    }

    regex(fonte, onde) {
        if (typeof fonte !== 'string') falhar(onde, 'o padrão precisa ser texto');
        try {
            return new RegExp(fonte, 'u');
        } catch {
            return falhar(onde, `padrão que o JavaScript não aceita (flag u): ${fonte}`);
        }
    }

    palavra(n, sub, palavra, valor, onde) {
        const naoNegativo = () => {
            if (!Number.isInteger(valor) || valor < 0) falhar(onde, 'precisa ser inteiro maior ou igual a 0');
            n[palavra] = valor;
        };
        const textos = (v, ondeV) => {
            if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) falhar(ondeV, 'precisa ser uma lista de textos');
            return v;
        };
        switch (palavra) {
            case '$schema':
                if (sub !== this.esquema) falhar(onde, '$schema só na raiz');
                if (valor !== DIALETO && valor !== `${DIALETO}#`) falhar(onde, `só o draft 2020-12 (${DIALETO})`);
                return;
            case '$id':
                if (sub !== this.esquema) falhar(onde, '$id só na raiz (recurso embutido não é suportado)');
                return;
            case '$defs':
                if (!eObjeto(valor)) falhar(onde, 'precisa ser um objeto');
                // Prepara todas as definições, também as que nenhum $ref usa: palavra desconhecida
                // em qualquer lugar do esquema já falha aqui.
                for (const [nome, def] of Object.entries(valor)) this.no(def, `${onde}/${trechoPonteiro(nome)}`);
                return;
            case '$ref':
                n.ref = this.resolver(valor, onde);
                return;
            case 'type': {
                const tipos = Array.isArray(valor) ? valor : [valor];
                if (!tipos.length || tipos.some((t) => !TIPOS.includes(t)) || new Set(tipos).size !== tipos.length) {
                    falhar(onde, `tipo desconhecido; use ${TIPOS.join(', ')}`);
                }
                n.tipos = tipos;
                return;
            }
            case 'enum':
                if (!Array.isArray(valor)) falhar(onde, 'precisa ser uma lista');
                n.enum = valor;
                return;
            case 'const':
                n.temConst = true;
                n.const = valor;
                return;
            case 'required':
                n.required = textos(valor, onde);
                return;
            case 'properties':
                if (!eObjeto(valor)) falhar(onde, 'precisa ser um objeto');
                n.properties = new Map(Object.entries(valor).map(([k, s]) => [k, this.no(s, `${onde}/${trechoPonteiro(k)}`)]));
                return;
            case 'patternProperties':
                if (!eObjeto(valor)) falhar(onde, 'precisa ser um objeto');
                n.patternProperties = Object.entries(valor).map(([p, s]) => {
                    const ondeP = `${onde}/${trechoPonteiro(p)}`;
                    return [this.regex(p, ondeP), this.no(s, ondeP)];
                });
                return;
            case 'dependentRequired':
                if (!eObjeto(valor)) falhar(onde, 'precisa ser um objeto');
                n.dependentRequired = Object.entries(valor).map(([k, v]) => [k, textos(v, `${onde}/${trechoPonteiro(k)}`)]);
                return;
            case 'prefixItems':
                n.prefixItems = this.lista(valor, onde);
                return;
            case 'minItems': case 'maxItems': case 'minLength': case 'maxLength':
                naoNegativo();
                return;
            case 'uniqueItems':
                if (typeof valor !== 'boolean') falhar(onde, 'precisa ser true ou false');
                n.uniqueItems = valor;
                return;
            case 'pattern':
                n.pattern = this.regex(valor, onde);
                n.padrao = valor; // o .source da RegExp escapa a barra: a mensagem mostra o texto do esquema
                return;
            case 'format':
                if (typeof valor !== 'string') falhar(onde, 'precisa ser texto');
                if (FORMATOS_RECUSADOS.includes(valor)) falhar(onde, `o formato "${valor}" não é conferido aqui como no jsonschema`);
                if (FORMATOS.has(valor)) n.formato = FORMATOS.get(valor);
                return;
            case 'minimum': case 'maximum': case 'exclusiveMinimum': case 'exclusiveMaximum':
                if (typeof valor !== 'number' || !Number.isFinite(valor)) falhar(onde, 'precisa ser um número');
                n[palavra] = valor;
                return;
            case 'allOf': case 'anyOf': case 'oneOf':
                n[palavra] = this.lista(valor, onde);
                return;
            case 'items': case 'additionalProperties': case 'not': case 'if': case 'then': case 'else':
                n[palavra] = this.no(valor, onde);
                return;
            default:
                if (ANOTACOES.includes(palavra) || palavra.startsWith('x-')) return;
                falhar(onde, `palavra-chave desconhecida "${palavra}"`);
        }
    }

    // Só $ref local ("#", "#/$defs/x" ou o $id da raiz seguido de "#..."), como o esquema do plano usa.
    resolver(ref, onde) {
        if (typeof ref !== 'string') falhar(onde, '$ref precisa ser texto');
        let fragmento = ref;
        if (this.base && ref.startsWith(`${this.base}#`)) fragmento = ref.slice(this.base.length);
        if (!fragmento.startsWith('#')) falhar(onde, `só $ref dentro do próprio esquema ("#/..."): ${ref}`);
        let ponteiro;
        try {
            ponteiro = decodeURIComponent(fragmento.slice(1));
        } catch {
            falhar(onde, `$ref malformado: ${ref}`);
        }
        if (ponteiro !== '' && !ponteiro.startsWith('/')) falhar(onde, `âncora não suportada: ${ref}`);
        let alvo = this.esquema;
        for (const trecho of ponteiro === '' ? [] : ponteiro.slice(1).split('/')) {
            const chave = trecho.replace(/~1/g, '/').replace(/~0/g, '~');
            const existe = Array.isArray(alvo)
                ? /^(?:0|[1-9]\d*)$/.test(chave) && Number(chave) < alvo.length
                : eObjeto(alvo) && Object.prototype.hasOwnProperty.call(alvo, chave);
            if (!existe) falhar(onde, `$ref aponta para um lugar que não existe: ${ref}`);
            alvo = alvo[chave];
        }
        return this.no(alvo, `#${ponteiro}`);
    }
}

// ----------------------------------------------------------------------------- validação
const NOME_TIPO = {
    null: 'nulo', boolean: 'verdadeiro ou falso', object: 'objeto', array: 'lista',
    number: 'número', string: 'texto', integer: 'número inteiro',
};
const NOME_VALOR = { ...NOME_TIPO, number: 'número com parte decimal', outro: 'um valor que o JSON não representa' };
// Infinity (1e400 ou inteiro de mais de 308 algarismos, que o JSON.parse arredonda) e NaN: são
// "number" (o float do Python também), mas não "número com parte decimal".
function nomeValor(v, tipo) {
    if (typeof v !== 'number' || Number.isFinite(v)) return NOME_VALOR[tipo];
    return Number.isNaN(v) ? 'NaN (não é número)' : 'número grande demais (passa de 308 algarismos)';
}

// Tipo JSON do valor, com "integer" para número sem parte decimal: 80.0 é inteiro no JSON Schema
// (o JSON.parse nem distingue). O 80.0 escrito no arquivo é a verificarInteiros que pega.
function tipoDe(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    switch (typeof v) {
        case 'boolean': return 'boolean';
        case 'string': return 'string';
        case 'number': return Number.isInteger(v) ? 'integer' : 'number';
        case 'object': return 'object';
        default: return 'outro';
    }
}

// Igualdade do JSON (a equal() do jsonschema): 1 e 1.0 são iguais, true e 1 não.
function iguais(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => iguais(x, b[i]));
    if (eObjeto(a) && eObjeto(b)) {
        const ka = chavesPresentes(a);
        return ka.length === chavesPresentes(b).length && ka.every((k) => temCampo(b, k) && iguais(a[k], b[k]));
    }
    return false;
}

// Tamanho em pontos de código, como o len() do Python e o draft 2020-12 (não unidades UTF-16).
function tamanho(s) {
    let n = 0;
    for (let i = 0; i < s.length; i += 1) {
        const c = s.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
            const d = s.charCodeAt(i + 1);
            if (d >= 0xdc00 && d <= 0xdfff) i += 1;
        }
        n += 1;
    }
    return n;
}

function mostrar(v) {
    if (typeof v === 'string') {
        const pontos = Array.from(v);
        return JSON.stringify(pontos.length > 60 ? `${pontos.slice(0, 60).join('')}…` : v);
    }
    if (Array.isArray(v)) return 'A lista';
    if (eObjeto(v)) return 'O objeto';
    return typeof v === 'number' || typeof v === 'boolean' || v === null ? String(v) : 'O valor';
}

function plural(n, um, varios) {
    return `${n} ${n === 1 ? um : varios}`;
}

function anotar(erros, caminho, palavra, mensagem) {
    erros.push({ caminho: caminho.slice(), palavra, mensagem });
}

function descer(n, valor, caminho, erros, trecho) {
    caminho.push(trecho);
    validarNo(n, valor, caminho, erros);
    caminho.pop();
}

function eValido(n, valor, caminho) {
    const erros = [];
    validarNo(n, valor, caminho, erros);
    return erros.length === 0;
}

function validarNo(n, valor, caminho, erros) {
    if (n.booleano !== undefined) {
        // Esquema false: o jsonschema dá o erro sem palavra-chave (validator None) e, no descend()
        // da 4.26, sem o último trecho do caminho; aqui o caminho é o do draft 2020-12. O esquema
        // do plano não desce em false (o additionalProperties false tem erro próprio).
        if (!n.booleano) anotar(erros, caminho, null, 'Nenhum valor é aceito aqui.');
        return;
    }
    if (n.ref) validarNo(n.ref, valor, caminho, erros);
    const tipo = tipoDe(valor);
    if (n.tipos && !n.tipos.some((t) => t === tipo || (t === 'number' && tipo === 'integer'))) {
        const esperado = n.tipos.map((t) => NOME_TIPO[t]).join(' ou ');
        anotar(erros, caminho, 'type', `Tipo errado: deveria ser ${esperado}, mas é ${nomeValor(valor, tipo)}.`);
    }
    if (n.enum && !n.enum.some((e) => iguais(e, valor))) {
        anotar(erros, caminho, 'enum', `${mostrar(valor)} não é um dos valores aceitos: ${n.enum.map(mostrar).join(', ')}.`);
    }
    if (n.temConst && !iguais(n.const, valor)) anotar(erros, caminho, 'const', `Deveria ser ${mostrar(n.const)}.`);
    if (tipo === 'string') validarTexto(n, valor, caminho, erros);
    else if (tipo === 'integer' || tipo === 'number') validarNumero(n, valor, caminho, erros);
    else if (tipo === 'object') validarObjeto(n, valor, caminho, erros);
    else if (tipo === 'array') validarLista(n, valor, caminho, erros);
    validarCombinacoes(n, valor, caminho, erros);
}

function validarTexto(n, s, caminho, erros) {
    if (n.minLength !== undefined || n.maxLength !== undefined) {
        const t = tamanho(s);
        if (n.minLength !== undefined && t < n.minLength) {
            anotar(erros, caminho, 'minLength', n.minLength === 1 ? 'Não pode ficar vazio.'
                : `Texto curto demais: precisa de pelo menos ${plural(n.minLength, 'caractere', 'caracteres')} (tem ${t}).`);
        }
        if (n.maxLength !== undefined && t > n.maxLength) {
            anotar(erros, caminho, 'maxLength', `Texto longo demais: aceita até ${plural(n.maxLength, 'caractere', 'caracteres')} (tem ${t}).`);
        }
    }
    if (n.pattern && !n.pattern.test(s)) {
        anotar(erros, caminho, 'pattern', `${mostrar(s)} não está no formato esperado (padrão ${n.padrao}).`);
    }
    if (n.formato && !n.formato.confere(s)) anotar(erros, caminho, 'format', `${mostrar(s)} não é ${n.formato.descricao}.`);
}

function validarNumero(n, v, caminho, erros) {
    if (n.minimum !== undefined && v < n.minimum) anotar(erros, caminho, 'minimum', `${v} é menor que o mínimo aceito (${n.minimum}).`);
    if (n.maximum !== undefined && v > n.maximum) anotar(erros, caminho, 'maximum', `${v} é maior que o máximo aceito (${n.maximum}).`);
    if (n.exclusiveMinimum !== undefined && v <= n.exclusiveMinimum) {
        anotar(erros, caminho, 'exclusiveMinimum', `${v} precisa ser maior que ${n.exclusiveMinimum}.`);
    }
    if (n.exclusiveMaximum !== undefined && v >= n.exclusiveMaximum) {
        anotar(erros, caminho, 'exclusiveMaximum', `${v} precisa ser menor que ${n.exclusiveMaximum}.`);
    }
}

function previsto(n, chave) {
    return (n.properties !== undefined && n.properties.has(chave))
        || (n.patternProperties !== undefined && n.patternProperties.some(([re]) => re.test(chave)));
}

function validarObjeto(n, obj, caminho, erros) {
    if (n.required) {
        for (const k of n.required) {
            if (!temCampo(obj, k)) anotar(erros, caminho, 'required', `Falta o campo obrigatório "${k}".`);
        }
    }
    if (n.dependentRequired) {
        for (const [k, deps] of n.dependentRequired) {
            if (!temCampo(obj, k)) continue;
            for (const d of deps) {
                if (!temCampo(obj, d)) anotar(erros, caminho, 'dependentRequired', `Com o campo "${k}", o campo "${d}" também é obrigatório.`);
            }
        }
    }
    if (n.properties) {
        for (const [k, sub] of n.properties) if (temCampo(obj, k)) descer(sub, obj[k], caminho, erros, k);
    }
    const chaves = chavesPresentes(obj);
    if (n.patternProperties) {
        for (const [re, sub] of n.patternProperties) {
            for (const k of chaves) if (re.test(k)) descer(sub, obj[k], caminho, erros, k);
        }
    }
    if (!n.additionalProperties) return;
    const extras = chaves.filter((k) => !previsto(n, k));
    if (n.additionalProperties === NUNCA) {
        // Um erro só no objeto, com todas as chaves sobrando, como o jsonschema.
        if (extras.length) {
            const nomes = extras.sort(compararTexto).map((k) => JSON.stringify(k)).join(', ');
            anotar(erros, caminho, 'additionalProperties', extras.length === 1
                ? `Campo não previsto no esquema: ${nomes}.` : `Campos não previstos no esquema: ${nomes}.`);
        }
        return;
    }
    for (const k of extras) descer(n.additionalProperties, obj[k], caminho, erros, k);
}

// Primeiro item igual a um anterior (iguais), ou -1. Texto, número, booleano e nulo vão num Set
// (=== do iguais); só listas e objetos são comparados um a um. NaN nunca é igual a nada.
function indiceRepetido(lista) {
    const simples = new Set();
    const compostos = [];
    for (let i = 0; i < lista.length; i += 1) {
        const x = lista[i];
        if (x !== null && typeof x === 'object') {
            if (compostos.some((y) => iguais(x, y))) return i;
            compostos.push(x);
        } else if (!Number.isNaN(x)) {
            if (simples.has(x)) return i;
            simples.add(x);
        }
    }
    return -1;
}

function validarLista(n, lista, caminho, erros) {
    if (n.minItems !== undefined && lista.length < n.minItems) {
        anotar(erros, caminho, 'minItems', n.minItems === 1 ? 'A lista não pode ficar vazia.'
            : `A lista precisa de pelo menos ${plural(n.minItems, 'item', 'itens')} (tem ${lista.length}).`);
    }
    if (n.maxItems !== undefined && lista.length > n.maxItems) {
        anotar(erros, caminho, 'maxItems', `A lista aceita até ${plural(n.maxItems, 'item', 'itens')} (tem ${lista.length}).`);
    }
    if (n.uniqueItems) {
        const i = indiceRepetido(lista);
        if (i >= 0) anotar(erros, caminho, 'uniqueItems', `A lista tem itens repetidos: ${mostrar(lista[i])}.`);
    }
    const prefixo = n.prefixItems ? n.prefixItems.length : 0;
    for (let i = 0; i < Math.min(prefixo, lista.length); i += 1) descer(n.prefixItems[i], lista[i], caminho, erros, i);
    if (!n.items || lista.length <= prefixo) return;
    if (n.items === NUNCA) {
        anotar(erros, caminho, 'items', `A lista aceita só ${plural(prefixo, 'item', 'itens')}; tem ${lista.length - prefixo} a mais.`);
        return;
    }
    for (let i = prefixo; i < lista.length; i += 1) descer(n.items, lista[i], caminho, erros, i);
}

function validarCombinacoes(n, valor, caminho, erros) {
    if (n.allOf) for (const sub of n.allOf) validarNo(sub, valor, caminho, erros);
    if (n.anyOf && !n.anyOf.some((sub) => eValido(sub, valor, caminho))) {
        anotar(erros, caminho, 'anyOf', `${mostrar(valor)} não se encaixa em nenhuma das formas aceitas.`);
    }
    if (n.oneOf) {
        const validos = n.oneOf.filter((sub) => eValido(sub, valor, caminho)).length;
        if (validos === 0) anotar(erros, caminho, 'oneOf', `${mostrar(valor)} não se encaixa em nenhuma das formas aceitas.`);
        else if (validos > 1) anotar(erros, caminho, 'oneOf', `${mostrar(valor)} se encaixa em mais de uma forma aceita (deveria ser só uma).`);
    }
    if (n.not && eValido(n.not, valor, caminho)) anotar(erros, caminho, 'not', `${mostrar(valor)} não é permitido aqui.`);
    if (n.if) {
        // "then" e "else" sem "if" não valem nada (draft 2020-12, como no jsonschema).
        if (eValido(n.if, valor, caminho)) {
            if (n.then) validarNo(n.then, valor, caminho, erros);
        } else if (n.else) {
            validarNo(n.else, valor, caminho, erros);
        }
    }
}

// ----------------------------------------------------------------------------- ordem
// Ordem por pontos de código, como o sort() do Python (o < do JS compara unidades UTF-16).
function compararTexto(a, b) {
    if (a === b) return 0;
    for (let i = 0; i < a.length && i < b.length;) {
        const x = a.codePointAt(i);
        const y = b.codePointAt(i);
        if (x !== y) return x < y ? -1 : 1;
        i += x > 0xffff ? 2 : 1;
    }
    return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

// Caminho a caminho; em cada posição, índice (número) antes de nome de campo (texto). É a ordem
// dos esperados (test/fixtures/plano-ensino/LEIAME.md).
function compararCaminhos(a, b) {
    for (let i = 0; i < a.length && i < b.length; i += 1) {
        const x = a[i];
        const y = b[i];
        const xn = typeof x === 'number';
        if (xn !== (typeof y === 'number')) return xn ? -1 : 1;
        const c = xn ? x - y : compararTexto(x, y);
        if (c) return c < 0 ? -1 : 1;
    }
    return a.length - b.length;
}

function compararErros(a, b) {
    return compararCaminhos(a.caminho, b.caminho)
        || compararTexto(a.palavra ?? '', b.palavra ?? '')
        || compararTexto(a.mensagem, b.mensagem);
}

/**
 * Confere `dado` (como o JSON.parse devolve) no esquema. Devolve { valido, erros }, cada erro
 * { caminho: ['sas', 0, 'id'], palavra: 'pattern', mensagem }, ordenados por caminho (índice antes
 * de campo), palavra e mensagem. Erros de dentro de oneOf/anyOf/not não aparecem: o erro é do
 * próprio oneOf, como no jsonschema. Chave com valor undefined conta como ausente.
 */
export function validarEsquema(dado, esquema = esquemaPlano) {
    const raiz = prepararEsquema(esquema);
    if (profundidade(dado) > LIMITE_PROFUNDIDADE) {
        return { valido: false, erros: [{ caminho: [], palavra: 'profundidade', mensagem: mensagemProfundidade() }] };
    }
    const erros = [];
    validarNo(raiz, dado, [], erros);
    erros.sort(compararErros);
    return { valido: erros.length === 0, erros };
}

// ----------------------------------------------------------------------------- inteiros
// Varre o texto JSON (já conferido pelo JSON.parse) e devolve os números escritos com ponto ou
// expoente, com o caminho de cada um. Chave repetida: vale a última, como no JSON.parse.
function numerosComPonto(texto) {
    const achados = [];
    const pilha = [];
    for (let i = 0; i < texto.length;) {
        const c = texto[i];
        const topo = pilha[pilha.length - 1];
        if (c === '{') {
            pilha.push({ objeto: true, esperaChave: true, chave: null, marca: null, marcas: new Map() });
            i += 1;
        } else if (c === '[') {
            pilha.push({ objeto: false, indice: 0 });
            i += 1;
        } else if (c === '}' || c === ']') {
            pilha.pop();
            i += 1;
        } else if (c === ',') {
            if (topo.objeto) topo.esperaChave = true;
            else topo.indice += 1;
            i += 1;
        } else if (c === '"') {
            let fim = i + 1;
            while (texto[fim] !== '"') fim += texto[fim] === '\\' ? 2 : 1;
            fim += 1;
            if (topo && topo.objeto && topo.esperaChave) {
                const chave = JSON.parse(texto.slice(i, fim));
                const anterior = topo.marcas.get(chave);
                if (anterior) anterior.viva = false;
                topo.marca = { viva: true };
                topo.marcas.set(chave, topo.marca);
                topo.chave = chave;
                topo.esperaChave = false;
            }
            i = fim;
        } else if (c === '-' || (c >= '0' && c <= '9')) {
            let fim = i + 1;
            while (fim < texto.length && '0123456789.eE+-'.includes(texto[fim])) fim += 1;
            if (/[.eE]/.test(texto.slice(i, fim))) {
                achados.push({
                    caminho: pilha.map((q) => (q.objeto ? q.chave : q.indice)),
                    marcas: pilha.filter((q) => q.objeto).map((q) => q.marca),
                });
            }
            i = fim;
        } else {
            i += 1; // espaço, ":" e as letras de true, false e null
        }
    }
    return achados.filter((a) => a.marcas.every((m) => m.viva)).map((a) => a.caminho);
}

// Nós que podem valer num lugar: o próprio, o $ref e os ramos de allOf, anyOf, oneOf, then e else.
function expandir(nos) {
    const vistos = new Set();
    const fila = [...nos];
    while (fila.length) {
        const n = fila.pop();
        if (vistos.has(n) || n.booleano !== undefined) continue;
        vistos.add(n);
        if (n.ref) fila.push(n.ref);
        for (const ramos of [n.allOf, n.anyOf, n.oneOf]) if (ramos) fila.push(...ramos);
        if (n.then) fila.push(n.then);
        if (n.else) fila.push(n.else);
    }
    return [...vistos];
}

// O esquema declara "integer" neste caminho (em algum ramo, como o num_alunos do oneOf)?
function declaraInteiro(raiz, caminho) {
    let atuais = expandir([raiz]);
    for (const trecho of caminho) {
        const proximos = [];
        for (const n of atuais) {
            if (typeof trecho === 'number') {
                if (n.prefixItems && trecho < n.prefixItems.length) proximos.push(n.prefixItems[trecho]);
                else if (n.items) proximos.push(n.items);
                continue;
            }
            if (n.properties && n.properties.has(trecho)) proximos.push(n.properties.get(trecho));
            if (n.patternProperties) for (const [re, sub] of n.patternProperties) if (re.test(trecho)) proximos.push(sub);
            if (n.additionalProperties && !previsto(n, trecho)) proximos.push(n.additionalProperties);
        }
        atuais = expandir(proximos);
        if (!atuais.length) return false;
    }
    return atuais.some((n) => n.tipos && n.tipos.includes('integer'));
}

/**
 * Segunda metade da V16 (seção 5.0, tipo "inteiro"): o JSON Schema aceita 80.0 como inteiro e o
 * JSON.parse nem vê o ".0", mas o gerador escreve "80.0 horas" ou dá erro. Só o texto do arquivo
 * mostra. Devolve os caminhos dos números escritos com ponto ou expoente (80.0, 8e1) em campos que
 * o esquema declara "integer", na ordem dos erros. Ignora um BOM no início; texto que não é JSON
 * lança o SyntaxError do JSON.parse.
 */
export function verificarInteiros(textoJson, esquema = esquemaPlano) {
    if (typeof textoJson !== 'string') throw new TypeError('verificarInteiros recebe o texto do arquivo JSON.');
    const texto = textoJson.charCodeAt(0) === 0xfeff ? textoJson.slice(1) : textoJson;
    JSON.parse(texto);
    const raiz = prepararEsquema(esquema);
    return numerosComPonto(texto).filter((caminho) => declaraInteiro(raiz, caminho)).sort(compararCaminhos);
}
