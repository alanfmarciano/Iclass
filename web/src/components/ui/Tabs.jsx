import { useId, useRef } from 'react'

// Abas (fase 4, B7; contrato C-PRIMITIVOS do G2: ACS-14).
//
// Antes eram botões soltos: o leitor de tela não sabia que era um grupo de abas nem qual
// estava aberta, e cada aba era uma parada do Tab. Agora segue o padrão de abas do WAI-ARIA:
//
//   <Tabs id="ficha" label="Partes da ficha" tabs={[{ id: 'geral', label: 'Geral' }, ...]}
//     active={aba} onChange={setAba} />
//   <TabPanel tabsId="ficha" tabId={aba}>...conteúdo da aba aberta...</TabPanel>
//
// - o grupo tem role="tablist" (com o nome do label ou do aria-labelledby, se vier) e cada
//   aba role="tab" com aria-selected (true só na aberta);
// - só a aba aberta fica na ordem do Tab (tabindex 0; as outras -1). Setas para a direita e
//   para a esquerda (dando a volta), Home e End levam o foco à outra aba e já a abrem
//   (ativação automática: o conteúdo de cada aba é da própria tela, sem espera);
// - aba com disabled fica no grupo, mas as setas pulam por ela e o clique não a abre;
// - clicar na aba aberta chama onChange de novo, como antes (a tela de Tarefas usa isso para
//   limpar o filtro);
// - com a prop id, a aba aberta ganha aria-controls apontando para o <TabPanel> de mesmo
//   tabsId, que a tela põe em volta do conteúdo (role="tabpanel", com o nome da aba). Sem id,
//   nada de aria-controls: apontar para um painel que não existe é erro para o axe;
// - tabClassName: classes a mais em cada aba (ex.: alvo de toque de 44 px no celular).

// Id de elemento a partir do id da aba (sem espaço, que o HTML não aceita num id).
function idPart(value) {
  return String(value).trim().replace(/\s+/g, '-')
}

export function tabButtonId(tabsId, tabId) {
  return `${idPart(tabsId)}-aba-${idPart(tabId)}`
}

export function tabPanelId(tabsId, tabId) {
  return `${idPart(tabsId)}-painel-${idPart(tabId)}`
}

// Próxima aba habilitada a partir de `from`, andando `step` (1 ou -1) e dando a volta.
function nextEnabled(list, from, step) {
  for (let n = 1; n <= list.length; n += 1) {
    const index = (from + step * n + list.length * n) % list.length
    if (!list[index].disabled) return index
  }
  return -1
}

export function Tabs({ tabs, active, onChange, tabClassName = '', id, label, 'aria-labelledby': labelledBy }) {
  const autoId = useId()
  const baseId = id ? idPart(id) : `abas${autoId.replace(/[^A-Za-z0-9_-]/g, '')}`
  const refs = useRef([])
  const list = (tabs || []).filter((tab) => tab && tab.id !== undefined && tab.id !== null)
  const selectedIndex = list.findIndex((tab) => tab.id === active)
  // A aba que recebe o Tab: a aberta; se nenhuma está aberta (ou ela está desligada), a
  // primeira habilitada, para o grupo nunca sumir da ordem do Tab.
  const tabStop = selectedIndex >= 0 && !list[selectedIndex].disabled ? selectedIndex : list.findIndex((tab) => !tab.disabled)

  function open(index) {
    const tab = list[index]
    if (!tab || tab.disabled) return
    onChange?.(tab.id)
  }

  function onKeyDown(event, index) {
    let next = -1
    if (event.key === 'ArrowRight') next = nextEnabled(list, index, 1)
    else if (event.key === 'ArrowLeft') next = nextEnabled(list, index, -1)
    else if (event.key === 'Home') next = nextEnabled(list, list.length - 1, 1)
    else if (event.key === 'End') next = nextEnabled(list, 0, -1)
    else return
    event.preventDefault()
    if (next < 0) return
    refs.current[next]?.focus()
    if (list[next].id !== active) open(next)
  }

  if (list.length === 0) return null

  return (
    <div
      role="tablist"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      className="flex gap-6 border-b border-border overflow-x-auto"
    >
      {list.map((tab, index) => {
        const selected = index === selectedIndex
        return (
          <button
            key={tab.id}
            ref={(element) => { refs.current[index] = element }}
            id={tabButtonId(baseId, tab.id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={selected && id ? tabPanelId(baseId, tab.id) : undefined}
            tabIndex={index === tabStop ? 0 : -1}
            disabled={!!tab.disabled}
            onClick={() => open(index)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`text-sm py-2.5 -mb-px border-b-2 whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${selected ? 'border-primary text-text' : 'border-transparent text-muted hover:text-text'}${tabClassName ? ` ${tabClassName}` : ''}`}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}

// Conteúdo da aba aberta. tabsId é o mesmo id passado às Tabs; tabId, a aba aberta. O painel
// entra na ordem do Tab (tabindex 0, como pede o padrão quando o começo do conteúdo não é
// focável); passe tabIndex={-1} se ele já começa por um campo ou botão.
export function TabPanel({ tabsId, tabId, className, children, tabIndex = 0, ...rest }) {
  return (
    <div
      {...rest}
      role="tabpanel"
      id={tabPanelId(tabsId, tabId)}
      aria-labelledby={tabButtonId(tabsId, tabId)}
      tabIndex={tabIndex}
      className={className}
    >
      {children}
    </div>
  )
}
