// Helper único do axe nos testes e2e (fase 4, AG23a; contrato K2 do G5).
//
// Todo spec que audita acessibilidade usa auditarTela (ou auditarTemas) daqui, e nenhum
// copia um helper próprio. O que ele faz, nesta ordem:
//   1. espera a rede parar, a identidade visual terminar de carregar e as fontes;
//   2. aplica o tema pedido ('claro' ou 'escuro') pela preferência do sistema, que é o que
//      a identidade visual segue no modo "auto"; se a escola fixou um tema, força o
//      data-theme do <html> e avisa em temaForcado;
//   3. aumenta a altura da janela até caber o conteúdo que rola (o <main> do painel e do
//      aluno rola por dentro): abaixo da dobra o axe dá o contraste como "parcialmente
//      encoberto" (elmPartiallyObscured) e não mede; a largura não muda;
//   4. "neutraliza" o fundo e a animação (padrão): zera background-image, backdrop-filter,
//      animation, transition e transform e esconde o conteúdo de ::before/::after. Sem isso
//      o axe não consegue medir o contraste deste visual (vidro, gradientes do body e do
//      .app-canvas, grade do ::before e a animação .app-enter) e deixa quase tudo como
//      "incompleto": o teste fica verde sem ter medido nada (falso verde, ACS-20);
//   5. roda o axe (regras WCAG 2.0, 2.1 e 2.2 nível A e AA) pelo evaluate do Playwright, e
//      não por <script> inline: a CSP do IClass (script-src 'self') recusa script inline e a
//      auditoria precisa rodar com a CSP de verdade ligada;
//   6. rola por partes as regiões com rolagem lateral (tabelas largas no celular) e mede de
//      novo o contraste do que estava fora da parte visível (a largura da janela não muda);
//   7. tira a neutralização e volta a altura da janela, para o spec continuar a usar a tela
//      como estava.
//
// O resultado vem por regra (porRegra) e traz o contraste separado (aprovados, violações,
// incompletos e a fração incompleta). esperarSemViolacoes reprova violação fora das
// regras ignoradas e o falso verde de contraste (incompleto acima de 25% dos nós que o axe
// examinou na tela).
//
// Uso:
//   const { auditarTela, auditarTemas, esperarSemViolacoes } = require('./support/acessibilidade');
//   const resultado = await auditarTela(page, 'Login', { tema: 'claro' });
//   esperarSemViolacoes(resultado);
//   for (const r of await auditarTemas(page, 'Login')) esperarSemViolacoes(r);

const { expect } = require('@playwright/test');
const axeSource = require('axe-core').source;

// Mesmas regras que os specs antigos já usavam (student-login, help, messages-flow etc.).
const TAGS_WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Falso verde: acima desta fração de nós "incompletos" na regra color-contrast, a tela não
// teve o contraste medido de verdade (contrato do G5, decisão D7).
const LIMITE_INCOMPLETO_CONTRASTE = 0.25;

// Nome do tema no teste -> valor de data-theme e de prefers-color-scheme.
const TEMAS = Object.freeze({ claro: 'light', escuro: 'dark' });

// O que cada linha resolve (o spec do helper tem um caso para cada uma):
//   background-image e content de ::before/::after: gradiente e grade por cima ou por baixo do
//     texto deixam o contraste "incompleto" (bgGradient, bgImage, elmPartiallyObscured);
//   animation e transition: no meio da animação de entrada (opacidade) ou da troca de tema o
//     axe lê uma cor que não é a final e acusa contraste que não existe;
//   transform: texto deslocado (translate da entrada) sai do cartão e o axe compara com o
//     fundo errado;
//   backdrop-filter: o axe 4.12 não o lê (calcula só com background-color), então não muda a
//     medida; sai para a tela durante a auditoria (e a captura de uma falha) ser a mesma que o
//     axe calculou, sem o desfoque do vidro.
const CSS_NEUTRALIZAR = `
*, *::before, *::after {
  background-image: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  animation: none !important;
  transition: none !important;
  transform: none !important;
}
*::before, *::after { content: none !important; }
`;

const SELETOR_CARREGANDO_IDENTIDADE = '[aria-label="Carregando identidade visual"]';

function nomeDoTema(valor) {
  return Object.keys(TEMAS).find(nome => TEMAS[nome] === valor) || null;
}

async function esperarTelaPronta(page, contexto) {
  await page.waitForLoadState('networkidle');
  try {
    await page.waitForFunction(
      seletor => !document.querySelector(seletor),
      SELETOR_CARREGANDO_IDENTIDADE,
      { timeout: 15000 },
    );
  } catch (erro) {
    throw new Error(`${contexto}: a identidade visual não terminou de carregar; a auditoria mediria só a tela de espera.`);
  }
  await page.evaluate(() => (document.fonts ? document.fonts.ready.then(() => true) : true));
}

// Espera o data-theme do <html> chegar ao valor; se não chegar no prazo, força o atributo.
async function levarDataThemeA(page, valor, espera) {
  try {
    await page.waitForFunction(
      v => document.documentElement.getAttribute('data-theme') === v,
      valor,
      { timeout: espera },
    );
    return { forcado: false };
  } catch (erro) {
    await page.evaluate(v => document.documentElement.setAttribute('data-theme', v), valor);
    return { forcado: true };
  }
}

// Aplica o tema pela preferência do sistema (o modo "auto" da identidade visual segue).
// Se a escola fixou o tema, o data-theme não muda sozinho: força o atributo no <html>.
async function aplicarTema(page, tema, { espera = 3000 } = {}) {
  const valor = TEMAS[tema];
  if (!valor) throw new Error(`Tema desconhecido: "${tema}". Use ${Object.keys(TEMAS).map(t => `"${t}"`).join(' ou ')}.`);
  await page.emulateMedia({ colorScheme: valor });
  return levarDataThemeA(page, valor, espera);
}

// Dois quadros para o navegador recalcular os estilos antes do axe ler as cores.
async function esperarQuadros(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
}

// As telas do painel e do aluno rolam dentro de um <main> com overflow: o que fica abaixo
// da dobra é "parcialmente encoberto" para o axe (elmPartiallyObscured) e o contraste
// desses nós não é medido. Durante a auditoria a janela cresce na altura até caber o
// conteúdo das regiões que rolam a página inteira (as que ocupam pelo menos metade da
// altura da janela; listas com altura fixa ficam como estão) e volta ao tamanho de antes
// no fim. A largura não muda, então o layout responsivo (375 px, 1280 px) é o mesmo.
const ALTURA_MAXIMA_AUDITORIA = 12000;

async function sobraDeRolagem(page) {
  return page.evaluate(() => {
    const alturaJanela = window.innerHeight;
    let sobra = Math.max(0, document.documentElement.scrollHeight - alturaJanela);
    for (const elemento of document.body ? document.body.querySelectorAll('*') : []) {
      if (elemento.clientHeight < alturaJanela / 2) continue;
      if (!/(auto|scroll)/.test(getComputedStyle(elemento).overflowY)) continue;
      sobra = Math.max(sobra, elemento.scrollHeight - elemento.clientHeight);
    }
    return sobra;
  });
}

async function expandirAltura(page, original) {
  let altura = original.height;
  // Até três voltas: ao crescer, a região que rola pode mudar de tamanho (conteúdo com vh).
  for (let volta = 0; volta < 3; volta += 1) {
    const sobra = await sobraDeRolagem(page);
    if (sobra <= 1 || altura >= ALTURA_MAXIMA_AUDITORIA) break;
    // Guarda onde cada região estava rolada: ao crescer, ela deixa de rolar e volta ao topo.
    if (volta === 0) {
      await page.evaluate(() => {
        const posicoes = [[document.scrollingElement || document.documentElement, window.scrollY]];
        for (const elemento of document.body ? document.body.querySelectorAll('*') : []) {
          if (elemento.scrollTop > 0) posicoes.push([elemento, elemento.scrollTop]);
        }
        window.__iclassA11yRolagem = posicoes;
      });
    }
    altura = Math.min(ALTURA_MAXIMA_AUDITORIA, altura + Math.ceil(sobra));
    await page.setViewportSize({ width: original.width, height: altura });
    await esperarQuadros(page);
  }
}

async function voltarAltura(page, tamanho) {
  await page.setViewportSize(tamanho);
  await page.evaluate(() => {
    for (const [elemento, topo] of window.__iclassA11yRolagem || []) {
      if (elemento.isConnected) elemento.scrollTop = topo;
    }
    delete window.__iclassA11yRolagem;
  });
  await esperarQuadros(page);
}

async function ligarNeutralizacao(page) {
  await page.evaluate(css => {
    // Folha construída (CSSOM) não depende de style-src 'unsafe-inline' na CSP; o <style>
    // fica só para navegador sem adoptedStyleSheets.
    if ('adoptedStyleSheets' in document && typeof CSSStyleSheet === 'function') {
      const folha = new CSSStyleSheet();
      folha.replaceSync(css);
      window.__iclassA11yFolha = folha;
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, folha];
    } else {
      const estilo = document.createElement('style');
      estilo.id = 'iclass-a11y-neutralizar';
      estilo.textContent = css;
      document.head.appendChild(estilo);
    }
    // Animações da Web Animations API (e transições que já tinham começado) não obedecem ao
    // "animation: none" do CSS: vão direto para o estado final.
    for (const animacao of document.getAnimations ? document.getAnimations() : []) {
      try { animacao.finish(); } catch (erro) { animacao.cancel(); }
    }
  }, CSS_NEUTRALIZAR);
  await esperarQuadros(page);
}

async function desligarNeutralizacao(page) {
  await page.evaluate(() => {
    const folha = window.__iclassA11yFolha;
    if (folha) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== folha);
      delete window.__iclassA11yFolha;
    }
    document.getElementById('iclass-a11y-neutralizar')?.remove();
  }).catch(() => {});
}

// Tabelas largas no celular rolam de lado dentro de uma região com overflow-x (a tabela de
// Alunos, o Monitor, Resultados). O que está fora da parte visível dessa região também é
// "parcialmente encoberto" para o axe (elmPartiallyObscured), e a 375 px isso passa de 25%
// dos nós de contraste da tela. A janela não pode crescer na largura (mudaria o layout
// responsivo), então a região é rolada por partes: em cada posição o axe mede de novo, só a
// regra color-contrast e só nos nós incompletos de dentro da região (cada nó vale pela
// primeira posição em que o axe consegue medi-lo; o que continua sem medida fica com o
// motivo que o axe deu já visível), e o resultado se junta ao da tela inteira. O
// passo é meia largura visível da região, então todo texto com até meia largura cabe
// inteiro em alguma posição; texto mais largo que isso e região com rolagem lateral dentro
// de outra continuam como incompletos (e contam para o limite de 25%). No fim a rolagem
// lateral volta ao ponto em que estava.
const MAXIMO_POSICOES_ROLAGEM_LATERAL = 40;

async function rodarAxe(page, { tags, excluir, incluir, regras, rolarLateral }) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async ({
    tags: tagsAxe,
    excluir: seletoresFora,
    incluir: seletoresDentro,
    regras: regrasAxe,
    rolarLateral: medirRolagemLateral,
    maximoPosicoes,
  }) => {
    const contextoAxe = (seletoresFora.length || seletoresDentro.length)
      ? {
        ...(seletoresDentro.length ? { include: seletoresDentro.map(s => [s]) } : {}),
        exclude: seletoresFora.map(s => [s]),
      }
      : document;
    const resultados = await window.axe.run(contextoAxe, {
      runOnly: { type: 'tag', values: tagsAxe },
      ...(regrasAxe ? { rules: regrasAxe } : {}),
      // elementRef: o nó traz o elemento, para juntar as medições por rolagem lateral.
      elementRef: true,
      // Sem resultTypes: com ele o axe corta os aprovados a um nó por regra, e a fração
      // de contraste incompleto precisa da contagem exata dos aprovados.
    });
    const resumir = item => ({
      id: item.id,
      impacto: item.impact || null,
      ajuda: item.help,
      nos: item.nodes.length,
      alvos: item.nodes.map(no => no.target.join(' ')),
    });
    const motivoDe = no => {
      const chaves = [...(no.any || []), ...(no.all || []), ...(no.none || [])]
        .map(verificacao => verificacao.data && verificacao.data.messageKey)
        .filter(Boolean);
      return chaves[0] || 'semMotivo';
    };
    const regraContraste = lista => lista.find(item => item.id === 'color-contrast');

    // Nós de contraste incompletos dentro de uma região que rola de lado, agrupados pela
    // região mais próxima.
    const rolagemLateral = { regioes: 0, posicoes: 0, aprovados: 0, violacoes: 0 };
    const incompletoInicial = regraContraste(resultados.incomplete);
    const regioes = new Map();
    if (medirRolagemLateral && incompletoInicial) {
      for (const no of incompletoInicial.nodes) {
        // Todo nó incompleto dentro da região entra: fora da parte visível o axe às vezes
        // dá outro motivo (shortTextContent) em vez de elmPartiallyObscured.
        if (!no.element) continue;
        for (let pai = no.element.parentElement; pai && pai !== document.body && pai !== document.documentElement; pai = pai.parentElement) {
          if (!/(auto|scroll)/.test(getComputedStyle(pai).overflowX) || pai.scrollWidth <= pai.clientWidth + 1) continue;
          if (!regioes.has(pai)) regioes.set(pai, []);
          regioes.get(pai).push(no.element);
          break;
        }
      }
    }
    const quadros = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const desfecho = new Map(); // elemento -> { violacao, nó do axe, regra }
    const outroMotivo = new Map(); // elemento -> nó do axe incompleto por outro motivo
    for (const [regiao, elementos] of regioes) {
      const inicio = regiao.scrollLeft;
      const fim = regiao.scrollWidth - regiao.clientWidth;
      const passo = Math.max(1, Math.floor(regiao.clientWidth / 2));
      const posicoes = [];
      for (let posicao = 0; posicao < fim && posicoes.length < maximoPosicoes - 1; posicao += passo) posicoes.push(posicao);
      posicoes.push(fim);
      rolagemLateral.regioes += 1;
      try {
        for (const posicao of posicoes) {
          const pendentes = elementos.filter(elemento => !desfecho.has(elemento));
          if (!pendentes.length) break;
          regiao.scrollTo({ left: posicao, behavior: 'instant' });
          await quadros();
          rolagemLateral.posicoes += 1;
          const parcial = await window.axe.run({ include: pendentes }, {
            runOnly: { type: 'rule', values: ['color-contrast'] },
            elementRef: true,
          });
          for (const [lista, violacao] of [[parcial.violations, true], [parcial.passes, false]]) {
            const item = regraContraste(lista);
            for (const no of item ? item.nodes : []) {
              if (pendentes.includes(no.element)) desfecho.set(no.element, { violacao, no, item });
            }
          }
          // Visível, mas ainda sem medida por outro motivo (texto curto demais, por exemplo):
          // continua incompleto, agora com o motivo de verdade.
          const aindaIncompleto = regraContraste(parcial.incomplete);
          for (const no of aindaIncompleto ? aindaIncompleto.nodes : []) {
            if (pendentes.includes(no.element) && (motivoDe(no) !== 'elmPartiallyObscured' || !outroMotivo.has(no.element))) outroMotivo.set(no.element, no);
          }
        }
      } finally {
        regiao.scrollTo({ left: inicio, behavior: 'instant' });
      }
    }
    if (incompletoInicial && outroMotivo.size) {
      incompletoInicial.nodes = incompletoInicial.nodes.map(no => (
        !desfecho.has(no.element) && outroMotivo.has(no.element)
          ? { ...no, any: outroMotivo.get(no.element).any, all: outroMotivo.get(no.element).all, none: outroMotivo.get(no.element).none }
          : no
      ));
    }
    if (regioes.size) await quadros();
    if (desfecho.size) {
      // Tira os nós resolvidos do "incompleto" e põe cada um no aprovado ou na violação.
      incompletoInicial.nodes = incompletoInicial.nodes.filter(no => !desfecho.has(no.element));
      if (!incompletoInicial.nodes.length) resultados.incomplete.splice(resultados.incomplete.indexOf(incompletoInicial), 1);
      for (const [elemento, { violacao, no, item }] of desfecho) {
        const lista = violacao ? resultados.violations : resultados.passes;
        let destino = regraContraste(lista);
        if (!destino) {
          destino = { ...item, nodes: [] };
          lista.push(destino);
        }
        destino.nodes.push({ ...no, element: elemento });
        if (violacao) rolagemLateral.violacoes += 1;
        else rolagemLateral.aprovados += 1;
      }
    }

    const contrasteAprovado = regraContraste(resultados.passes);
    const contrasteViolado = regraContraste(resultados.violations);
    const contrasteIncompleto = regraContraste(resultados.incomplete);
    const motivosIncompletos = {};
    for (const no of contrasteIncompleto ? contrasteIncompleto.nodes : []) {
      const motivo = motivoDe(no);
      motivosIncompletos[motivo] = (motivosIncompletos[motivo] || 0) + 1;
    }
    return {
      violacoes: resultados.violations.map(resumir),
      incompletos: resultados.incomplete.map(resumir),
      contraste: {
        aprovados: contrasteAprovado ? contrasteAprovado.nodes.length : 0,
        violacoes: contrasteViolado ? contrasteViolado.nodes.length : 0,
        incompletos: contrasteIncompleto ? contrasteIncompleto.nodes.length : 0,
        motivosIncompletos,
        rolagemLateral,
      },
      versaoAxe: window.axe.version,
    };
  }, { tags, excluir, incluir, regras, rolarLateral, maximoPosicoes: MAXIMO_POSICOES_ROLAGEM_LATERAL });
}

/**
 * Audita a tela atual com o axe.
 * @param {import('@playwright/test').Page} page
 * @param {string} contexto nome da tela nas mensagens de erro (ex.: 'Login', 'Monitor a 375 px')
 * @param {object} [opcoes]
 * @param {boolean} [opcoes.neutralizar=true] zera fundo e animação durante a auditoria
 * @param {boolean} [opcoes.expandir=true] aumenta a altura da janela durante a auditoria até
 *   caber o conteúdo que rola, para o axe medir o contraste abaixo da dobra
 * @param {boolean} [opcoes.rolarLateral=true] rola por partes as regiões com rolagem lateral
 *   (tabelas largas no celular) para o axe medir o contraste do que fica fora da parte visível
 * @param {'claro'|'escuro'} [opcoes.tema] tema a aplicar antes de auditar (fica aplicado depois;
 *   auditarTemas volta ao tema do começo); sem ele, audita no tema em que a tela está
 * @param {string[]} [opcoes.excluir] seletores CSS fora da auditoria
 * @param {string[]} [opcoes.incluir] seletores CSS que limitam a auditoria a essas regiões
 * @param {string[]} [opcoes.tags] etiquetas do axe (padrão: WCAG 2.0/2.1/2.2 A e AA)
 * @param {object} [opcoes.regras] opção rules do axe (ex.: { region: { enabled: false } })
 * @returns {Promise<object>} { contexto, url, tema, temaForcado, largura, alturaAuditada,
 *   neutralizado, violacoes, porRegra, incompletos, contraste, versaoAxe }
 */
async function auditarTela(page, contexto, opcoes = {}) {
  const {
    neutralizar = true,
    expandir = true,
    rolarLateral = true,
    tema,
    excluir = [],
    incluir = [],
    tags = TAGS_WCAG,
    regras,
  } = opcoes;
  if (!contexto) throw new Error('auditarTela: diga o nome da tela (contexto) para as mensagens de erro.');
  await esperarTelaPronta(page, contexto);
  let temaForcado = false;
  // Janela sem tamanho fixo (viewport: null) não tem como crescer: audita como está.
  const tamanhoOriginal = expandir ? page.viewportSize() : null;
  try {
    // O tema vem antes da neutralização: a troca de tema dispara transições de cor, e a
    // neutralização leva essas transições direto ao fim antes de o axe ler as cores.
    if (tema) ({ forcado: temaForcado } = await aplicarTema(page, tema));
    if (tamanhoOriginal) await expandirAltura(page, tamanhoOriginal);
    if (neutralizar) await ligarNeutralizacao(page);
    else await esperarQuadros(page);
    const bruto = await rodarAxe(page, { tags, excluir, incluir, regras, rolarLateral });
    const estado = await page.evaluate(() => ({
      url: window.location.pathname + window.location.search,
      tema: document.documentElement.getAttribute('data-theme'),
      largura: window.innerWidth,
      altura: window.innerHeight,
    }));
    const medidos = bruto.contraste.aprovados + bruto.contraste.violacoes + bruto.contraste.incompletos;
    const porRegra = {};
    for (const violacao of bruto.violacoes) porRegra[violacao.id] = violacao.nos;
    return {
      contexto,
      url: estado.url,
      tema: nomeDoTema(estado.tema),
      temaForcado,
      largura: estado.largura,
      alturaAuditada: estado.altura,
      neutralizado: !!neutralizar,
      violacoes: bruto.violacoes.sort((a, b) => a.id.localeCompare(b.id)),
      porRegra,
      incompletos: bruto.incompletos.sort((a, b) => a.id.localeCompare(b.id)),
      contraste: {
        ...bruto.contraste,
        medidos,
        fracaoIncompleta: medidos ? bruto.contraste.incompletos / medidos : 0,
      },
      versaoAxe: bruto.versaoAxe,
    };
  } finally {
    if (neutralizar) await desligarNeutralizacao(page);
    if (tamanhoOriginal) {
      const atual = page.viewportSize();
      if (atual && atual.height !== tamanhoOriginal.height) await voltarAltura(page, tamanhoOriginal).catch(() => {});
    }
  }
}

/**
 * Audita a tela nos temas pedidos (padrão: claro e escuro) e volta ao tema do começo.
 * @returns {Promise<object[]>} um resultado de auditarTela por tema, na ordem pedida
 */
async function auditarTemas(page, contexto, opcoes = {}) {
  const { temas = ['claro', 'escuro'], ...resto } = opcoes;
  await esperarTelaPronta(page, contexto);
  const inicial = await page.evaluate(() => ({
    tema: document.documentElement.getAttribute('data-theme'),
    sistemaEscuro: window.matchMedia('(prefers-color-scheme: dark)').matches,
  }));
  const resultados = [];
  try {
    for (const tema of temas) {
      resultados.push(await auditarTela(page, `${contexto} (tema ${tema})`, { ...resto, tema }));
    }
  } finally {
    // Volta a preferência do sistema que a página tinha e, se o data-theme não voltar
    // sozinho (tema fixado pela escola, ou forçado aqui), devolve o atributo do começo.
    await page.emulateMedia({ colorScheme: inicial.sistemaEscuro ? 'dark' : 'light' });
    if (inicial.tema) await levarDataThemeA(page, inicial.tema, 3000).catch(() => {});
    else await page.evaluate(() => document.documentElement.removeAttribute('data-theme')).catch(() => {});
  }
  return resultados;
}

/** Texto curto do resultado para mensagens de erro e console. */
function descreverResultado(resultado) {
  const { contraste } = resultado;
  const regras = resultado.violacoes.length
    ? resultado.violacoes.map(v => `${v.id} (${v.impacto || 'sem impacto'}, ${v.nos} ${v.nos === 1 ? 'nó' : 'nós'}): ${v.alvos.slice(0, 5).join(' | ')}`).join('\n  ')
    : 'nenhuma';
  const percentual = Math.round(contraste.fracaoIncompleta * 1000) / 10;
  const rolagem = contraste.rolagemLateral;
  const lateral = rolagem && rolagem.regioes
    ? `; rolagem lateral: ${rolagem.regioes} ${rolagem.regioes === 1 ? 'região' : 'regiões'} em ${rolagem.posicoes} posições, ${rolagem.aprovados} aprovados e ${rolagem.violacoes} com violação a mais`
    : '';
  return [
    `${resultado.contexto} — ${resultado.url}, tema ${resultado.tema || 'desconhecido'}${resultado.temaForcado ? ' (forçado)' : ''}, ${resultado.largura} px (altura auditada ${resultado.alturaAuditada} px)${resultado.neutralizado ? '' : ', sem neutralizar o fundo'}`,
    `  violações: ${regras}`,
    `  contraste: ${contraste.aprovados} aprovados, ${contraste.violacoes} com violação, ${contraste.incompletos} incompletos (${percentual}%) ${JSON.stringify(contraste.motivosIncompletos)}${lateral}`,
  ].join('\n');
}

/**
 * Reprova violação fora das regras ignoradas e o falso verde de contraste.
 * @param {object} resultado de auditarTela
 * @param {object} [opcoes]
 * @param {string[]} [opcoes.ignorar] regras do axe que este spec não reprova (ex.: ['color-contrast'] enquanto o contraste é dívida)
 * @param {number|null} [opcoes.limiteIncompletoContraste=0.25] fração máxima de nós de contraste incompletos; null desliga
 */
function esperarSemViolacoes(resultado, opcoes = {}) {
  const { ignorar = [], limiteIncompletoContraste = LIMITE_INCOMPLETO_CONTRASTE } = opcoes;
  const restantes = resultado.violacoes.filter(v => !ignorar.includes(v.id));
  expect(restantes, `Violações de acessibilidade em ${descreverResultado(resultado)}`).toEqual([]);
  if (limiteIncompletoContraste !== null && resultado.contraste.medidos > 0) {
    expect(
      resultado.contraste.fracaoIncompleta,
      `Falso verde: o axe não conseguiu medir o contraste em ${descreverResultado(resultado)}`,
    ).toBeLessThanOrEqual(limiteIncompletoContraste);
  }
}

module.exports = {
  auditarTela,
  auditarTemas,
  aplicarTema,
  esperarSemViolacoes,
  descreverResultado,
  // Para o spec do próprio helper conferir a neutralização sem passar pelo axe.
  ligarNeutralizacao,
  desligarNeutralizacao,
  TAGS_WCAG,
  TEMAS,
  LIMITE_INCOMPLETO_CONTRASTE,
  CSS_NEUTRALIZAR,
};
