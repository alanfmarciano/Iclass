// Perfil de importação "Unidade curricular com Situações de Aprendizagem" (fase 4, AG9a /
// G3-L1b; decisões do coordenador, "Produto para qualquer escola").
//
// É o PRIMEIRO perfil e o padrão: o formato das pastas de unidade curricular (UC) do
// material didático do SENAI (FICHA_UC_<SIGLA>.md, uma pasta por Situação de Aprendizagem,
// apostila em Markdown, HTML e PDF, anexos, versão do professor e manifesto com sha256).
// Este arquivo e as fixtures de teste são os únicos lugares onde o nome da escola aparece:
// o planejador (ucPackagePlan.js) não conhece nenhuma escola e lê tudo daqui.
//
// O perfil é só dado (texto, listas de texto e números; nada de função nem RegExp), para
// poder um dia vir de um arquivo .json ou das configurações da escola. Outro perfil, de
// outra escola, é outro objeto com os mesmos campos (veja validateProfile e o segundo
// perfil de exemplo em ucPackagePlan.test.js); o planejador não muda.
//
// Os nomes de pasta e de arquivo são comparados sem diferença de maiúsculas e de acentos,
// com '_', '-', '.' e espaço valendo o mesmo: 'SA1', 'SA01', 'sa-1', 'Sa_1 Redes' e
// 'Situação de Aprendizagem 1' caem todos no módulo 1.
const unidadeCurricular = {
  id: 'unidade-curricular',
  versao: 1,
  nome: 'Unidade curricular com Situações de Aprendizagem (modelo SENAI)',
  descricao: 'Uma pasta por unidade curricular, com a ficha da UC, uma pasta por Situação de Aprendizagem (SA) com a apostila, as imagens e os anexos, e a versão do professor escondida dos alunos.',
  // Como os arquivos chegam: 'pasta' (a pasta ou o ZIP da pasta, como estão). Um formato
  // diferente (por exemplo uma exportação com os arquivos guardados pelo sha256 e um
  // índice dos nomes) é código novo: outra estrutura em LAYOUTS (unitFolder.js), que este
  // campo escolhe.
  estrutura: 'pasta',
  // Rótulos usados no relatório e nos nomes que a importação cria.
  rotulos: {
    unidade: 'Unidade curricular',
    unidadeSigla: 'UC',
    modulo: 'Situação de Aprendizagem',
    moduloPlural: 'Situações de Aprendizagem',
    moduloSigla: 'SA',
    professor: 'Versão do professor',
    apostila: 'Apostila',
    apoio: 'Material de apoio da equipe',
    // Nome do módulo criado: 'SA1 · Algoritmos' (marcadores {sigla}, {número} e {título}).
    modeloNomeModulo: '{sigla}{número} · {título}',
  },
  // Ficha da unidade: o arquivo cujo nome começa por um destes prefixos ('FICHA_UC_RDX.md'
  // dá a sigla RDX). Os campos são lidos de uma tabela '| Campo | Valor |', de linhas
  // 'Campo: valor' ou do cabeçalho '---' no topo; cada lista tem os nomes aceitos do campo.
  // A sigla vem do campo 'Sigla' (nunca do cabeçalho de uma tabela, como '| Código |
  // Conhecimento |'), senão do nome do arquivo, senão de um título do topo 'Nome - SIGLA'.
  // Rótulo composto ('Turma / Turno' com 'T1 / Tarde'): com 'turma' e 'turno' aqui, cada
  // parte vai para o seu campo; um perfil só com 'turma' guarda o valor inteiro nela.
  ficha: {
    prefixos: ['FICHA_UC', 'FICHA DA UC', 'FICHA'],
    campos: {
      nome: ['unidade curricular', 'nome da unidade curricular', 'nome da uc', 'uc', 'nome'],
      sigla: ['sigla', 'sigla da uc', 'código', 'código da uc'],
      curso: ['curso'],
      modulo: ['módulo'],
      cargaHoraria: ['carga horária', 'carga horária total', 'ch'],
      encontros: ['n de encontros', 'no de encontros', 'número de encontros', 'encontros', 'quantidade de encontros'],
      periodo: ['período', 'período letivo'],
      turma: ['turma', 'código da turma'],
      turno: ['turno', 'período do dia'],
      docente: ['docente', 'professor', 'instrutor'],
      ambientes: ['ambientes', 'ambiente', 'ambientes pedagógicos'],
    },
    // Títulos da seção do objetivo, em '#', numa tabela de uma coluna ('| OBJETIVO
    // OFICIAL DA UC |' + '| :---- |') ou numa linha só em negrito.
    secoesObjetivo: [
      'objetivo', 'objetivos', 'objetivo geral', 'objetivo oficial', 'objetivo da unidade curricular', 'objetivo da uc',
      'objetivo oficial da uc', 'objetivo oficial da unidade curricular', 'objetivo geral da uc', 'objetivo geral da unidade curricular',
    ],
  },
  // Página de entrada da pasta (só para o nome da unidade quando a ficha não diz; não vira
  // unidade, o IClass tem a própria navegação).
  indice: ['index.md', 'indice.md', 'index.html', 'indice.html', 'index.htm'],
  // Manifesto com o sha256 de cada arquivo (JSON ou texto do sha256sum).
  manifesto: ['manifesto.json', 'manifest.json', 'sha256sums', 'sha256sums.txt'],
  // Pastas de módulo: prefixo seguido do número ('SA1', 'SA01', 'sa-1', 'SA1_Titulo').
  modulos: {
    prefixos: ['SA', 'Situação de Aprendizagem'],
  },
  // Subpastas com papel conhecido (em qualquer nível).
  pastas: {
    imagens: ['imagens', 'imagem', 'img', 'imgs', 'images', 'figuras', 'mídia'],
    anexos: ['anexos', 'anexo', 'arquivos', 'materiais', 'pdf', 'pdfs', 'planilhas'],
    simuladores: ['simuladores', 'simulador', 'interativos', 'interativo'],
    professor: ['_professor', 'professor', 'versão do professor', 'docente'],
  },
  // Fim do nome de um arquivo do professor ('apostila_professor.md', 'apostila-professor.html').
  sufixosProfessor: ['_professor', '-professor', ' professor', '.professor', '_docente'],
  // Fim do nome de outra versão da mesma apostila: 'apostila_autocontido.html' e
  // 'apostila_aluno.html' são a 'apostila.md' em outro formato (vale o Markdown; entre dois
  // HTML, o nome sem sufixo).
  sufixosVersao: ['_autocontido', '_auto contido', '_standalone', '_offline', '_aluno', '_principal'],
  // Material de apoio da equipe pelo começo ou pelo fim do nome ('RUBRICA_SA1.md',
  // 'SA1_gabarito.pdf'): nunca vira unidade; fica guardado no curso, na Biblioteca do
  // módulo, escondido dos alunos (hoje nenhuma tela mostra o item escondido; o relatório
  // lista esses itens em "Só para a equipe").
  apoio: ['rubrica', 'rubricas', 'gabarito', 'plano de aula', 'plano de ensino', 'critérios de avaliação'],
  // Arquivos de controle que ficam de fora (comparados sem a extensão).
  ignorar: ['readme', 'leiame', 'leia-me', 'changelog', 'checklist', 'licença', 'license'],
  // Capacidades e conhecimentos da ficha: código (prefixo seguido de número, como CT1, CB2,
  // CS2 ou K1.3), tipo genérico e o rótulo para o relatório.
  capacidades: [
    { codigo: 'CB', tipo: 'basica', rotulo: 'Capacidades básicas' },
    { codigo: 'CT', tipo: 'tecnica', rotulo: 'Capacidades técnicas' },
    { codigo: 'CS', tipo: 'socioemocional', rotulo: 'Capacidades socioemocionais' },
    { codigo: 'K', tipo: 'conhecimento', rotulo: 'Conhecimentos' },
  ],
  // Prefixo das chaves de apostila criadas (Apostila_<SIGLA>_SA1_1).
  prefixoChave: 'Apostila',
}

export default unidadeCurricular
