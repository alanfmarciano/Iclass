import { describe, expect, it } from 'vitest'
import { HELP_DOCS, anchorFromHash, loadHelpDoc, parseHelpDocument, slugify, stripComments, visibleSections } from './helpDocs'
import { helpMarkdownToHtml } from './HelpArticle'
import instrutor from './conteudo/instrutor.md?raw'
import aluno from './conteudo/aluno.md?raw'
import instalacao from './conteudo/instalacao-e-rede.md?raw'
import perguntas from './conteudo/perguntas-frequentes.md?raw'
import problemas from './conteudo/problemas.md?raw'
import { SERVER_OUTAGE_MAX_MINUTES } from '../admin/serverOutage'
import { nameStateText } from '../admin/sistema/NomeNaRedeSection'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Ajuda (fase 3, A1 / P6-S9: OPS-13): os cinco textos da D20, os temas com âncora estável
// e a regra de "tema sem texto não aparece".
describe('[UC-AJUDA-001] textos da ajuda', () => {
  it('são os cinco da D20 mais as Novidades, cada um carregado sob demanda', async () => {
    expect(HELP_DOCS.map((doc) => doc.id)).toEqual(['instrutor', 'aluno', 'instalacao-e-rede', 'perguntas-frequentes', 'problemas', 'novidades'])
    for (const entry of HELP_DOCS) {
      const doc = await loadHelpDoc(entry.id)
      expect(doc.titulo, entry.id).toBeTruthy()
      expect(doc.secoes.length, entry.id).toBeGreaterThan(0)
    }
    await expect(loadHelpDoc('nao-existe')).rejects.toThrow('Este assunto da ajuda não existe.')
  })

  it('o manual do professor tem o título e a âncora de cada tema da fase 3 e das telas com o botão "?", na ordem do menu', () => {
    const ids = parseHelpDocument(instrutor).secoes.map((section) => section.id)
    const expected = ['primeiros-passos', 'dashboard', 'provas', 'banco-de-questoes', 'monitor', 'tarefas', 'resultados', 'correcao', 'materiais', 'grupos', 'chamada', 'diario', 'calendario', 'mensagens', 'responsaveis', 'relatorios', 'turmas', 'periodo-letivo', 'certificados', 'importar-alunos', 'contas', 'minha-conta', 'sistema']
    expected.forEach((id) => expect(ids, id).toContain(id))
    // Na ordem do menu: Provas antes do Monitor, Chamada antes de Mensagens, Sistema perto do fim.
    const order = expected.map((id) => ids.indexOf(id))
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('[UC-PROVA-005] corrigir o gabarito: a aplicação preparada se prepara de novo por "Preparar e abrir monitor", não pelo "Aplicar online" da preparação', () => {
    const provas = parseHelpDocument(instrutor).secoes.find((section) => section.id === 'provas')
    const paragraph = provas.corpo.split('\n').find((line) => line.startsWith('**Corrigir o gabarito depois da prova.**'))
    expect(paragraph).toBeTruthy()
    // O "Aplicar online" da preparação reaplica o gabarito guardado nela (o errado).
    expect(paragraph).toContain('prepare de novo por **Preparar e abrir monitor**')
    expect(paragraph).not.toContain('prepare de novo pelo **Aplicar online**')
    // A preparação é de cada turma: a aplicação de outra turma nunca é contada pela prévia.
    expect(paragraph).not.toContain('outra turma, por exemplo')
  })

  it('[UC-PRESENCA-005] Calendário: o dia da instituição altera o administrador ou quem gerencia as turmas, como no servidor e na tela', () => {
    const calendario = parseHelpDocument(instrutor).secoes.find((section) => section.id === 'calendario')
    // Antes dizia "só o administrador altera"; o servidor (canManageInstitution) deixa também classes.manage.
    expect(calendario.corpo).not.toContain('só o administrador altera')
    expect(calendario.corpo).toContain('O dia que vale para toda a instituição só o administrador ou quem gerencia as turmas altera.')
  })

  it('a ajuda do aluno começa pelos temas de quem não consegue entrar e tem os temas do portal', () => {
    const doc = parseHelpDocument(aluno)
    const ids = doc.secoes.map((section) => section.id)
    expect(ids.slice(0, 4)).toEqual(['endereco', 'esqueci-a-senha', 'troca-de-senha', 'prova-e-conexao'])
    ;['atividades', 'mensagens', 'busca', 'frequencia', 'certificados', 'provas'].forEach((id) => expect(ids).toContain(id))
    const visible = visibleSections(doc).map((section) => section.id)
    expect(visible).toEqual(expect.arrayContaining(['endereco', 'esqueci-a-senha', 'troca-de-senha', 'prova-e-conexao', 'conexao-segura']))
    // Atividades ganhou texto na fase 3 C9, Mensagens no C14, Busca no C16 e o resto do
    // portal (Início, Módulos, Biblioteca, Dúvidas e Meus dados) no A22.
    ;['atividades', 'mensagens', 'busca', 'inicio', 'modulos', 'biblioteca', 'duvidas', 'meus-dados'].forEach((id) => expect(visible, id).toContain(id))
  })

  // F0 da fase 4: o Caderno salva sozinho desde o AG4 (UXA-18), com "Salvar agora" e o aviso
  // ao sair, mas a ajuda ainda mandava tocar em **Salvar**, um botão que não existe mais.
  it('[UC-CADERNO-003] Caderno: a ajuda diz que o texto se salva sozinho e usa os nomes dos botões da tela', () => {
    const caderno = parseHelpDocument(aluno).secoes.find((section) => section.id === 'caderno')
    const pagina = readFileSync(join(__dirname, '../student/CadernoPage.jsx'), 'utf8')
    const unidade = readFileSync(join(__dirname, '../student/leitor/NotaDaUnidade.jsx'), 'utf8')
    const dialogo = readFileSync(join(__dirname, '../../components/ui/UnsavedChangesDialog.jsx'), 'utf8')
    expect(pagina).toContain('>Salvar agora</Button>')
    expect(unidade).toContain('title="Caderno desta unidade"')
    expect(caderno.corpo).toContain('**Salvar agora**')
    expect(caderno.corpo).toContain('se salva sozinho')
    expect(caderno.corpo).toContain('**Caderno desta unidade**, que também se salva sozinho')
    expect(caderno.corpo).not.toMatch(/toca em \*\*Salvar\*\*/)
    for (const escolha of ['Salvar e sair', 'Sair sem salvar', 'Continuar aqui']) {
      expect(dialogo).toContain(`'${escolha}'`)
      expect(caderno.corpo).toContain(`**${escolha}**`)
    }
  })

  // Manual completo (fase 3, A22 / P6-S9b: OPS-13). Os temas das telas que já existiam e
  // não tinham dono escrevendo na fase 3 ganham texto; os de outro grupo ficam com ele.
  it('[UC-AJUDA-003] o manual do professor tem texto em cada tela que já existia', () => {
    const visible = visibleSections(parseHelpDocument(instrutor)).map((section) => section.id)
    ;['primeiros-passos', 'dashboard', 'endereco-da-sala', 'matriculas', 'provas', 'banco-de-questoes', 'monitor', 'tarefas', 'resultados', 'correcao', 'materiais', 'editor', 'biblioteca',
      'alunos', 'grupos', 'ver-como-aluno', 'chamada', 'avisos', 'calendario', 'forum', 'mensagens', 'turmas', 'periodo-letivo', 'cadastros-encerrados', 'escolas', 'identidade', 'contas',
      'minha-conta', 'sistema', 'auditoria', 'privacidade'].forEach((id) => expect(visible, id).toContain(id))
  })

  it('[UC-AJUDA-003] guia de instalação, perguntas frequentes e problemas: todos os temas com texto, sem tema guardado vazio', () => {
    for (const [name, text] of [['instalacao-e-rede', instalacao], ['perguntas-frequentes', perguntas], ['problemas', problemas]]) {
      const doc = parseHelpDocument(text)
      expect(doc.secoes.length, name).toBeGreaterThan(2)
      doc.secoes.forEach((section) => expect(section.corpo, `${name}#${section.id}`).not.toBe(''))
    }
    const ids = parseHelpDocument(instalacao).secoes.map((section) => section.id)
    expect(ids).toEqual(['como-funciona', 'requisitos', 'rede-e-firewall', 'instalar', 'menu', 'nome-na-rede', 'conexao-segura', 'atualizar', 'backup', 'pasta-antiga'])
  })

  it('[UC-AJUDA-003] o nome fixo na rede (iclass.local) está no guia, no manual e na ajuda do aluno, sempre com a porta e com o QR code como caminho certo', () => {
    const section = (text, id) => parseHelpDocument(text).secoes.find((item) => item.id === id)?.corpo || ''
    const nome = section(instalacao, 'nome-na-rede')
    expect(nome).toContain('`http://iclass.local:3000`')
    expect(nome).toContain('UDP 5353')
    expect(nome).toContain('Nem todo celular reconhece o nome')
    expect(section(instalacao, 'rede-e-firewall')).toContain('**porta UDP 5353**')
    expect(section(instrutor, 'endereco-da-sala')).toContain('`http://iclass.local:3000`')
    expect(section(instrutor, 'sistema')).toContain('**Anunciar o nome na rede (mDNS)**')
    const endereco = section(aluno, 'endereco')
    expect(endereco).toContain('`http://iclass.local:3000`')
    expect(endereco).toContain('QR code')
    expect(section(problemas, 'nome-nao-abre')).toContain('UDP 5353')
    // O aluno sem e-mail pede a senha pela matrícula (P4-S3).
    expect(section(aluno, 'esqueci-a-senha')).toContain('matrícula')
  })

  it('lê título, abertura e temas; tema sem texto (só comentário) fica escondido; ## dentro de código não abre tema', () => {
    const doc = parseHelpDocument([
      '# Manual',
      'Abertura.',
      '<!-- recado para quem escreve -->',
      '## Provas {#provas}',
      'Texto das provas.',
      '```',
      '## isto é código',
      '```',
      '### Detalhe',
      '## Tarefas {#tarefas}',
      '<!-- P1 escreve aqui -->',
      '## Não publicado',
      '- item',
      '## Provas {#provas}',
      'Repetida.',
    ].join('\r\n'))
    expect(doc.titulo).toBe('Manual')
    expect(doc.intro).toBe('Abertura.')
    expect(doc.secoes.map((section) => [section.id, section.titulo])).toEqual([
      ['provas', 'Provas'], ['tarefas', 'Tarefas'], ['nao-publicado', 'Não publicado'], ['provas-2', 'Provas'],
    ])
    expect(doc.secoes[0].corpo).toContain('## isto é código')
    expect(doc.secoes[0].corpo).toContain('### Detalhe')
    expect(doc.secoes[1].corpo).toBe('')
    expect(visibleSections(doc).map((section) => section.id)).toEqual(['provas', 'nao-publicado', 'provas-2'])
    expect(slugify('3.0.0 · 18/11/2026')).toBe('3-0-0-18-11-2026')
    expect(stripComments('a<!-- x\ny -->b')).toBe('ab')
  })

  it('o Markdown da ajuda sai limpo (sem script nem on*) e com os títulos descendo de nível', () => {
    const html = helpMarkdownToHtml('### Título\n\n<script>alert(1)</script><img src="x" onerror="alert(1)">\n\n[Sistema](/sistema)', 1)
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).toContain('<h4')
    expect(html).toContain('href="/sistema"')
  })
})

// O preflight do Tailwind tira o marcador de toda lista. O texto renderizado (.prose-iclass:
// Ajuda, apostilas, instruções) precisa dele de volta: o manual manda o leitor a "o passo 4
// de Instalar", e sem o número na tela o passo não se acha (A22 ajuste 1).
describe('[UC-AJUDA-003] listas do texto renderizado', () => {
  // Lido do disco: o Vitest entrega CSS importado vazio.
  const indexCss = readFileSync(join(__dirname, '../../index.css'), 'utf8')
  const rule = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // Todas as regras com o seletor sozinho ou numa lista (".a ul,.a ol { ... }").
    return [...indexCss.matchAll(new RegExp(`(^|[},\\s])${escaped}\\s*(,[^{]*)?\\{([^}]*)\\}`, 'gm'))].map((match) => match[3]).join(';')
  }
  it('lista numerada sai com número e lista com marcador sai com marcador', () => {
    expect(rule('.prose-iclass ol')).toMatch(/list-style(-type)?:\s*decimal/)
    expect(rule('.prose-iclass ul')).toMatch(/list-style(-type)?:\s*disc/)
  })
  it('o guia de instalação cita passos pelo número, e os passos estão numerados no Markdown', () => {
    const corpo = parseHelpDocument(instalacao).secoes.find((section) => section.id === 'instalar').corpo
    const html = helpMarkdownToHtml(corpo, 1)
    expect(html).toMatch(/<ol[^>]*>/)
    expect((html.match(/<li>/g) || []).length).toBeGreaterThanOrEqual(7)
  })
})

// A22 ajuste 2: o texto da ajuda segue o que o servidor faz de verdade (lido do código).
describe('[UC-AJUDA-003] a ajuda diz o que o IClass faz quando o computador desliga, troca de computador e o nome na rede', () => {
  const section = (text, id) => parseHelpDocument(text).secoes.find((item) => item.id === id)?.corpo || ''
  const backend = (file) => readFileSync(join(__dirname, '../../../../backend/utils', file), 'utf8')
  const minutes = (file, name) => {
    const match = backend(file).match(new RegExp(`const ${name} = (\\d+) \\* 60 \\* 1000`))
    expect(match, `${file} ${name}`).toBeTruthy()
    return Number(match[1])
  }
  const maxCompensation = minutes('serverLifecycle.js', 'OUTAGE_MAX_COMPENSATION_MS')
  const resumeMax = minutes('sessionConfig.js', 'SESSION_RESUME_MAX_DOWNTIME_MS')

  it('o tempo parado só volta sozinho até o limite do servidor; acima dele o professor decide, e com mais de 60 min todos entram de novo', () => {
    expect(SERVER_OUTAGE_MAX_MINUTES).toBe(maxCompensation)
    const textos = [['aluno#prova-e-conexao', section(aluno, 'prova-e-conexao')], ['faq#prova-sem-rede', section(perguntas, 'prova-sem-rede')], ['instrutor#monitor', section(instrutor, 'monitor')]]
    for (const [name, corpo] of textos) {
      // Antes: "o tempo que ficou parado (até 15 minutos) é devolvido: você não perde tempo de
      // prova", como se uma parada maior devolvesse 15 min (não devolve nada).
      expect(corpo, name).not.toMatch(/\(até \d+ minutos\) é devolvido/)
      expect(corpo, name).not.toContain('você não perde tempo de prova')
      expect(corpo, name).not.toContain('ninguém volta para a tela de entrada')
      expect(corpo, name).toContain(`em até ${maxCompensation} minutos`)
      expect(corpo, name).toMatch(/não volta sozinho/)
    }
    expect(section(perguntas, 'prova-sem-rede')).toContain(`mais de ${resumeMax} minutos desligado, todos entram de novo`)
    expect(section(instrutor, 'monitor')).toContain(`mais de ${resumeMax} minutos fora do ar, todos entram de novo`)
    expect(resumeMax).toBe(60)
    expect(section(aluno, 'prova-e-conexao')).toContain('mais de uma hora, entre de novo com a sua senha')
  })

  it('os dois manuais dizem a mesma coisa da troca de IP: com dados móveis o celular não chega ao IClass', () => {
    const monitor = section(instrutor, 'monitor')
    expect(monitor).not.toMatch(/Wi-Fi para os dados/)
    expect(monitor).toContain('Com os dados móveis o celular não chega ao IClass')
    expect(section(aluno, 'prova-e-conexao')).toContain('com os dados móveis o celular não chega ao IClass')
    // A Ajuda > Novidades (CHANGELOG) diz o mesmo (junção J3, contrato C4 do P6).
    const changelog = readFileSync(join(__dirname, '../../../../CHANGELOG.md'), 'utf8')
    expect(changelog).not.toMatch(/Wi-Fi para os dados/)
    expect(changelog).toContain('Com os dados móveis o celular não chega ao IClass')
  })

  // Fase 4, C2: "Tempo", "Msg" e "Aviso turma" viraram "Ajustar tempo" e "Enviar mensagem"
  // (no menu da linha do aluno) e "Aviso à turma" (na barra); o parágrafo segue junto.
  it('os avisos prontos de Enviar mensagem e Aviso à turma ficam junto do Ajustar tempo, fora do computador desligado; o backup atrasado aponta o Dashboard', () => {
    const monitor = section(instrutor, 'monitor')
    const desligado = monitor.split('\n\n').find((paragraph) => paragraph.startsWith('**Computador do IClass desligado'))
    expect(desligado).toBeTruthy()
    expect(desligado).not.toContain('**Aviso à turma**')
    expect(monitor.split('\n\n').find((paragraph) => paragraph.startsWith('Em **Ajustar tempo**'))).toContain('Em **Enviar mensagem** e **Aviso à turma** há avisos prontos')
    expect(section(problemas, 'backup-falhou')).toContain('No **Dashboard**, o **Precisa de você**')
  })

  it('trocar de computador: os arquivos entregues não vão no ZIP e voltam pelo destino externo; a licença é aceita de novo', () => {
    // backupArchive.js: data/entregas nunca entra num backup (contrato C7), e a Biblioteca
    // (data/uploads) só entra no completo.
    const archive = backend('backupArchive.js')
    expect(archive).toMatch(/'lixeira', 'entregas'\]/)
    expect(archive).toMatch(/prefix: 'data\/uploads', dir: runtimePaths\.UPLOADS_DIR, completoOnly: true/)
    const outro = section(perguntas, 'outro-computador')
    expect(outro).toContain('não entram no ZIP')
    expect(outro).toContain('**Trazer arquivos do destino externo**')
    expect(outro).toContain('aceite de novo a licença de uso')
    const dados = section(perguntas, 'onde-ficam-os-dados')
    expect(dados).not.toMatch(/O backup diário guarda uma cópia;/)
    expect(dados).toContain('não leva os arquivos da **Biblioteca** nem os arquivos que os alunos entregam')
  })

  it('cada estado do nome na rede da tela Sistema aparece no manual e no guia de instalação', () => {
    const labels = [
      [{ estado: 'ativo', configurado: 'iclass', emUso: 'iclass' }, 'Ativo'],
      [{ estado: 'ativo', configurado: 'iclass', emUso: 'iclass-2' }, 'Em uso por outro computador'],
      [{ estado: 'conflito', configurado: 'iclass' }, 'Em uso por outros computadores'],
      [{ estado: 'sondando', configurado: 'iclass' }, 'Conferindo'],
      [{ estado: 'indisponivel', configurado: 'iclass' }, 'Indisponível neste computador'],
      [{ estado: 'desligado', configurado: 'iclass' }, 'Desligado'],
    ]
    for (const [name, label] of labels) {
      expect(nameStateText(name, 3000).text.startsWith(label), label).toBe(true)
      expect(section(instrutor, 'sistema'), `instrutor ${label}`).toContain(`**${label}**`)
      expect(section(instalacao, 'nome-na-rede'), `instalacao ${label}`).toContain(`**${label}**`)
    }
    // O tema do problema cobre os dois avisos de nome ocupado.
    for (const label of ['Indisponível neste computador', 'Em uso por outro computador', 'Em uso por outros computadores']) {
      expect(section(problemas, 'nome-nao-abre'), `problemas ${label}`).toContain(`**${label}**`)
    }
  })
})

describe('[UC-AJUDA-001] âncora da URL', () => {
  it('decodifica o hash e ignora o malformado em vez de lançar URIError', () => {
    expect(anchorFromHash('#monitor')).toBe('monitor')
    expect(anchorFromHash('monitor')).toBe('monitor')
    expect(anchorFromHash('#esqueci%20a%20senha')).toBe('esqueci a senha')
    expect(anchorFromHash('')).toBe('')
    expect(anchorFromHash(undefined)).toBe('')
    expect(anchorFromHash('#%E0%A4%A')).toBe('')
    expect(anchorFromHash('#%')).toBe('')
  })
})
