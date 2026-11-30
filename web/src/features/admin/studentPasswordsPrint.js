// Senhas da importação de alunos (fase 3, C20 / P4-S6: FUN-08, UXI-18). Depois de
// importar a planilha, a tela oferece "Imprimir senhas": uma tira por aluno, para recortar
// e entregar, com o nome, a turma, o login (e-mail, ou a matrícula do aluno sem e-mail) e
// a senha temporária. As senhas vêm só na resposta da importação e não aparecem de novo;
// o documento passa pelo printDocument (contrato C5 do P4): cabeçalho da escola, rodapé
// "Gerado por <nome da instituição> em <data>" e todo texto escapado.
import { html, printDocument, printDocumentHtml, trustedHtml } from '../../lib/printDocument'

const SLIP_CSS = trustedHtml(`
  .tiras{display:grid;grid-template-columns:1fr 1fr;gap:0;margin-top:8px}
  .tira{border:1px dashed #8790a0;padding:10px 12px;break-inside:avoid;page-break-inside:avoid;min-height:120px}
  .tira .nome{font-weight:700;font-size:14px;margin:0 0 2px}
  .tira .turma{color:#596273;font-size:11px;margin:0 0 6px}
  .tira dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:2px 8px;font-size:12px}
  .tira dt{color:#596273} .tira dd{margin:0;font-family:'Courier New',monospace;font-size:13px;word-break:break-all}
  .tira .senha{font-weight:700;font-size:15px;letter-spacing:.04em}
  .tira .dica{margin:6px 0 0;color:#596273;font-size:10.5px}
  @media (max-width:520px){.tiras{grid-template-columns:1fr}}
`)

function slipHtml(item, { endereco } = {}) {
  const nome = item.nome || item.nomeCompleto || 'Aluno'
  const fullName = item.nomeCompleto && item.nomeCompleto !== nome ? item.nomeCompleto : ''
  return html`<div class="tira">
    <p class="nome">${nome}</p>
    <p class="turma">${[fullName, item.turma ? `Turma ${item.turma}` : ''].filter(Boolean).join(' · ')}</p>
    <dl>
      ${endereco ? html`<dt>Endereço</dt><dd>${endereco}</dd>` : ''}
      <dt>${item.semEmail ? 'Matrícula' : 'E-mail'}</dt><dd>${item.login || ''}</dd>
      <dt>Senha</dt><dd class="senha">${item.senhaTemporaria || ''}</dd>
    </dl>
    <p class="dica">No primeiro acesso, o IClass pede uma senha nova. Guarde esta tira até trocar a senha.</p>
  </div>`
}

// Opções do printDocument para as tiras. criados: a lista da resposta da importação.
// contexto: { curso, turma, endereco, escola, displayName, fuso }.
export function studentPasswordsDocument(criados, contexto = {}) {
  const list = Array.isArray(criados) ? criados : []
  const subtitulo = [contexto.curso || '', contexto.turma ? `Turma ${contexto.turma}` : '', `${list.length} ${list.length === 1 ? 'aluno' : 'alunos'}`].filter(Boolean).join(' · ')
  return {
    titulo: 'Senhas de acesso dos alunos',
    subtitulo,
    escola: contexto.escola,
    displayName: contexto.displayName,
    fuso: contexto.fuso,
    estilo: SLIP_CSS,
    secoes: [
      { observacao: 'Recorte uma tira por aluno. As senhas não ficam guardadas no IClass: se uma tira se perder, use "Redefinir senha" na lista de alunos.' },
      { html: html`<div class="tiras">${list.map((item) => slipHtml(item, contexto))}</div>` },
    ],
  }
}

export function studentPasswordsHtml(criados, contexto) {
  return printDocumentHtml(studentPasswordsDocument(criados, contexto))
}

// Abre a caixa de impressão (na janela já aberta no clique, quando houver). false se o
// navegador bloqueou a janela.
export function printStudentPasswords(criados, contexto, targetWindow) {
  return printDocument(studentPasswordsDocument(criados, contexto), targetWindow)
}
