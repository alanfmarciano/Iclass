import { describe, expect, it } from 'vitest'
import { studentPasswordsDocument, studentPasswordsHtml } from './studentPasswordsPrint'

// Tiras de senha da importação de alunos (fase 3, C20 / P4-S6: FUN-08, UXI-18).
const CRIADOS = [
  { n: 2, nome: 'Ana', nomeCompleto: 'Ana Souza', login: 'ana@x.local', turma: '1DES', senhaTemporaria: 'Xy7#kP2m' },
  { n: 3, nome: 'Bia <b>', nomeCompleto: 'Bia <script>alert(1)</script>', login: '2025002', semEmail: true, turma: '1DES', senhaTemporaria: 'a&b<c>' },
]

describe('[UC-IMPORT-001] senhas impressas da importação', () => {
  it('uma tira por aluno, com o login (e-mail ou matrícula) e a senha', () => {
    const html = studentPasswordsHtml(CRIADOS, { curso: 'Desenvolvimento', turma: '1DES', escola: { nome: 'Colégio Aurora' }, displayName: 'Aurora' })
    expect(html.match(/class="tira"/g)).toHaveLength(2)
    expect(html).toContain('Senhas de acesso dos alunos')
    expect(html).toContain('Desenvolvimento · Turma 1DES · 2 alunos')
    expect(html).toContain('<dt>E-mail</dt><dd>ana@x.local</dd>')
    expect(html).toContain('<dt>Matrícula</dt><dd>2025002</dd>')
    expect(html).toContain('Xy7#kP2m')
    expect(html).toMatch(/Gerado por Aurora em \d{2}\/\d{2}\/\d{4}/)
  })

  it('escapa nome e senha vindos da planilha', () => {
    const html = studentPasswordsHtml(CRIADOS, {})
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('Bia &lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('Bia &lt;b&gt;')
    expect(html).toContain('a&amp;b&lt;c&gt;')
  })

  it('uma tira só: "1 aluno"; lista vazia não quebra', () => {
    expect(studentPasswordsDocument([CRIADOS[0]], { curso: 'X' }).subtitulo).toBe('X · 1 aluno')
    expect(studentPasswordsDocument(null).subtitulo).toBe('0 alunos')
  })
})
