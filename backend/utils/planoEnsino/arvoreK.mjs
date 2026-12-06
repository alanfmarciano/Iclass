// Motor do Plano de Ensino: árvore de conhecimentos (ArvoreK, l.212-327 do gerador),
// portada para JS com a mesma ordem de saída, mais a numeração pela posição (espec 5.3).
// Funções puras; rodam no servidor e na tela.
//
// Nome no gerador -> nome aqui
//   ArvoreK(raizes) (l.213)       -> new ArvoreK(raizes) ou criarArvoreK(raizes)
//   self.nos, self.ordem          -> nos (Map: id -> nó), ordem (lista de ids, com repetidos)
//   k in arv.nos (l.445, l.517)   -> tem(k);  arv.nos[k] -> no(k)
//   [k for k in ordem if nivel==1] (l.483, l.1276) -> raizes()
//   folhas (l.229)                -> folhas()
//   ancestrais (l.232)            -> ancestrais(k)
//   descendentes (l.240)          -> descendentes(k)
//   rotulo (l.247)                -> rotulo(k)
//   folhas_de (l.253)             -> folhasDe(k) (Set)
//   _cobertos (l.263)             -> cobertos(ids) (Set)
//   _nos_compactos (l.269)        -> nosCompactos(sel, k)
//   compactar (l.281)             -> compactar(ids, sep = '; ')
//   resumo_por_raiz (l.304)       -> resumoPorRaiz(ids)
//
// Ids repetidos seguem o gerador: o id aparece duas vezes em ordem, e nos fica com o último
// nó. Ids que não são texto (número, null) funcionam onde funcionam no Python e lançam
// TypeError onde o Python lança (join de compactar). A árvore não muda depois de montada:
// folhasDe guarda o resultado.

import {
    chavePython, erroPython, falsoPython, igualPython, iteravelPython, juntarPython,
    reprPython, strPython, tipoPython,
} from './texto.mjs';

function exigirDict(no) {
    const tipo = tipoPython(no);
    if (tipo !== 'dict') throw erroPython('AttributeError', `'${tipo}' object has no attribute 'get'`);
    return no;
}

// no.get(chave, padrao): chave ausente (ou undefined, que o JSON não grava) dá o padrão.
function lerCampo(no, chave, padrao) {
    return no[chave] === undefined ? padrao : no[chave];
}

function intersecta(a, b) {
    for (const x of a) if (b.has(x)) return true;
    return false;
}

function contido(a, b) {
    for (const x of a) if (!b.has(x)) return false;
    return true;
}

// lista.index(x) do Python: igualdade do Python; ausente lança ValueError.
function indice(lista, x) {
    const i = lista.findIndex(y => igualPython(y, x));
    if (i < 0) throw erroPython('ValueError', `${reprPython(x)} is not in list`);
    return i;
}

export class ArvoreK {
    // l.213: percorre as raízes em profundidade; cada nó guarda texto, pai, ids dos filhos,
    // nível (raiz = 1) e caminho (textos da raiz até ele). Texto ausente vira "".
    constructor(raizes) {
        this.nos = new Map();
        this.ordem = [];
        this._folhas = new Map();
        for (const r of falsoPython(raizes) ? [] : iteravelPython(raizes)) this._add(r, null, 1, []);
    }

    // l.219
    _add(no, pai, nivel, caminho) {
        exigirDict(no);
        const kid = lerCampo(no, 'id', null);
        const texto = lerCampo(no, 'texto', '');
        const cam = [...caminho, texto];
        const filhos = falsoPython(no.filhos) ? [] : iteravelPython(no.filhos);
        const idsFilhos = filhos.map(f => lerCampo(exigirDict(f), 'id', null));
        this.nos.set(chavePython(kid), { id: kid, texto, pai, filhos: idsFilhos, nivel, caminho: cam });
        this.ordem.push(kid);
        for (const f of filhos) this._add(f, kid, nivel + 1, cam);
    }

    // k in arv.nos (l.445, l.517 do validar).
    tem(k) {
        return this.nos.has(chavePython(k));
    }

    // arv.nos.get(k): o nó ({id, texto, pai, filhos, nivel, caminho}) ou undefined.
    no(k) {
        return this.nos.get(chavePython(k));
    }

    // Conhecimentos de nível 1 na ordem da árvore (l.483 e l.1276; repetem o id repetido).
    raizes() {
        return this.ordem.filter(k => this.no(k).nivel === 1);
    }

    // l.229: itens-folha (sem filhos) na ordem da árvore: a regra de cobertura (V04) usa estes.
    folhas() {
        return this.ordem.filter(k => this.no(k).filhos.length === 0);
    }

    // l.232: pai, avô... até a raiz. Para em pai "falso" (null, "", 0), como o "while p".
    // Com id repetido os pais podem formar um ciclo (o gerador não termina): aqui lança.
    ancestrais(k) {
        const out = [];
        let p = this.no(k)?.pai ?? null;
        while (!falsoPython(p)) {
            out.push(p);
            if (out.length > this.nos.size) throw erroPython('RecursionError', 'ciclo de itens-pai na árvore (id repetido)');
            const n = this.no(p);
            if (!n) throw erroPython('KeyError', reprPython(p));
            p = n.pai;
        }
        return out;
    }

    // l.240: todos os itens abaixo de k, em profundidade (filho, netos, próximo filho).
    descendentes(k) {
        const out = [];
        for (const f of this.no(k)?.filhos ?? []) {
            out.push(f);
            out.push(...this.descendentes(f));
        }
        return out;
    }

    // l.247: "Raiz / Item / Subitem" (matriz de conhecimentos); id desconhecido volta igual.
    rotulo(k) {
        const n = this.no(k);
        if (!n) return k;
        return juntarPython(' / ', n.caminho);
    }

    // l.253: conjunto das folhas sob k (o próprio k se for folha; vazio se não existir). Como no
    // gerador, cada folha sai como foi citada (o k pedido, ou o id em filhos: True, 2.0), e não
    // pela chave normalizada (1, 2) que as contas de dentro usam (_folhasDe).
    folhasDe(k) {
        const n = this.no(k);
        if (!n) return new Set();
        if (!n.filhos.length) return new Set([k]);
        const folhas = new Map();
        const juntar = (no) => {
            for (const f of no.filhos) {
                const m = this.no(f);
                if (m && m.filhos.length) juntar(m);
                else if (m && !folhas.has(chavePython(f))) folhas.set(chavePython(f), f);
            }
        };
        juntar(n);
        return new Set(folhas.values());
    }

    _folhasDe(k) {
        const c = chavePython(k);
        let r = this._folhas.get(c);
        if (r) return r;
        const n = this.nos.get(c);
        r = new Set();
        if (n && !n.filhos.length) r.add(c);
        else if (n) for (const f of n.filhos) for (const x of this._folhasDe(f)) r.add(x);
        this._folhas.set(c, r);
        return r;
    }

    // l.263: folhas cobertas pelos ids citados (item-pai cobre todas as folhas dele).
    cobertos(ids) {
        const sel = new Set();
        for (const k of falsoPython(ids) ? [] : iteravelPython(ids)) for (const x of this._folhasDe(k)) sel.add(x);
        return sel;
    }

    // l.269: menores nós que cobrem as folhas selecionadas sob k (o pai substitui os
    // filhos quando todos estão presentes).
    nosCompactos(sel, k) {
        const fol = this._folhasDe(k);
        if (!intersecta(fol, sel)) return [];
        if (contido(fol, sel)) return [k];
        const out = [];
        for (const f of this.no(k).filhos) out.push(...this.nosCompactos(sel, f));
        return out;
    }

    // l.281: lista curta para exibição: o pai no lugar dos filhos completos e 3 ou mais
    // irmãos seguidos como faixa "K6.1–K6.4". Sem nada, "-". Separador "; " na
    // consolidação e ", " na arquitetura e na ficha da SA.
    compactar(ids, sep = '; ') {
        const sel = this.cobertos(ids);
        const nos = [];
        for (const r of this.raizes()) nos.push(...this.nosCompactos(sel, r));
        const out = [];
        let i = 0;
        while (i < nos.length) {
            let j = i;
            const pai = this.no(nos[i]).pai;
            const irmaos = falsoPython(pai) ? this.raizes() : this.no(pai).filhos;
            while (j + 1 < nos.length && igualPython(this.no(nos[j + 1]).pai, pai)
                && irmaos.some(x => igualPython(x, nos[j + 1]))
                && indice(irmaos, nos[j + 1]) === indice(irmaos, nos[j]) + 1) {
                j += 1;
            }
            if (j - i >= 2) out.push(`${strPython(nos[i])}–${strPython(nos[j])}`);
            else out.push(...nos.slice(i, j + 1));
            i = j + 1;
        }
        return out.length ? juntarPython(sep, out) : '-';
    }

    // l.304: uma linha por conhecimento de nível 1 com o texto oficial dos itens citados
    // ("K1 - Algoritmos (todos os itens)" ou "K1 - Algoritmos: K1.3 Representação (K1.3.3 ...)").
    resumoPorRaiz(ids) {
        const sel = this.cobertos(ids);
        const linhas = [];
        const rotuloCurto = x => `${strPython(x)} ${strPython(this.no(x).texto)}`;
        for (const r of this.raizes()) {
            const fol = this._folhasDe(r);
            if (!intersecta(fol, sel)) continue;
            const cabeca = `${strPython(r)} - ${strPython(this.no(r).texto)}`;
            if (contido(fol, sel)) {
                linhas.push(`${cabeca} (todos os itens)`);
                continue;
            }
            const partes = [];
            for (const f of this.no(r).filhos) {
                const ff = this._folhasDe(f);
                if (!intersecta(ff, sel)) continue;
                if (contido(ff, sel)) partes.push(rotuloCurto(f));
                else partes.push(`${rotuloCurto(f)} (${this.nosCompactos(sel, f).map(rotuloCurto).join(', ')})`);
            }
            linhas.push(`${cabeca}: ${partes.join('; ')}`);
        }
        return linhas;
    }
}

export function criarArvoreK(raizes) {
    return new ArvoreK(raizes);
}

// Espec 5.3 (l.216): IDs pela posição: K1, K1.1, K1.1.1... Devolve uma cópia da árvore
// renumerada (as outras chaves de cada nó ficam; filhos sempre presente, [] na folha) e
// trocas, Map do id antigo para o novo (o primeiro, se o antigo se repetia), para quem
// precisa corrigir as referências nas SAs e nos encontros (espec 5.14).
export function numerarConhecimentos(raizes, prefixo = 'K') {
    const trocas = new Map();
    const numerar = (nos, base) => (Array.isArray(nos) ? nos : []).map((no, i) => {
        const id = base ? `${base}.${i + 1}` : `${prefixo}${i + 1}`;
        const antigo = no?.id;
        if (antigo !== undefined && antigo !== null && !trocas.has(antigo)) trocas.set(antigo, id);
        return { ...no, id, filhos: numerar(no?.filhos, id) };
    });
    return { conhecimentos: numerar(raizes, ''), trocas };
}
