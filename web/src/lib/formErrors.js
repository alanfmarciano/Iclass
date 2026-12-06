// Erro de formulário no campo (fase 4, AG14; contrato C6 do G4: UXI-14, ACS-13).
//
// Antes, salvar um formulário com erro só mostrava um toast: o leitor de tela não sabia
// qual campo tinha problema, e o foco ficava no botão. O padrão agora:
// - o erro de um campo aparece no próprio campo, com aria-invalid e aria-describedby
//   apontando para a mensagem (o <Input error> já faz isso; para outros controles, use
//   fieldErrorProps);
// - depois de salvar com erro, o foco vai para o primeiro campo com erro (focusFirstError);
// - o toast fica só para o erro geral, que não é de nenhum campo (generalErrorFrom).
//
//   import { fieldErrorsFrom, focusFirstError, generalErrorFrom } from '../lib/formErrors'
//   try { await api.post('/api/admin/students', dados) } catch (err) {
//     const erros = fieldErrorsFrom(err, { campos: { studentPassword: 'senha' } })
//     setErros(erros)
//     if (!focusFirstError(formRef, erros)) toast.error(generalErrorFrom(err))
//   }
//
// fieldErrorsFrom(err) entende:
// - o erro do api.js (err.data = { error, field } da validação do servidor, o 400 do
//   inputSchema; o campo vem como o servidor o nomeia: 'email', 'guardian.name', 'events[3]');
// - o próprio { error | message, field };
// - uma lista [{ field, error | message }] ou { errors: [...] } (validação local de vários
//   campos de uma vez);
// - um mapa { campo: 'mensagem' } (validação local), em que o valor vazio, null ou false
//   quer dizer "sem erro" e uma lista de mensagens vale pela primeira ('error' e 'success'
//   não são nomes de campo: o objeto com eles é um corpo de erro geral).
// Sempre devolve um objeto novo { campo: mensagem } (vazio quando não há erro de campo).
// Com { campos: { nomeNoServidor: 'nomeNoFormulario' } }, o nome do servidor é trocado
// pelo do formulário.

const GENERAL_ERROR_FALLBACK = 'Não foi possível salvar. Tente de novo.'

function messageOf(value) {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = messageOf(item)
      if (text) return text
    }
    return ''
  }
  if (value && typeof value === 'object') return messageOf(value.error ?? value.message)
  return ''
}

function fieldName(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Chaves de um corpo de resposta de erro ({ success: false, error }): o objeto que tem
// alguma delas é um erro geral, não um mapa { campo: mensagem }. Por isso 'error' e
// 'success' não servem de nome de campo num mapa local ('code', 'status' e 'message'
// servem).
const ERROR_BODY_KEYS = ['error', 'success']

function looksLikeErrorBody(value) {
  return ERROR_BODY_KEYS.some((key) => Object.prototype.hasOwnProperty.call(value, key))
}

// Lista de { campo, mensagem } a partir de qualquer um dos formatos aceitos. allowMap:
// o objeto solto pode ser um mapa da validação local (o corpo de uma resposta, não).
function entriesFrom(err, allowMap = true) {
  if (!err) return []
  if (Array.isArray(err)) return err.flatMap((item) => entriesFrom(item, false))
  if (typeof err !== 'object') return []
  // Erro do api.js: o corpo da resposta está em err.data.
  if (err.data && typeof err.data === 'object') return entriesFrom(err.data, false)
  if (Array.isArray(err.errors)) return err.errors.flatMap((item) => entriesFrom(item, false))
  if (Object.prototype.hasOwnProperty.call(err, 'field')) {
    const campo = fieldName(err.field)
    const mensagem = messageOf(err.error ?? err.message)
    return campo && mensagem ? [{ campo, mensagem }] : []
  }
  if (!allowMap || err instanceof Error || !isPlainObject(err) || looksLikeErrorBody(err)) return []
  // Mapa { campo: mensagem } da validação local.
  return Object.entries(err)
    .map(([campo, value]) => ({ campo: fieldName(campo), mensagem: messageOf(value) }))
    .filter((entry) => entry.campo && entry.mensagem)
}

// { campo: mensagem } com os erros de campo; o primeiro erro de cada campo vence.
export function fieldErrorsFrom(err, { campos } = {}) {
  const rename = isPlainObject(campos) ? campos : {}
  const out = {}
  for (const { campo, mensagem } of entriesFrom(err)) {
    const name = Object.prototype.hasOwnProperty.call(rename, campo) && fieldName(rename[campo]) ? fieldName(rename[campo]) : campo
    if (!Object.prototype.hasOwnProperty.call(out, name)) out[name] = mensagem
  }
  return out
}

// true quando há pelo menos um erro de campo.
export function hasFieldErrors(errors) {
  return !!errors && typeof errors === 'object' && Object.values(errors).some((value) => !!messageOf(value))
}

// Mensagem para o toast quando o erro não é de nenhum campo; '' quando é de campo (aí a
// mensagem já aparece no campo e o toast seria repetido).
export function generalErrorFrom(err, fallback = GENERAL_ERROR_FALLBACK) {
  if (hasFieldErrors(fieldErrorsFrom(err))) return ''
  if (typeof err === 'string') return err.trim() || fallback
  const data = err && typeof err === 'object' && err.data && typeof err.data === 'object' ? err.data : null
  return messageOf(data?.error ?? data?.message) || messageOf(err?.message) || fallback
}

// id da mensagem de erro do campo (para o aria-describedby).
export function errorIdFor(fieldId) {
  return `${String(fieldId || 'campo').replace(/[^A-Za-z0-9_-]/g, '-')}-erro`
}

// Atributos do controle com erro: aria-invalid e aria-describedby apontando para a
// mensagem (mantendo a dica que já estava no aria-describedby). Sem erro, nada muda.
export function fieldErrorProps(errors, name, { id, describedBy } = {}) {
  const mensagem = errors && typeof errors === 'object' ? messageOf(errors[name]) : ''
  const others = String(describedBy || '').split(/\s+/).filter(Boolean)
  if (!mensagem) return { 'aria-invalid': undefined, 'aria-describedby': others.join(' ') || undefined }
  const errorId = errorIdFor(id || name)
  return { 'aria-invalid': true, 'aria-describedby': [...others.filter((item) => item !== errorId), errorId].join(' ') }
}

const FOCUSABLE = 'input, select, textarea, button, [contenteditable=""], [contenteditable="true"], [tabindex]'

function isDisabled(el) {
  return el.disabled === true || el.getAttribute('aria-disabled') === 'true' || (el.type === 'hidden' && el.tagName === 'INPUT')
}

function keyOf(el) {
  return el.getAttribute('data-field') || el.getAttribute('name') || el.id || ''
}

function canFocus(el) {
  if (isDisabled(el)) return false
  if (el.matches(FOCUSABLE)) return el.getAttribute('tabindex') !== null ? Number(el.getAttribute('tabindex')) >= -1 : true
  return false
}

// O controle que recebe o foco: o próprio elemento, o rádio marcado do grupo, ou o
// primeiro controle dentro do contêiner [data-field]. Sem nenhum, o contêiner recebe
// tabindex=-1 para o foco chegar até a mensagem.
function focusTarget(root, el) {
  if (el.type === 'radio' && el.name) {
    const group = [...root.querySelectorAll('input[type="radio"]')].filter((radio) => radio.name === el.name && !isDisabled(radio))
    return group.find((radio) => radio.checked) || group[0] || el
  }
  if (canFocus(el)) return el
  const inner = [...el.querySelectorAll(FOCUSABLE)].find((child) => canFocus(child) && child.getAttribute('tabindex') !== '-1')
  if (inner) return inner
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
  return el
}

// Põe o foco no primeiro campo com erro, na ordem em que aparecem na tela. O campo é achado
// pelo data-field, pelo name ou pelo id (o nome do erro). form: o <form>, outro contêiner
// ou um ref do React. Devolve o nome do campo que recebeu o foco, ou null (nenhum erro, ou
// o campo não está na tela: por exemplo, numa aba fechada, e quem chamou abre a aba e
// chama de novo).
export function focusFirstError(form, errors) {
  const root = form && typeof form.querySelectorAll !== 'function' && typeof form === 'object' && 'current' in form ? form.current : form
  if (!root || typeof root.querySelectorAll !== 'function' || !hasFieldErrors(errors)) return null
  const wanted = new Set(Object.keys(errors).filter((name) => !!messageOf(errors[name])))
  const candidates = root.querySelectorAll('[data-field], [name], [id]')
  for (const el of candidates) {
    const key = keyOf(el)
    if (!key || !wanted.has(key)) continue
    // Um controle dentro de um [data-field] do mesmo nome é achado pelo contêiner.
    if (!el.hasAttribute('data-field') && el.parentElement?.closest(`[data-field]`)?.getAttribute('data-field') === key) continue
    const target = focusTarget(root, el)
    if (isDisabled(target)) continue
    target.focus()
    if (target.ownerDocument?.activeElement !== target) continue
    return key
  }
  return null
}
