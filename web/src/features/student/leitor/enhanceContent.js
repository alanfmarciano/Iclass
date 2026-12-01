// Faixa "Linguagem · Copiar" dos blocos de código do leitor ao vivo (fase 4, AG6; CRIT-10,
// D3 do G3, G3-S5 do desenho).
//
// O aluno copiava o código da apostila selecionando com o dedo ou o mouse, e no celular a
// seleção pegava a linha de cima ou cortava o fim. Cada <pre> do texto ganha em cima uma
// faixa com o nome da linguagem (pela classe language-x do markdownToHtml) e o botão
// "Copiar":
// - o clique é por delegação (um ouvinte só no <article>), e copia pelo copyText de
//   lib/clipboard.js, que tem o plano B do http://IP da sala; se o navegador recusar
//   tudo, quem chamou abre o ManualCopyModal com o código (onCopy com result 'manual');
// - deu certo, o botão mostra "Copiado" por COPY_FEEDBACK_MS e quem chamou anuncia ao
//   leitor de tela;
// - a faixa só existe no leitor ao vivo: a folha de impressão usa o HTML do
//   markdownToHtml, sem a faixa (o botão não sai no papel);
// - o nome da linguagem e o texto do botão são CSS (conteudo.css), não nós de texto: o
//   texto dos trechos (p, li e blockquote contados como pN pelas anotações, contrato
//   C-G3-5), a busca e a posição de leitura não mudam com a faixa; o botão tem o nome
//   acessível "Copiar código <linguagem>".
// Devolve a função que desfaz tudo (tira as faixas e o ouvinte), para o efeito do React.

import { copyText } from '../../../lib/clipboard'
import { codeLanguage, languageLabel } from '../../../lib/codeHighlight'

export const COPY_FEEDBACK_MS = 2000
export const CODE_BAND_CLASS = 'codigo-faixa'
export const COPY_BUTTON_CLASS = 'codigo-copiar'
const SVG_NS = 'http://www.w3.org/2000/svg'

// Ícones (os mesmos traços do lucide "copy" e "check"), feitos à mão: a faixa é posta no
// HTML da apostila, fora do React.
function icon(doc, className, shapes) {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.setAttribute('class', className)
  for (const [tag, attrs] of shapes) {
    const shape = doc.createElementNS(SVG_NS, tag)
    for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value)
    svg.appendChild(shape)
  }
  return svg
}

// Rótulo da linguagem do bloco ('Python', 'Excel', ou 'Código' sem linguagem).
export function codeBlockLabel(pre) {
  const code = pre && pre.querySelector ? pre.querySelector('code') : null
  return languageLabel(codeLanguage(code) || codeLanguage(pre))
}

// Texto que vai para a área de transferência: o do bloco, sem a quebra de linha que o
// Markdown deixa no fim.
export function codeBlockText(pre) {
  return String((pre && pre.textContent) || '').replace(/\r?\n$/, '')
}

function copyName(label) {
  return label === 'Código' ? 'Copiar código' : `Copiar código ${label}`
}

function buildBand(doc, label) {
  const band = doc.createElement('div')
  band.className = CODE_BAND_CLASS
  band.dataset.codigoFaixa = ''
  band.dataset.linguagem = label
  const button = doc.createElement('button')
  button.type = 'button'
  button.className = COPY_BUTTON_CLASS
  button.dataset.copiarCodigo = ''
  button.dataset.estado = 'pronto'
  button.setAttribute('aria-label', copyName(label))
  button.title = copyName(label)
  button.appendChild(icon(doc, 'codigo-icone-copiar', [
    ['rect', { x: '8', y: '8', width: '14', height: '14', rx: '2', ry: '2' }],
    ['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }],
  ]))
  button.appendChild(icon(doc, 'codigo-icone-ok', [['path', { d: 'M20 6 9 17l-5-5' }]]))
  band.appendChild(button)
  return band
}

// Põe a faixa em cima de cada <pre> de root e liga o "Copiar".
// onCopy({ result: 'copied' | 'manual', text, label }) avisa quem chamou (anúncio ao leitor
// de tela ou o ManualCopyModal). Chamar de novo no mesmo root não duplica a faixa.
export function enhanceContent(root, { onCopy } = {}) {
  if (!root || !root.ownerDocument || typeof root.querySelectorAll !== 'function') return () => {}
  const doc = root.ownerDocument
  const bands = []
  const timers = new Set()
  let active = true

  root.querySelectorAll('pre').forEach((pre) => {
    const previous = pre.previousElementSibling
    if (previous && previous.dataset && 'codigoFaixa' in previous.dataset) return
    const band = buildBand(doc, codeBlockLabel(pre))
    pre.parentNode.insertBefore(band, pre)
    bands.push(band)
  })

  function blockOf(button) {
    const band = button.closest(`.${CODE_BAND_CLASS}`)
    const pre = band && band.nextElementSibling
    return pre && pre.tagName === 'PRE' ? pre : null
  }

  async function copyBlock(button) {
    const pre = blockOf(button)
    if (!pre || button.dataset.estado === 'copiando') return
    const label = codeBlockLabel(pre)
    const text = codeBlockText(pre)
    button.dataset.estado = 'copiando'
    const result = await copyText(text)
    if (!active) return
    if (result === 'copied') {
      button.dataset.estado = 'copiado'
      const timer = setTimeout(() => {
        timers.delete(timer)
        if (button.dataset.estado === 'copiado') button.dataset.estado = 'pronto'
      }, COPY_FEEDBACK_MS)
      timers.add(timer)
    } else {
      button.dataset.estado = 'pronto'
    }
    if (onCopy) onCopy({ result, text, label })
  }

  function onClick(event) {
    let target = event.target
    if (target && target.nodeType !== 1) target = target.parentElement
    const button = target && typeof target.closest === 'function' ? target.closest('[data-copiar-codigo]') : null
    if (!button || !root.contains(button)) return
    event.preventDefault()
    copyBlock(button)
  }

  root.addEventListener('click', onClick)
  return () => {
    active = false
    root.removeEventListener('click', onClick)
    timers.forEach((timer) => clearTimeout(timer))
    timers.clear()
    bands.forEach((band) => band.remove())
  }
}
