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
//      animation e transition e esconde o conteúdo de ::before/::after. Sem isso o axe não
//      consegue medir o contraste deste visual (vidro, gradientes do body e do .app-canvas,
//      grade do ::before e a animação .app-enter) e deixa quase tudo como "incompleto": o
//      teste fica verde sem ter medido nada (falso verde, ACS-20). Elemento cujo fundo é só
//      um gradiente (o avatar da barra de cima, .premium-card) ganha antes uma cor sólida
//      tirada do próprio gradiente (a parada de pior contraste com o texto dele), para o
//      axe não medir o texto contra o fundo do pai;
//   5. roda o axe (regras WCAG 2.0, 2.1 e 2.2 nível A e AA) pelo evaluate do Playwright, e
//      não por <script> inline: a CSP do IClass (script-src 'self') recusa script inline e a
//      auditoria precisa rodar com a CSP de verdade ligada. O axe também entra em cada
//      iframe da página, só com as regras de conteúdo (as de documento, como título e
//      idioma, são da página de fora), e o conteúdo deles é auditado junto (quadros diz
//      quantos; o visor de PDF e o quadro que não carregou ficam de fora, com o motivo);
//   6. rola por partes as regiões com rolagem lateral (tabelas largas no celular) e as caixas
//      de altura fixa que rolam por dentro (o texto de um documento numa caixa de 36rem) e
//      mede de novo o contraste do que estava fora da parte visível (a janela não muda);
//   7. tira a neutralização (as animações de CSS retomam do ponto em que estavam, sem a tela
//      "entrar" de novo) e volta a altura da janela e a rolagem nos dois sentidos, para o
//      spec continuar a usar a tela como estava.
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
//     O translate da animação de entrada também sai com o animation: none (texto ainda
//     deslocado sai do cartão e o axe compara com o fundo errado). O transform parado fica:
//     é o lugar de verdade do elemento (a barra lateral fechada fora da tela, o aviso
//     centralizado com -translate-x-1/2), e tirá-lo traria para a tela o que o usuário não vê;
//   backdrop-filter: o axe 4.12 não o lê (calcula só com background-color), então não muda a
//     medida; sai para a tela durante a auditoria (e a captura de uma falha) ficar mais perto
//     do que o axe calculou, sem o desfoque do vidro.
const CSS_NEUTRALIZAR = `
*, *::before, *::after {
  background-image: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  animation: none !important;
  transition: none !important;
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
    // Guarda onde cada região estava rolada, nos dois sentidos: ao crescer, ela deixa de
    // rolar e volta ao topo, e a rolagem lateral também muda (a barra de rolagem vertical
    // some, a parte visível fica mais larga e o navegador corta o scrollLeft).
    if (volta === 0) {
      await page.evaluate(() => {
        const raiz = document.scrollingElement || document.documentElement;
        const posicoes = [[raiz, raiz.scrollTop, raiz.scrollLeft]];
        for (const elemento of document.body ? document.body.querySelectorAll('*') : []) {
          if (elemento.scrollTop > 0 || elemento.scrollLeft > 0) posicoes.push([elemento, elemento.scrollTop, elemento.scrollLeft]);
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
    for (const [elemento, topo, esquerda] of window.__iclassA11yRolagem || []) {
      if (!elemento.isConnected) continue;
      elemento.scrollTop = topo;
      elemento.scrollLeft = esquerda;
    }
    delete window.__iclassA11yRolagem;
  });
  await esperarQuadros(page);
}

// Roda dentro de cada quadro da página (a principal e os iframes): Playwright serializa a
// função, então ela não usa nada de fora.
function neutralizarNoQuadro(css) {
  if (window.__iclassA11yNeutro) return;
  // Fundo só de gradiente (bg-gradient-to-* do Tailwind, .premium-card, o avatar da barra
  // de cima): sem o background-image, o elemento ficaria sem fundo próprio e o axe mediria
  // o texto contra o fundo do pai (falso verde num tema, violação errada no outro). Antes de
  // zerar o gradiente, o elemento ganha uma cor sólida tirada dele: a parada de pior
  // contraste com as cores de texto que ele tem dentro (paradas semitransparentes entram
  // misturadas ao que está atrás). Camada que some no transparente (brilho no canto, grade
  // de linhas finas) é enfeite por cima da cor de base e fica de fora; imagem (url) também,
  // porque não tem cor para tirar. Cada texto é medido contra a pior parada para ele: o
  // elemento fica com a cor do texto direto dele, e o filho sem fundo próprio que tem texto
  // ganha a cor dele (dois textos de cores diferentes no mesmo cartão, duas medidas). O
  // filho de fundo semitransparente (selo bg-white/10 sobre o cartão) ganha a cor dele
  // misturada à pior parada para os textos de dentro dele.
  const tela = document.createElement('canvas');
  tela.width = 1;
  tela.height = 1;
  const pincel = tela.getContext('2d', { willReadFrequently: true });
  const memoria = new Map();
  // Qualquer cor que o navegador entenda (rgb, color(srgb ...), oklch, hsl) vira [r, g, b, a]:
  // pinta sobre preto e sobre branco e tira a cor e a opacidade da diferença.
  const paraRgba = texto => {
    if (memoria.has(texto)) return memoria.get(texto);
    const sobre = fundo => {
      pincel.globalCompositeOperation = 'copy';
      pincel.fillStyle = fundo;
      pincel.fillRect(0, 0, 1, 1);
      pincel.globalCompositeOperation = 'source-over';
      // Cor que o canvas não entende não troca o fillStyle: pinta o próprio fundo e sai
      // transparente.
      pincel.fillStyle = texto;
      pincel.fillRect(0, 0, 1, 1);
      return pincel.getImageData(0, 0, 1, 1).data;
    };
    const preto = sobre('#000');
    const branco = sobre('#fff');
    const alfa = Math.min(1, Math.max(0, 1 - ((branco[0] - preto[0]) + (branco[1] - preto[1]) + (branco[2] - preto[2])) / (3 * 255)));
    const cor = alfa < 0.004
      ? [0, 0, 0, 0]
      : [0, 1, 2].map(i => Math.min(255, Math.round(preto[i] / alfa))).concat(alfa);
    memoria.set(texto, cor);
    return cor;
  };
  const misturar = (cima, baixo) => [0, 1, 2].map(i => cima[i] * cima[3] + baixo[i] * (1 - cima[3])).concat(1);
  const luminancia = cor => {
    const [r, g, b] = cor.slice(0, 3).map(v => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contraste = (a, b) => {
    const [claro, escuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
    return (claro + 0.05) / (escuro + 0.05);
  };
  // Camadas do background-image calculado, separadas pelas vírgulas de fora dos parênteses.
  const camadasDe = imagem => {
    const camadas = [];
    let profundidade = 0;
    let inicio = 0;
    for (let i = 0; i < imagem.length; i += 1) {
      if (imagem[i] === '(') profundidade += 1;
      else if (imagem[i] === ')') profundidade -= 1;
      else if (imagem[i] === ',' && profundidade === 0) {
        camadas.push(imagem.slice(inicio, i).trim());
        inicio = i + 1;
      }
    }
    camadas.push(imagem.slice(inicio).trim());
    return camadas;
  };
  const COR = /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)|\btransparent\b|#[0-9a-fA-F]{3,8}\b/g;
  const substituto = new Map();
  const fundoDe = elemento => substituto.get(elemento) || paraRgba(getComputedStyle(elemento).backgroundColor);
  // Cor opaca atrás do elemento, juntando os fundos dos ancestrais até o primeiro opaco.
  const fundoAtras = elemento => {
    const pilha = [];
    for (let pai = elemento.parentElement; pai; pai = pai.parentElement) {
      const cor = fundoDe(pai);
      if (cor[3] > 0) pilha.push(cor);
      if (cor[3] >= 0.999) break;
    }
    let base = [255, 255, 255, 1];
    for (let i = pilha.length - 1; i >= 0; i -= 1) base = misturar(pilha[i], base);
    return base;
  };
  // Fundo próprio: cor opaca ou imagem (gradiente ou url). O texto debaixo dele é medido
  // contra esse fundo, não contra o gradiente de um ancestral. Cor semitransparente (o
  // bg-white/10 ou bg-black/10 de um selo sobre o cartão) não cobre: o gradiente aparece
  // por baixo dela, e o texto do selo mede contra a mistura dela com a pior parada para ELE.
  const fundoProprio = elemento => {
    const estilo = getComputedStyle(elemento);
    if (estilo.backgroundImage !== 'none') return 'cobre';
    const cor = paraRgba(estilo.backgroundColor);
    if (cor[3] >= 0.999) return 'cobre';
    return cor[3] > 0 ? cor : null;
  };
  // Quem segura o fundo de cada texto do elemento de gradiente (o "dono"): o elemento pai
  // do texto, que é onde se pode pintar uma cor só para ele (textos do mesmo pai têm a
  // mesma cor). Texto de MathML ou SVG fica com o primeiro ancestral HTML (o <p> da
  // fórmula): fundo pintado em cada <mi> o axe não lê direito (contraste "incompleto" em
  // cada letra), e o <text> do SVG nem pinta fundo de CSS. Cada texto leva as camadas
  // semitransparentes entre o elemento de gradiente e ele, de fora para dentro; texto
  // debaixo de fundo próprio opaco fica de fora. O filho de fundo semitransparente mais
  // perto do elemento (o selo bg-white/10 ou bg-black/10) sem texto direto também é dono,
  // com todos os textos de dentro dele.
  const HTML = 'http://www.w3.org/1999/xhtml';
  const donosDosTextos = elemento => {
    const donos = new Map([[elemento, { textos: [{ cor: getComputedStyle(elemento).color, camadas: [] }], camadas: [] }]]);
    const selos = new Map();
    const novo = (mapa, no, camadas) => {
      if (!mapa.has(no)) mapa.set(no, { textos: [], camadas });
      return mapa.get(no);
    };
    const passeio = document.createTreeWalker(elemento, NodeFilter.SHOW_TEXT);
    for (let no = passeio.nextNode(), vistos = 0; no && vistos < 500; no = passeio.nextNode(), vistos += 1) {
      const pai = no.parentElement;
      if (!no.textContent.trim() || !pai) continue;
      let coberto = false;
      // Do texto para cima: as camadas semitransparentes, da de dentro para a de fora.
      const caminho = [];
      for (let atual = pai; atual && atual !== elemento; atual = atual.parentElement) {
        const fundo = fundoProprio(atual);
        if (fundo === 'cobre') { coberto = true; break; }
        if (fundo) caminho.push({ elemento: atual, cor: fundo });
      }
      if (coberto) continue;
      caminho.reverse();
      let dono = pai;
      while (dono !== elemento && dono.parentElement && dono.namespaceURI !== HTML) dono = dono.parentElement;
      const texto = { cor: getComputedStyle(pai).color, camadas: caminho.map(item => item.cor) };
      // As camadas que ficam atrás do dono (a pintura dele cobre só essas).
      const camadasDe = alvo => caminho.filter(item => item.elemento === alvo || item.elemento.contains(alvo)).map(item => item.cor);
      novo(donos, dono, camadasDe(dono)).textos.push(texto);
      if (caminho.length) novo(selos, caminho[0].elemento, [caminho[0].cor]).textos.push(texto);
    }
    // O selo com texto direto já é dono: a cor dele é a pior parada para o texto direto, e
    // o texto de dentro que tem outra ganha cor própria.
    for (const [selo, grupo] of selos) if (!donos.has(selo)) donos.set(selo, grupo);
    return donos;
  };
  // A parada de pior contraste para estes textos, cada um com as camadas de cima dele.
  const piorParada = (candidatos, textos) => {
    const medidos = textos
      .map(texto => ({ cor: paraRgba(texto.cor), camadas: texto.camadas }))
      .filter(texto => texto.cor[3] > 0);
    let escolhido = candidatos[0];
    let pior = Infinity;
    for (const candidato of candidatos) {
      let menor = Infinity;
      for (const texto of medidos) {
        let fundo = candidato;
        for (const camada of texto.camadas) fundo = misturar(camada, fundo);
        menor = Math.min(menor, contraste(texto.cor, fundo));
      }
      if (menor < pior) {
        pior = menor;
        escolhido = candidato;
      }
    }
    return escolhido;
  };
  for (const elemento of document.querySelectorAll('*')) {
    const estilo = getComputedStyle(elemento);
    if (!estilo.backgroundImage.includes('gradient(')) continue;
    const camadas = camadasDe(estilo.backgroundImage)
      .filter(camada => /gradient\(/.test(camada))
      .map(camada => (camada.match(COR) || []).map(paraRgba))
      .filter(paradas => paradas.length && paradas.every(parada => parada[3] >= 0.004));
    if (!camadas.length) continue;
    // Do fundo para cima: a cor de base sobre o que está atrás, depois cada camada (a
    // primeira do background-image é a de cima). Cada parada de cada camada é um candidato.
    let candidatos = [misturar(paraRgba(estilo.backgroundColor), fundoAtras(elemento))];
    for (const paradas of camadas.reverse()) {
      const proximos = new Map();
      for (const baixo of candidatos) {
        for (const parada of paradas) {
          const cor = misturar(parada, baixo).map(v => Math.round(v));
          proximos.set(cor.join(','), cor);
        }
      }
      candidatos = [...proximos.values()].slice(0, 64);
    }
    // Cada texto contra a pior parada para ELE (pendência do AG23a): com uma cor só para o
    // elemento inteiro, escolhida juntando as cores de todos os textos, o texto preto de
    // um cartão que vai do branco ao cinza-escuro era medido contra o branco, porque o
    // texto branco do mesmo cartão fica pior ali, e passava (falso verde). O elemento fica
    // com a pior parada para o texto direto nele; cada dono (o pai de um texto), com a pior
    // parada para o texto dele. Do de fora para o de dentro, o dono só ganha cor própria
    // quando a pior parada dele é outra que a do ancestral pintado mais perto (o resto mede
    // contra essa cor, como antes, sem fundo pintado a mais). A cor pintada é a parada com
    // as camadas semitransparentes de trás do dono misturadas por cima; as de dentro o axe
    // mistura sozinho. O selo semitransparente sem texto direto fica com a pior parada para
    // todos os textos dele, e o texto de dentro do selo que tem outra pior parada ganha cor
    // própria (o rótulo claro e o valor preto do mesmo selo, duas medidas).
    const donos = donosDosTextos(elemento);
    const paradas = new Map([[elemento, piorParada(candidatos, donos.get(elemento).textos)]]);
    substituto.set(elemento, paradas.get(elemento));
    const profundidade = no => {
      let nivel = 0;
      for (let atual = no; atual && atual !== elemento; atual = atual.parentElement) nivel += 1;
      return nivel;
    };
    const ordem = [...donos.keys()].filter(no => no !== elemento)
      .map(no => ({ no, nivel: profundidade(no) }))
      .sort((a, b) => a.nivel - b.nivel);
    for (const { no } of ordem) {
      const { textos, camadas: deTras } = donos.get(no);
      const parada = piorParada(candidatos, textos);
      let pintado = no.parentElement;
      while (pintado && !paradas.has(pintado)) pintado = pintado.parentElement;
      const herdada = pintado ? paradas.get(pintado) : paradas.get(elemento);
      if (parada.join(',') === herdada.join(',')) continue;
      let cor = parada;
      for (const camada of deTras) cor = misturar(camada, cor);
      paradas.set(no, parada);
      substituto.set(no, deTras.length ? cor.map(v => Math.round(v)) : cor);
    }
  }
  const fundos = [];
  for (const [elemento, cor] of substituto) {
    fundos.push({
      elemento,
      valor: elemento.style.getPropertyValue('background-color'),
      prioridade: elemento.style.getPropertyPriority('background-color'),
      tinhaEstilo: elemento.hasAttribute('style'),
    });
    // Estilo pelo CSSOM, que a CSP (style-src sem 'unsafe-inline') não bloqueia.
    elemento.style.setProperty('background-color', `rgb(${cor[0]}, ${cor[1]}, ${cor[2]})`, 'important');
  }

  // Onde cada animação de CSS estava: ao tirar a neutralização, o navegador recomeça todas do
  // zero (a entrada .app-enter de novo, com a tela encolhida por um instante e a rolagem
  // lateral cortada). Na volta, cada uma retoma do ponto em que estava.
  const animacoes = (document.getAnimations ? document.getAnimations() : [])
    .filter(animacao => typeof CSSAnimation === 'function' && animacao instanceof CSSAnimation && animacao.effect)
    .map(animacao => ({
      alvo: animacao.effect.target,
      pseudo: animacao.effect.pseudoElement || null,
      nome: animacao.animationName,
      terminada: animacao.playState === 'finished',
      tempo: animacao.currentTime,
    }));

  // Folha construída (CSSOM) não depende de style-src 'unsafe-inline' na CSP; o <style>
  // fica só para navegador sem adoptedStyleSheets.
  let folha = null;
  if ('adoptedStyleSheets' in document && typeof CSSStyleSheet === 'function') {
    folha = new CSSStyleSheet();
    folha.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, folha];
  } else {
    const estilo = document.createElement('style');
    estilo.id = 'iclass-a11y-neutralizar';
    estilo.textContent = css;
    document.head.appendChild(estilo);
  }
  window.__iclassA11yNeutro = { folha, fundos, animacoes };
  // Animações da Web Animations API (e transições que já tinham começado) não obedecem ao
  // "animation: none" do CSS: vão direto para o estado final.
  for (const animacao of document.getAnimations ? document.getAnimations() : []) {
    try { animacao.finish(); } catch (erro) { animacao.cancel(); }
  }
}

function desneutralizarNoQuadro() {
  const neutro = window.__iclassA11yNeutro;
  if (!neutro) return;
  if (neutro.folha) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== neutro.folha);
  document.getElementById('iclass-a11y-neutralizar')?.remove();
  for (const { elemento, valor, prioridade, tinhaEstilo } of neutro.fundos) {
    if (valor) elemento.style.setProperty('background-color', valor, prioridade);
    else elemento.style.removeProperty('background-color');
    if (!tinhaEstilo && elemento.getAttribute('style') === '') elemento.removeAttribute('style');
  }
  // As animações de CSS recomeçaram com a volta do estilo: cada uma retoma do ponto em que
  // estava antes da auditoria (a que já tinha terminado termina de novo, sem a tela "entrar"
  // outra vez). Tudo antes de o navegador recalcular o layout.
  for (const animacao of document.getAnimations ? document.getAnimations() : []) {
    if (typeof CSSAnimation !== 'function' || !(animacao instanceof CSSAnimation) || !animacao.effect) continue;
    const antes = neutro.animacoes.find(item => item.alvo === animacao.effect.target
      && item.pseudo === (animacao.effect.pseudoElement || null)
      && item.nome === animacao.animationName);
    if (!antes) continue;
    try {
      if (antes.terminada) animacao.finish();
      else if (antes.tempo !== null) animacao.currentTime = antes.tempo;
    } catch (erro) {
      // Animação sem fim (infinite) não termina: fica como o navegador recomeçou.
    }
  }
  delete window.__iclassA11yNeutro;
}

// Quadros da página: a principal primeiro, depois os iframes (o conteúdo deles também é
// auditado; um quadro que não aceita script, como um iframe com sandbox sem allow-scripts,
// fica de fora e aparece em quadros.naoAuditados).
function quadrosDaPagina(page) {
  const principal = page.mainFrame();
  return [principal, ...page.frames().filter(quadro => quadro !== principal && !quadro.isDetached())];
}

async function ligarNeutralizacao(page) {
  await page.evaluate(neutralizarNoQuadro, CSS_NEUTRALIZAR);
  for (const quadro of quadrosDaPagina(page).slice(1)) {
    await quadro.evaluate(neutralizarNoQuadro, CSS_NEUTRALIZAR).catch(() => {});
  }
  await esperarQuadros(page);
}

async function desligarNeutralizacao(page) {
  for (const quadro of quadrosDaPagina(page)) {
    await quadro.evaluate(desneutralizarNoQuadro).catch(() => {});
  }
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
//
// O mesmo vale para a caixa de altura fixa que rola por dentro na vertical (o texto do
// documento na Privacidade, numa caixa de 36rem): a janela que cresce na altura não muda a
// altura dela, e o que está abaixo da parte visível da caixa ficava "parcialmente encoberto"
// (na varredura das telas do AG23, 37% dos nós de contraste do /lgpd a 375 px). A caixa é
// rolada por partes na vertical, do mesmo jeito (passo de meia altura visível), com a conta
// em contraste.rolagemVertical. Região que rola nos dois sentidos é rolada nos dois.
const MAXIMO_POSICOES_ROLAGEM_LATERAL = 40;

// Iframes (a Biblioteca do aluno, simuladores de material): o axe da página não entra neles
// sozinho, e o conteúdo passaria sem nenhuma medida e sem aviso. Cada quadro recebe o axe e é
// auditado por dentro, com as mesmas regras, e o resultado se junta ao da página com o
// seletor do iframe na frente do alvo ('#material #texto'). O quadro entra quando o iframe
// está dentro do que se audita (incluir/excluir valem para o elemento iframe). Quadro que não
// roda o axe (iframe com sandbox sem allow-scripts, PDF) fica em quadros.naoAuditados.
//
// O quadro não é uma página: título, idioma do <html>, meta viewport e os pontos de
// referência da página são da página de fora (o nome do quadro é o title do <iframe>, que a
// regra frame-title já confere). Por isso o axe roda nos quadros só com as regras de
// conteúdo (pendência do AG23a): sem as regras de documento abaixo, um simulador sem <title>
// ou o visor de PDF davam document-title, html-has-lang e meta-viewport que não são do IClass.
// E o que não é conteúdo de ninguém fica de fora, com o motivo em naoAuditados: o visor de
// PDF do navegador (o documento do PDF e os quadros do visor dentro dele), a página de erro
// do navegador no quadro que não carregou (vídeo do YouTube sem internet na sala ou no CI) e
// os quadros internos do navegador (chrome://, chrome-extension://).
const ESPERA_AXE_QUADRO = 10000;
const REGRAS_DE_DOCUMENTO = Object.freeze([
  'document-title',
  'html-has-lang',
  'html-lang-valid',
  'html-xml-lang-mismatch',
  'meta-viewport',
  'meta-viewport-large',
  'meta-refresh',
  'meta-refresh-no-exceptions',
  'bypass',
  'landmark-one-main',
  'landmark-no-duplicate-banner',
  'landmark-no-duplicate-contentinfo',
  'landmark-no-duplicate-main',
  'page-has-heading-one',
  'region',
]);

// Por que o quadro não é conteúdo para auditar (null = é). Olha só o próprio quadro.
async function motivoDeNaoAuditar(quadro) {
  const endereco = quadro.url() || '';
  if (/^chrome-error:/i.test(endereco)) return 'o quadro não carregou (página de erro do navegador, sem rede ou endereço fora do ar)';
  if (/^(chrome|chrome-extension|chrome-untrusted|devtools|edge|about:blank#blocked)/i.test(endereco)) return 'quadro interno do navegador (visor de PDF ou página do próprio navegador)';
  let tipo = '';
  try {
    tipo = await quadro.evaluate(() => document.contentType);
  } catch (erro) {
    return null;
  }
  if (/^application\/pdf$/i.test(tipo || '')) return 'visor de PDF do navegador (o PDF não é página HTML para o axe)';
  return null;
}

async function carregarAxe(quadro) {
  if (!(await quadro.evaluate(() => !!window.axe))) await quadro.evaluate(axeSource);
}

// Seletor do iframe deste quadro, a partir da página ({ prefixo: ['#externo', '#interno'] }),
// se ele roda script (sandbox sem allow-scripts não roda: o axe ficaria parado), ou null se
// o iframe ficou fora do que se audita.
async function seletorDoQuadro(quadro, { excluir, incluir }) {
  const prefixo = [];
  let rodaScript = true;
  for (let atual = quadro; atual.parentFrame(); atual = atual.parentFrame()) {
    const iframe = await atual.frameElement();
    const raiz = !atual.parentFrame().parentFrame();
    const dados = await iframe.evaluate((elemento, { fora, so, daRaiz }) => {
      // '#id' quando o id é único; senão o caminho de tag:nth-of-type até um id único ou o body.
      const unico = alvo => alvo.id && document.querySelectorAll(`#${CSS.escape(alvo.id)}`).length === 1;
      const passos = [];
      let atualElemento = elemento;
      while (atualElemento && atualElemento !== document.body && !unico(atualElemento)) {
        const irmaos = [...atualElemento.parentElement.children].filter(irmao => irmao.localName === atualElemento.localName);
        passos.unshift(`${atualElemento.localName}:nth-of-type(${irmaos.indexOf(atualElemento) + 1})`);
        atualElemento = atualElemento.parentElement;
      }
      if (atualElemento && atualElemento !== document.body) passos.unshift(`#${CSS.escape(atualElemento.id)}`);
      return {
        seletor: passos.join(' > '),
        dentro: !daRaiz || (
          !fora.some(s => elemento.closest(s)) && (!so.length || so.some(s => elemento.closest(s)))
        ),
        rodaScript: !elemento.hasAttribute('sandbox') || elemento.sandbox.contains('allow-scripts'),
      };
    }, { fora: excluir, so: incluir, daRaiz: raiz });
    await iframe.dispose();
    if (!dados.dentro) return null;
    if (!dados.rodaScript) rodaScript = false;
    prefixo.unshift(dados.seletor);
  }
  return { prefixo, rodaScript };
}

async function auditarQuadros(page, { tags, excluir, incluir, regras }) {
  const quadros = { total: 0, auditados: 0, naoAuditados: [] };
  const resultados = [];
  // Motivo de cada quadro, guardado: o quadro de dentro de um que fica de fora (os quadros
  // do visor de PDF) não conta de novo.
  const motivos = new Map();
  const motivoDe = async quadro => {
    if (!motivos.has(quadro)) motivos.set(quadro, await motivoDeNaoAuditar(quadro));
    return motivos.get(quadro);
  };
  for (const quadro of quadrosDaPagina(page).slice(1)) {
    let dentroDeOutroForaDaAuditoria = false;
    for (let acima = quadro.parentFrame(); acima && acima.parentFrame(); acima = acima.parentFrame()) {
      if (await motivoDe(acima)) { dentroDeOutroForaDaAuditoria = true; break; }
    }
    if (dentroDeOutroForaDaAuditoria) continue;
    let localizacao;
    try {
      localizacao = await seletorDoQuadro(quadro, { excluir, incluir });
    } catch (erro) {
      // O quadro saiu da página no meio do caminho: não há o que auditar.
      continue;
    }
    if (!localizacao) continue;
    const { prefixo, rodaScript } = localizacao;
    quadros.total += 1;
    const motivo = !rodaScript ? 'o iframe tem sandbox sem allow-scripts' : await motivoDe(quadro);
    if (motivo) {
      quadros.naoAuditados.push(`${prefixo.join(' ')} (${quadro.url() || 'sem endereço'}): ${motivo}`);
      continue;
    }
    try {
      await carregarAxe(quadro);
      let prazo;
      const rodada = quadro.evaluate(async ({ tagsAxe, regrasAxe, regrasDeDocumento }) => {
        // As regras pedidas pelo spec valem também no quadro, menos as de documento.
        const conhecidas = new Set(window.axe.getRules().map(regra => regra.ruleId));
        const desligadas = {};
        for (const id of regrasDeDocumento) if (conhecidas.has(id)) desligadas[id] = { enabled: false };
        const r = await window.axe.run(document, {
          runOnly: { type: 'tag', values: tagsAxe },
          rules: { ...(regrasAxe || {}), ...desligadas },
          iframes: false,
        });
        // Só o que o resumo usa: alvo e o motivo de cada verificação.
        const enxugar = item => ({
          id: item.id,
          impact: item.impact,
          help: item.help,
          nodes: item.nodes.map(no => {
            const verificacoes = lista => (lista || []).map(v => ({ data: v.data && v.data.messageKey ? { messageKey: v.data.messageKey } : null }));
            return { target: no.target, any: verificacoes(no.any), all: verificacoes(no.all), none: verificacoes(no.none) };
          }),
        });
        return { violations: r.violations.map(enxugar), passes: r.passes.map(enxugar), incomplete: r.incomplete.map(enxugar) };
      }, { tagsAxe: tags, regrasAxe: regras || null, regrasDeDocumento: REGRAS_DE_DOCUMENTO });
      rodada.catch(() => {});
      const resultado = await Promise.race([
        rodada,
        new Promise((_, rejeitar) => { prazo = setTimeout(() => rejeitar(new Error('o axe não respondeu no quadro')), ESPERA_AXE_QUADRO); }),
      ]).finally(() => clearTimeout(prazo));
      for (const lista of Object.values(resultado)) {
        for (const item of lista) for (const no of item.nodes) no.target = [...prefixo, ...no.target];
      }
      resultados.push(resultado);
      quadros.auditados += 1;
    } catch (erro) {
      quadros.naoAuditados.push(`${prefixo.join(' ')} (${quadro.url() || 'sem endereço'}): ${(erro && erro.message ? erro.message : String(erro)).split('\n')[0]}`);
    }
  }
  return { quadros, resultados };
}

async function rodarAxe(page, { tags, excluir, incluir, regras, rolarLateral, rolarVertical }) {
  await carregarAxe(page.mainFrame());
  const { quadros, resultados: dosQuadros } = await auditarQuadros(page, { tags, excluir, incluir, regras });
  const bruto = await page.evaluate(async ({
    tags: tagsAxe,
    excluir: seletoresFora,
    incluir: seletoresDentro,
    regras: regrasAxe,
    rolarLateral: medirRolagemLateral,
    rolarVertical: medirRolagemVertical,
    maximoPosicoes,
    dosQuadros: resultadosDosQuadros,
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
      // Os iframes são auditados um a um por fora (auditarQuadros) e juntados aqui.
      iframes: false,
    });
    for (const doQuadro of resultadosDosQuadros) {
      for (const chave of ['violations', 'passes', 'incomplete']) {
        for (const item of doQuadro[chave]) {
          const destino = resultados[chave].find(existente => existente.id === item.id);
          if (destino) destino.nodes.push(...item.nodes);
          else resultados[chave].push(item);
        }
      }
    }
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

    // Nós de contraste incompletos dentro de uma região que rola de lado (ou, na caixa de
    // altura fixa, na vertical), agrupados pela região mais próxima.
    const rolagemLateral = { regioes: 0, posicoes: 0, aprovados: 0, violacoes: 0 };
    const rolagemVertical = { regioes: 0, posicoes: 0, aprovados: 0, violacoes: 0 };
    const incompletoInicial = regraContraste(resultados.incomplete);
    const regioes = new Map(); // região -> { elementos, lateral, vertical }
    const sentidos = elemento => {
      const estilo = getComputedStyle(elemento);
      return {
        lateral: medirRolagemLateral && /(auto|scroll)/.test(estilo.overflowX) && elemento.scrollWidth > elemento.clientWidth + 1,
        vertical: medirRolagemVertical && /(auto|scroll)/.test(estilo.overflowY) && elemento.scrollHeight > elemento.clientHeight + 1,
      };
    };
    if ((medirRolagemLateral || medirRolagemVertical) && incompletoInicial) {
      for (const no of incompletoInicial.nodes) {
        // Todo nó incompleto dentro da região entra: fora da parte visível o axe às vezes
        // dá outro motivo (shortTextContent) em vez de elmPartiallyObscured.
        if (!no.element) continue;
        for (let pai = no.element.parentElement; pai && pai !== document.body && pai !== document.documentElement; pai = pai.parentElement) {
          const { lateral, vertical } = sentidos(pai);
          if (!lateral && !vertical) continue;
          if (!regioes.has(pai)) regioes.set(pai, { elementos: [], lateral, vertical });
          regioes.get(pai).elementos.push(no.element);
          break;
        }
      }
    }
    const quadros = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const desfecho = new Map(); // elemento -> { violacao, nó do axe, regra, conta }
    const outroMotivo = new Map(); // elemento -> nó do axe incompleto por outro motivo
    // Posições de 0 ao fim com passo de meia parte visível (o fim sempre entra); no sentido
    // que não rola, só a posição em que a região já está.
    const posicoesDe = (rola, inicio, fim, visivel, maximo) => {
      if (!rola) return [inicio];
      const lista = [];
      const passo = Math.max(1, Math.floor(visivel / 2));
      for (let posicao = 0; posicao < fim && lista.length < maximo - 1; posicao += passo) lista.push(posicao);
      lista.push(fim);
      return lista;
    };
    for (const [regiao, { elementos, lateral, vertical }] of regioes) {
      const inicio = { left: regiao.scrollLeft, top: regiao.scrollTop };
      const verticais = posicoesDe(vertical, inicio.top, regiao.scrollHeight - regiao.clientHeight, regiao.clientHeight, maximoPosicoes);
      const laterais = posicoesDe(lateral, inicio.left, regiao.scrollWidth - regiao.clientWidth, regiao.clientWidth,
        Math.max(2, Math.floor(maximoPosicoes / verticais.length)));
      const posicoes = verticais.flatMap(top => laterais.map(left => ({ left, top })));
      // A região que rola de lado conta como lateral (como antes); a caixa que só rola na
      // vertical, como vertical.
      const conta = lateral ? rolagemLateral : rolagemVertical;
      conta.regioes += 1;
      try {
        for (const posicao of posicoes) {
          const pendentes = elementos.filter(elemento => !desfecho.has(elemento));
          if (!pendentes.length) break;
          regiao.scrollTo({ ...posicao, behavior: 'instant' });
          await quadros();
          conta.posicoes += 1;
          const parcial = await window.axe.run({ include: pendentes }, {
            runOnly: { type: 'rule', values: ['color-contrast'] },
            elementRef: true,
          });
          for (const [lista, violacao] of [[parcial.violations, true], [parcial.passes, false]]) {
            const item = regraContraste(lista);
            for (const no of item ? item.nodes : []) {
              if (pendentes.includes(no.element)) desfecho.set(no.element, { violacao, no, item, conta });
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
        regiao.scrollTo({ ...inicio, behavior: 'instant' });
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
      for (const [elemento, { violacao, no, item, conta }] of desfecho) {
        const lista = violacao ? resultados.violations : resultados.passes;
        let destino = regraContraste(lista);
        if (!destino) {
          destino = { ...item, nodes: [] };
          lista.push(destino);
        }
        destino.nodes.push({ ...no, element: elemento });
        if (violacao) conta.violacoes += 1;
        else conta.aprovados += 1;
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
        rolagemVertical,
      },
      versaoAxe: window.axe.version,
    };
  }, { tags, excluir, incluir, regras, rolarLateral, rolarVertical, maximoPosicoes: MAXIMO_POSICOES_ROLAGEM_LATERAL, dosQuadros });
  return { ...bruto, quadros };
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
 * @param {boolean} [opcoes.rolarVertical=true] rola por partes, na vertical, as caixas de altura
 *   fixa que rolam por dentro (a janela que cresce não muda a altura delas)
 * @param {'claro'|'escuro'} [opcoes.tema] tema a aplicar antes de auditar (fica aplicado depois;
 *   auditarTemas volta ao tema do começo); sem ele, audita no tema em que a tela está
 * @param {string[]} [opcoes.excluir] seletores CSS fora da auditoria
 * @param {string[]} [opcoes.incluir] seletores CSS que limitam a auditoria a essas regiões
 * @param {string[]} [opcoes.tags] etiquetas do axe (padrão: WCAG 2.0/2.1/2.2 A e AA)
 * @param {object} [opcoes.regras] opção rules do axe (ex.: { region: { enabled: false } })
 * @returns {Promise<object>} { contexto, url, tema, temaForcado, largura, alturaAuditada,
 *   neutralizado, violacoes, porRegra, incompletos, contraste, quadros, versaoAxe };
 *   quadros = { total, auditados, naoAuditados } conta os iframes da página
 */
async function auditarTela(page, contexto, opcoes = {}) {
  const {
    neutralizar = true,
    expandir = true,
    rolarLateral = true,
    rolarVertical = true,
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
    const bruto = await rodarAxe(page, { tags, excluir, incluir, regras, rolarLateral, rolarVertical });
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
      quadros: bruto.quadros,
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
  const porPartes = (nome, rolagem) => (rolagem && rolagem.regioes
    ? `; rolagem ${nome}: ${rolagem.regioes} ${rolagem.regioes === 1 ? 'região' : 'regiões'} em ${rolagem.posicoes} posições, ${rolagem.aprovados} aprovados e ${rolagem.violacoes} com violação a mais`
    : '');
  const lateral = porPartes('lateral', contraste.rolagemLateral) + porPartes('vertical', contraste.rolagemVertical);
  const { quadros } = resultado;
  const linhas = [
    `${resultado.contexto} — ${resultado.url}, tema ${resultado.tema || 'desconhecido'}${resultado.temaForcado ? ' (forçado)' : ''}, ${resultado.largura} px (altura auditada ${resultado.alturaAuditada} px)${resultado.neutralizado ? '' : ', sem neutralizar o fundo'}`,
    `  violações: ${regras}`,
    `  contraste: ${contraste.aprovados} aprovados, ${contraste.violacoes} com violação, ${contraste.incompletos} incompletos (${percentual}%) ${JSON.stringify(contraste.motivosIncompletos)}${lateral}`,
  ];
  if (quadros && quadros.total) {
    const fora = quadros.naoAuditados.length
      ? `; sem auditoria: ${quadros.naoAuditados.join(' | ')}`
      : '';
    linhas.push(`  iframes: ${quadros.auditados} de ${quadros.total} auditados${fora}`);
  }
  return linhas.join('\n');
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
