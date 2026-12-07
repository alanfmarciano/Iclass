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

// Nome da linha para os botões dela (DataTable): o nome da escola.
export function schoolRowLabel(school) {
  return typeof school?.name === 'string' ? school.name.trim() : ''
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
        <DataTable columns={columns} rows={(schools || []).map((s, i) => ({ id: s.id || i, ...s }))}
          searchKeys={['name']} rowActions={(r) => open(r.id)} onRowClick={(r) => open(r.id)}
          getRowLabel={schoolRowLabel}
          emptyTitle="Nenhuma escola" emptyDesc="Crie a primeira instituição." />
      </PageState>
    </PageContainer>
  )
}
