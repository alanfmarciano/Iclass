import { Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './context/AuthProvider'
import { PreviewNotice, RequireRole, SessionLoading } from './components/RouteGuards'
import { canAccessAdminPath, isFullAdmin } from './lib/adminPermissions'
import { lazyPage } from './lib/lazyPage'
import { PasswordChangeForm } from './components/PasswordChangeForm'
import { PageLoading } from './components/ui/PageLoading'
import LoginPage from './features/LoginPage'

// Telas e layouts sob demanda (H2-A, DES-06): cada um é um arquivo próprio do build, e o
// navegador só baixa o que abre. O login continua no pacote inicial (é a primeira tela).
// Tela nova entra aqui com lazyPage(() => import(...)). Layout cujo arquivo não chegou
// (servidor fora, Wi-Fi caída) espera na tela inteira (LayoutLoading); a tela dentro do
// layout espera no lugar da página, com o menu à vista.
const layoutOptions = { loading: LayoutLoading }
const AppShell = lazyPage(() => import('./components/layout/AppShell'), 'AppShell', layoutOptions)
const StudentShell = lazyPage(() => import('./features/student/StudentShell'), 'StudentShell', layoutOptions)
const StudentExamShell = lazyPage(() => import('./features/student/StudentExamShell'), 'StudentExamShell', layoutOptions)
// Instrutor
const DashboardPage = lazyPage(() => import('./features/admin/DashboardPage'))
const ProvasPage = lazyPage(() => import('./features/admin/ProvasPage'))
const MonitorPage = lazyPage(() => import('./features/admin/MonitorPage'))
const ResultadosPage = lazyPage(() => import('./features/admin/ResultadosPage'))
const CorrecaoPage = lazyPage(() => import('./features/admin/CorrecaoPage'))
// Tarefas (fase 3, C7 / P1-e): a lista e o formulário (nova e editar); C8 / P1-f: o
// detalhe com as entregas da turma e a correção.
const TarefasPage = lazyPage(() => import('./features/admin/TarefasPage'))
const TarefaForm = lazyPage(() => import('./features/admin/tarefas/TarefaForm'))
const TarefaDetalhePage = lazyPage(() => import('./features/admin/TarefaDetalhePage'))
const MateriaisPage = lazyPage(() => import('./features/admin/MateriaisPage'))
const ChamadaPage = lazyPage(() => import('./features/admin/ChamadaPage'))
const AvisosPage = lazyPage(() => import('./features/admin/AvisosPage'))
const CalendarioPage = lazyPage(() => import('./features/admin/CalendarioPage'))
const BibliotecaPage = lazyPage(() => import('./features/admin/BibliotecaPage'))
const EditorPage = lazyPage(() => import('./features/admin/EditorPage'))
const TurmasPage = lazyPage(() => import('./features/admin/TurmasPage'))
const AssistenteHorariosPage = lazyPage(() => import('./features/admin/AssistenteHorariosPage'))
const GruposPage = lazyPage(() => import('./features/admin/GruposPage'))
const AlunosPage = lazyPage(() => import('./features/admin/AlunosPage'))
const MatriculasPage = lazyPage(() => import('./features/admin/MatriculasPage'))
const AlunosGlobalPage = lazyPage(() => import('./features/admin/AlunosGlobalPage'))
const AlunoGlobalEditPage = lazyPage(() => import('./features/admin/AlunoGlobalEditPage'))
const AlunoDetailPage = lazyPage(() => import('./features/admin/AlunoDetailPage'))
const AdminsPage = lazyPage(() => import('./features/admin/AdminsPage'))
const AdminEditPage = lazyPage(() => import('./features/admin/AdminEditPage'))
const ForumPage = lazyPage(() => import('./features/admin/ForumPage'))
// Mensagens com os alunos (fase 3, C14 / P5-S7b; FUN-14): page.messages.
const MensagensPage = lazyPage(() => import('./features/admin/MensagensPage'))
// Central de relatórios (fase 3, B14 / P4-S10): reports.view.
const RelatoriosPage = lazyPage(() => import('./features/admin/RelatoriosPage'))
const IdentidadePage = lazyPage(() => import('./features/admin/IdentidadePage'))
const EscolasPage = lazyPage(() => import('./features/admin/EscolasPage'))
const EscolaEditPage = lazyPage(() => import('./features/admin/EscolaEditPage'))
const SistemaPage = lazyPage(() => import('./features/admin/SistemaPage'))
const AuditoriaPage = lazyPage(() => import('./features/admin/AuditoriaPage'))
const PrivacidadePage = lazyPage(() => import('./features/admin/PrivacidadePage'))
// Minha conta do instrutor (UXI-07): nome, senha e "Sair dos outros aparelhos".
const MinhaContaPage = lazyPage(() => import('./features/admin/MinhaContaPage'))
// Endereço da sala em tela cheia, fora do AppShell (H6a); a página traz a própria área
// de erro (AppErrorBoundary), para o pacote inicial não crescer.
const EnderecoSalaPage = lazyPage(() => import('./features/admin/EnderecoSalaPage'))
const CadastrosEncerradosPage = lazyPage(() => import('./features/admin/CadastrosEncerradosPage'))
// Públicas (sem login): Termos de Uso e Política de Privacidade (H8a-1).
const LegalDocumentPage = lazyPage(() => import('./features/LegalDocumentPage'))
// Pública (sem login): guia de instalação do certificado da conexão segura (H6c, OPS-08).
const CertificadoPage = lazyPage(() => import('./features/CertificadoPage'))
// Pública (sem login): validar o certificado de conclusão pelo código ou pelo QR
// (fase 3, B17 / P4-S12, FUN-07). /certificado é o guia da conexão segura (H6c).
const ValidarPage = lazyPage(() => import('./features/ValidarPage'))
// Ajuda (fase 3, A1 / P6-S9, OPS-13): /ajuda no painel e /ajuda/aluno pública (abre sem
// login: quem não consegue entrar é quem mais precisa dela).
const AjudaPage = lazyPage(() => import('./features/help/AjudaPage'))
const AjudaAlunoPage = lazyPage(() => import('./features/help/AjudaAlunoPage'))
// Pública (sem login), só funciona no computador do IClass: o primeiro acesso de uma
// instalação nova cria o administrador (fase 3, A20 / P6-S6, OPS-09).
const PrimeiroAcessoPage = lazyPage(() => import('./features/PrimeiroAcessoPage'))
// Licença de uso e avisos de terceiros (A21b): pública, com ou sem login.
const LicencasPage = lazyPage(() => import('./features/LicencasPage'))
// Assistente de primeiro uso (fase 3, A21 / P6-S7, UXI-04): tela cheia, fora do menu, só
// do administrador pleno; o painel leva para cá enquanto ele não foi concluído nem pulado.
const BemVindoPage = lazyPage(() => import('./features/admin/BemVindoPage'))
// Aluno
const InicioPage = lazyPage(() => import('./features/student/InicioPage'))
const ModulosPage = lazyPage(() => import('./features/student/ModulosPage'))
// Busca do aluno nas apostilas liberadas, na Biblioteca e nos avisos (fase 3, C16 / P5-S2; CRIT-07).
const BuscaPage = lazyPage(() => import('./features/student/BuscaPage'))
const ProvasStudentPage = lazyPage(() => import('./features/student/ProvasPage'))
// Atividades (tarefas com envio) do aluno (fase 3, C9 / P1-g; FUN-01).
const AtividadesPage = lazyPage(() => import('./features/student/AtividadesPage'))
const AtividadeDetalhePage = lazyPage(() => import('./features/student/AtividadeDetalhePage'))
const ExamRunner = lazyPage(() => import('./features/student/exam/ExamRunner'))
const CadernoPage = lazyPage(() => import('./features/student/CadernoPage'))
const DuvidasPage = lazyPage(() => import('./features/student/DuvidasPage'))
// Mensagens do aluno com os professores (fase 3, C14 / P5-S7b; FUN-14).
const MensagensStudentPage = lazyPage(() => import('./features/student/MensagensPage'))
const AvisosStudentPage = lazyPage(() => import('./features/student/AvisosPage'))
const CalendarioStudentPage = lazyPage(() => import('./features/student/CalendarioPage'))
const BibliotecaStudentPage = lazyPage(() => import('./features/student/BibliotecaPage'))
const ContaStudentPage = lazyPage(() => import('./features/student/ContaPage'))
const MeusDadosStudentPage = lazyPage(() => import('./features/student/MeusDadosPage'))
// Frequência do aluno por disciplina, com os dias de falta (fase 3, B18 / P4-S13; FUN-17).
const FrequenciaStudentPage = lazyPage(() => import('./features/student/FrequenciaPage'))

function RequireAdminPath({ path, children }) {
  const { auth } = useAuth()
  if (!canAccessAdminPath(auth, path)) {
    return <Navigate to="/" replace state={{ accessDenied: true, deniedPath: path }} />
  }
  return children
}

// Só o administrador pleno (Auditoria, Privacidade, Cadastros encerrados). Antes era
// "não é professor", e a Secretaria e a Coordenação passariam (contrato C2 do P4).
function RequireAdministrator({ children }) {
  const { auth } = useAuth()
  return isFullAdmin(auth) ? children : <Navigate to="/" replace />
}

function LayoutLoading() {
  return (
    <div className="min-h-screen grid place-items-center bg-bg text-text">
      <PageLoading />
    </div>
  )
}

export default function App() {
  const { auth, authReady, maintenance, setAuth } = useAuth()
  if (!authReady) return <SessionLoading />
  if (auth.role === 'student' && maintenance?.enabled) return <MaintenanceScreen message={maintenance.message} />
  if (auth.role === 'admin' && auth.mustChangePassword) return <PasswordChangeScreen reason={auth.passwordChangeReason} onChanged={() => setAuth((current) => ({ ...current, mustChangePassword: false, passwordChangeReason: null }))} />
  // O layout (painel do instrutor, portal do aluno ou prova) chega sob demanda: até lá,
  // a mesma tela de "Validando sessão...". As telas dentro do layout têm o próprio
  // "Carregando..." (PageLoading), com o menu à vista.
  return (
    <Suspense fallback={<SessionLoading />}>
      <PreviewNotice />
      <Routes>
      <Route path="/login" element={auth.role ? <Navigate to={auth.role === 'admin' ? '/' : '/aluno'} replace /> : <LoginPage />} />

      {/* Instrutor */}
      <Route element={<RequireRole role="admin"><AppShell /></RequireRole>}>
        <Route index element={<RequireAdminPath path="/"><DashboardPage /></RequireAdminPath>} />
        <Route path="provas" element={<RequireAdminPath path="/provas"><ProvasPage /></RequireAdminPath>} />
        <Route path="monitor" element={<RequireAdminPath path="/monitor"><MonitorPage /></RequireAdminPath>} />
        <Route path="tarefas" element={<RequireAdminPath path="/tarefas"><TarefasPage /></RequireAdminPath>} />
        <Route path="tarefas/nova" element={<RequireAdminPath path="/tarefas"><TarefaForm /></RequireAdminPath>} />
        <Route path="tarefas/:id" element={<RequireAdminPath path="/tarefas"><TarefaDetalhePage /></RequireAdminPath>} />
        <Route path="tarefas/:id/editar" element={<RequireAdminPath path="/tarefas"><TarefaForm /></RequireAdminPath>} />
        <Route path="resultados" element={<RequireAdminPath path="/resultados"><ResultadosPage /></RequireAdminPath>} />
        <Route path="resultados/correcao" element={<RequireAdminPath path="/resultados"><CorrecaoPage /></RequireAdminPath>} />
        <Route path="resultados/aluno/:studentId" element={<RequireAdminPath path="/resultados"><ResultadosPage /></RequireAdminPath>} />
        <Route path="resultados/aluno/:studentId/prova/:submissionId" element={<RequireAdminPath path="/resultados"><ResultadosPage /></RequireAdminPath>} />
        <Route path="materiais" element={<RequireAdminPath path="/materiais"><MateriaisPage /></RequireAdminPath>} />
        <Route path="chamada" element={<RequireAdminPath path="/chamada"><ChamadaPage /></RequireAdminPath>} />
        <Route path="avisos" element={<RequireAdminPath path="/avisos"><AvisosPage /></RequireAdminPath>} />
        <Route path="calendario" element={<RequireAdminPath path="/calendario"><CalendarioPage /></RequireAdminPath>} />
        <Route path="editor" element={<RequireAdminPath path="/editor"><EditorPage /></RequireAdminPath>} />
        <Route path="biblioteca" element={<RequireAdminPath path="/biblioteca"><BibliotecaPage /></RequireAdminPath>} />
        <Route path="turmas" element={<RequireAdminPath path="/turmas"><TurmasPage /></RequireAdminPath>} />
        <Route path="turmas/:courseId/:className/assistente" element={<RequireAdminPath path="/turmas"><AssistenteHorariosPage /></RequireAdminPath>} />
        {/* Grupos da turma (fase 3, P5-S4): a permissão é a da tela Alunos (page.students). */}
        <Route path="turmas/:courseId/:className/grupos" element={<RequireAdminPath path="/alunos"><GruposPage /></RequireAdminPath>} />
        <Route path="alunos" element={<RequireAdminPath path="/alunos"><AlunosPage /></RequireAdminPath>} />
        {/* Aprovar matrícula: enrollments.approve (administrador e Secretaria). */}
        <Route path="matriculas" element={<RequireAdminPath path="/matriculas"><MatriculasPage /></RequireAdminPath>} />
        <Route path="diretorio" element={<RequireAdminPath path="/diretorio"><AlunosGlobalPage /></RequireAdminPath>} />
        <Route path="diretorio/:id" element={<RequireAdminPath path="/diretorio"><AlunoGlobalEditPage /></RequireAdminPath>} />
        <Route path="alunos/:id" element={<RequireAdminPath path="/alunos"><AlunoDetailPage /></RequireAdminPath>} />
        <Route path="admins" element={<RequireAdminPath path="/admins"><AdminsPage /></RequireAdminPath>} />
        <Route path="admins/:email" element={<RequireAdminPath path="/admins"><AdminEditPage /></RequireAdminPath>} />
        <Route path="forum" element={<RequireAdminPath path="/forum"><ForumPage /></RequireAdminPath>} />
        <Route path="mensagens" element={<RequireAdminPath path="/mensagens"><MensagensPage /></RequireAdminPath>} />
        <Route path="relatorios" element={<RequireAdminPath path="/relatorios"><RelatoriosPage /></RequireAdminPath>} />
        <Route path="escolas" element={<RequireAdminPath path="/escolas"><EscolasPage /></RequireAdminPath>} />
        <Route path="escolas/:id" element={<RequireAdminPath path="/escolas"><EscolaEditPage /></RequireAdminPath>} />
        <Route path="identidade" element={<RequireAdminPath path="/identidade"><IdentidadePage /></RequireAdminPath>} />
        <Route path="sistema" element={<RequireAdminPath path="/sistema"><SistemaPage /></RequireAdminPath>} />
        <Route path="minha-conta" element={<RequireAdminPath path="/minha-conta"><MinhaContaPage /></RequireAdminPath>} />
        <Route path="auditoria" element={<RequireAdministrator><RequireAdminPath path="/auditoria"><AuditoriaPage /></RequireAdminPath></RequireAdministrator>} />
        <Route path="lgpd" element={<RequireAdministrator><RequireAdminPath path="/lgpd"><PrivacidadePage /></RequireAdminPath></RequireAdministrator>} />
        <Route path="encerrados" element={<RequireAdministrator><RequireAdminPath path="/encerrados"><CadastrosEncerradosPage /></RequireAdminPath></RequireAdministrator>} />
        {/* Ajuda do painel: toda conta do painel vê (sem permissão própria). */}
        <Route path="ajuda" element={<AjudaPage />} />
      </Route>

      {/* Assistente de primeiro uso (A21): tela cheia, sem o menu do painel. */}
      <Route path="/bem-vindo" element={<RequireRole role="admin"><RequireAdministrator><BemVindoPage /></RequireAdministrator></RequireRole>} />

      {/* Endereço da sala para projetar no quadro (H6a): tela cheia, sem o menu do painel. */}
      <Route path="/endereco" element={<RequireRole role="admin"><RequireAdminPath path="/endereco"><EnderecoSalaPage /></RequireAdminPath></RequireRole>} />

      {/* Aluno */}
      {/* Prova online em layout próprio, sem o menu, o sino e os links do portal (AVA-12). */}
      <Route path="/aluno/prova/:examKey" element={<RequireRole role="student"><StudentExamShell /></RequireRole>}>
        <Route index element={<ExamRunner />} />
      </Route>
      <Route path="/aluno" element={<RequireRole role="student"><StudentShell /></RequireRole>}>
        <Route index element={<InicioPage />} />
        <Route path="modulos" element={<ModulosPage />} />
        <Route path="busca" element={<BuscaPage />} />
        <Route path="provas" element={<ProvasStudentPage />} />
        <Route path="atividades" element={<AtividadesPage />} />
        <Route path="atividades/:id" element={<AtividadeDetalhePage />} />
        <Route path="caderno" element={<CadernoPage />} />
        <Route path="duvidas" element={<DuvidasPage />} />
        <Route path="mensagens" element={<MensagensStudentPage />} />
        <Route path="avisos" element={<AvisosStudentPage />} />
        <Route path="calendario" element={<CalendarioStudentPage />} />
        <Route path="biblioteca" element={<BibliotecaStudentPage />} />
        <Route path="conta" element={<ContaStudentPage />} />
        <Route path="meus-dados" element={<MeusDadosStudentPage />} />
        <Route path="frequencia" element={<FrequenciaStudentPage />} />
      </Route>

      {/* Termos e Privacidade: abertos a qualquer um, com ou sem login (H8a-1). */}
      <Route path="/termos" element={<LegalDocumentPage kind="termos" />} />
      <Route path="/privacidade" element={<LegalDocumentPage kind="privacidade" />} />
      {/* Guia do certificado: aberto a qualquer um, em http e em https (H6c). */}
      <Route path="/certificado" element={<CertificadoPage />} />
      {/* Validar certificado de conclusão: aberto a qualquer um, com ou sem login (o QR do papel). */}
      <Route path="/validar" element={<ValidarPage />} />
      <Route path="/validar/:codigo" element={<ValidarPage />} />
      {/* Ajuda do aluno: aberta a qualquer um, com ou sem login (link "Problemas para entrar?"). */}
      <Route path="/ajuda/aluno" element={<AjudaAlunoPage />} />
      <Route path="/primeiro-acesso" element={<PrimeiroAcessoPage />} />
      {/* Licenças do IClass (A21b): abertas a qualquer um, com ou sem login. */}
      <Route path="/licencas" element={<LicencasPage />} />

        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </Suspense>
  )
}

function MaintenanceScreen({ message }) {
  return (
    <main className="min-h-screen grid place-items-center bg-bg p-6 text-text">
      <div className="max-w-md rounded-xl border border-border bg-surface p-8 text-center shadow-lg" role="status">
        <h1 className="text-xl font-bold">Sistema em manutenção</h1>
        <p className="mt-3 text-sm text-muted">{message || 'Tente novamente em alguns instantes.'}</p>
      </div>
    </main>
  )
}

// Troca obrigatória do instrutor (senha temporária do launcher, conta criada pelo
// administrador ou senha fraca, H5a): o mesmo formulário do aluno, com o mínimo de 10
// caracteres. A senha atual é pedida na conta criada pelo administrador e na senha fraca
// (o servidor também pede, com 400 currentPasswordRequired, e o campo aparece).
const ADMIN_PASSWORD_INTRO = {
  created: 'A sua conta foi criada com uma senha definida pelo administrador. Antes de acessar o painel, escolha uma senha só sua.',
  reset: 'O administrador redefiniu a sua senha. Antes de acessar o painel, escolha uma senha só sua.',
  weak: 'A sua senha é fácil de adivinhar. Antes de acessar o painel, escolha uma senha nova.',
}
function PasswordChangeScreen({ reason, onChanged }) {
  // Senha redefinida pelo administrador (UXI-07): a temporária é a senha atual.
  const askCurrent = reason === 'created' || reason === 'weak' || reason === 'reset'
  return (
    <main className="min-h-screen grid place-items-center bg-bg p-6 text-text">
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-6 shadow-lg space-y-4">
        <div>
          <h1 className="text-xl font-bold">{reason === 'weak' ? 'Troque a sua senha' : 'Troque a senha temporária'}</h1>
          <p className="mt-1 text-sm text-muted">{ADMIN_PASSWORD_INTRO[reason] || 'Esta etapa é obrigatória antes de acessar o painel.'}</p>
        </div>
        <PasswordChangeForm
          kind="instructor"
          endpoint="/api/admin/change-password"
          askCurrent={askCurrent}
          currentLabel={reason === 'created' ? 'Senha recebida' : reason === 'reset' ? 'Senha temporária' : 'Senha atual'}
          onChanged={onChanged}
        />
      </div>
    </main>
  )
}
