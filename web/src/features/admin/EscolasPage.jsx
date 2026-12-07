import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building2, Plus } from 'lucide-react'
import { DataTable } from '../../components/ui/Table'
import { Button } from '../../components/ui/Button'
import { PageState } from '../../components/ui/PageState'
import { PageHeader } from '../../components/ui/PageHeader'
import { useApi } from '../../hooks/useApi'
import { PageContainer } from '../../components/layout/PageContainer'
import { pageTitleFor } from '../../components/layout/adminNav'
import { normalizeSearch } from '../../lib/textSearch'

// Nome da linha de uma escola para os botões dela (DataTable getRowLabel): o nome da escola,
// sem os espaços das pontas; escola sem nome fica com a posição ("Ações da linha N").
// O servidor aceita duas escolas com o mesmo nome. Aí (comparando pela regra da busca,
// normalizeSearch: sem acento nem maiúscula) o nome leva junto a cidade/UF, quando ela
// separa a escola das outras de mesmo nome, ou a ordem do cadastro ("IClass (2 de 2)"),
// para o leitor de tela não ler dois "Ações de IClass" iguais. A ordem é a da lista que veio
// do servidor e acompanha a escola mesmo com a tabela ordenada por outra coluna.
export function schoolRowLabeler(schools) {
  const nameOf = (school) => (typeof school?.name === 'string' ? school.name.trim() : '')
  const cityOf = (school) => (typeof school?.info?.cityState === 'string' ? school.info.cityState.trim() : '')
  // A escola é achada pelo id (ou, sem id, pelo próprio objeto da linha).
  const keyOf = (school) => (school?.id !== undefined && school?.id !== null && school?.id !== '' ? `id:${school.id}` : school)
  const sameName = new Map()
  for (const school of Array.isArray(schools) ? schools : []) {
    const key = normalizeSearch(nameOf(school))
    if (!key) continue
    if (!sameName.has(key)) sameName.set(key, [])
    sameName.get(key).push(school)
  }
  const labels = new Map()
  for (const group of sameName.values()) {
    if (group.length < 2) continue
    const cities = new Map()
    for (const school of group) {
      const city = normalizeSearch(cityOf(school))
      if (city) cities.set(city, (cities.get(city) || 0) + 1)
    }
    group.forEach((school, index) => {
      const city = cityOf(school)
      const detail = city && cities.get(normalizeSearch(city)) === 1 ? city : `${index + 1} de ${group.length}`
      labels.set(keyOf(school), `${nameOf(school)} (${detail})`)
    })
  }
  return (school) => (nameOf(school) ? labels.get(keyOf(school)) || nameOf(school) : '')
}

export default function EscolasPage() {
  const nav = useNavigate()
  const { data: schools, loading, error, refetch } = useApi('/api/admin/schools')
  const { data: courses } = useApi('/api/courses')

  const countByCourse = useMemo(() => {
    const m = {}
    ;(courses || []).forEach((c) => { if (!c.deleted) m[c.schoolId] = (m[c.schoolId] || 0) + 1 })
    return m
  }, [courses])

  const open = (schoolId) => nav('/escolas/' + encodeURIComponent(schoolId))
  const rows = useMemo(() => (schools || []).map((s, i) => ({ id: s.id || i, ...s })), [schools])
  // Nome de cada linha para os botões dela (fase 4, B8; ACS-21): "Ações de Escola Alfa".
  const rowLabel = useMemo(() => schoolRowLabeler(rows), [rows])

  const columns = [
    { key: 'name', label: 'Escola', render: (r) => (
      <div className="flex items-center gap-2">
        <span className="w-7 h-7 rounded-md bg-primary-soft text-primary grid place-items-center"><Building2 size={15} /></span>
        <span className="text-text">{r.name}</span>
      </div>) },
    { key: 'city', label: 'Cidade/UF', render: (r) => <span className="text-muted">{r.info?.cityState || '—'}</span> },
    { key: 'courses', label: 'Cursos', render: (r) => <span className="text-muted">{countByCourse[r.id] || 0}</span> },
  ]

  return (
    <PageContainer size="padrao" className="space-y-6">
      {/* O nome do menu é o h1 (fase 4, B2; UXI-13): antes "Escolas / Instituições". */}
      <PageHeader title={pageTitleFor('/escolas')} subtitle="Dados institucionais. A identidade visual de cada uma é editada em Identidade visual.">
        <Button icon={Plus} onClick={() => nav('/escolas/novo')}>Nova escola</Button>
      </PageHeader>
      <PageState loading={loading} error={error} onRetry={refetch}>
        {/* getRowLabel (fase 4, B8; ACS-21): "Ações de <escola>" e "Abrir <escola>" no lugar
            de "Ações da linha N"; escola sem nome fica com a posição. */}
        <DataTable columns={columns} rows={rows}
          searchKeys={['name']} rowActions={(r) => open(r.id)} onRowClick={(r) => open(r.id)}
          getRowLabel={rowLabel}
          emptyTitle="Nenhuma escola" emptyDesc="Crie a primeira instituição." />
      </PageState>
    </PageContainer>
  )
}
