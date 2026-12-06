// Motor do Plano de Ensino: catálogo dos campos das tabelas da seção 5 da especificação, em
// forma de dado. O esquema JSON diz o formato de cada chave, mas não diz se o campo é "Sim",
// "Pend." ou "Não" (coluna Obrig.), nem o rótulo da tela, nem o tamanho de referência. As
// regras do iClass (regrasIclass.mjs) leem daqui: V17 (campos "Sim"), V22 (tamanhos da 5.0),
// V24 (campos de OFERTA) e V27 (textos livres). Funções puras; rodam no servidor e na tela.
//
// Cada campo: { caminho, rotulo, tipo, obrigatorio, origem, secao, observacao?, tamanho?,
// minimo?, semPendente?, origemNoModelo? }
//   caminho      chave no JSON; "[]" entra nos itens de uma lista de objetos ("sas[].titulo").
//                Lista de textos ou de IDs é o próprio campo, sem "[]" ("identificacao.ambientes").
//                A árvore de conhecimentos repete o mesmo nó em qualquer nível: "conhecimentos[]."
//                vale também para "conhecimentos[].filhos[].filhos[]." (porCaminho resolve).
//   rotulo       "Campo na tela" da tabela da espec.
//   tipo         tipos da 5.0 (texto, texto longo, linhas, lista, inteiro, data, seleção,
//                seleção múltipla) e os outros nomes das tabelas (tabela, árvore, blocos,
//                arquivo, cor, lista de inteiros, grupo).
//   obrigatorio  a coluna Obrig. como está na espec: "Sim", "Pend.", "Não" ou com a condição
//                ("Sim (1 ou mais)"). Num subcampo, vale dentro de cada item que existe: os
//                subcampos de uma lista opcional (personagens, momentos) só contam se o item
//                existir. Sem coluna na espec (arquitetura[], 5.6), vale o "required" do esquema.
//   origem       coluna Origem (seção 3.1); bate com a anotação x-origem do esquema (o teste
//                confere). origemNoModelo: a exceção do plano-modelo (3.3), como a modalidade.
//   tamanho      tamanho de referência da 5.0 (e os de layout da 5.7 e 5.8), para a V22:
//                { minimo?, maximo?, unidade: 'caracteres' | 'palavras' | 'itens' | 'linhas' }.
//   semPendente  o campo não tem valor pendente (5.0: seleções de IDs, tipo do critério,
//                inteiros, tabelas e blocos de tempo; mais as listas de objetos e o que o
//                sistema grava em lista fechada). Vazio, quem acusa é a V16 (esquema), não a V17.
//
// Busca: porCaminho (aceita o caminho concreto, "sas[0].aulas[1].foco"), porOrigem,
// valoresDoCampo (os valores de um campo num plano, com o caminho de cada um) e localDoCampo
// ("SA02, encontro 6"). Fora do catálogo, por não terem chave própria no JSON: CAMPOS_DA_TELA.

const congelar = Object.freeze;

const CAMPOS_BRUTOS = [];
let secaoAtual = '';

// c(caminho, rotulo, tipo, obrigatorio, origem, extra): uma linha das tabelas da seção 5.
function c(caminho, rotulo, tipo, obrigatorio, origem, extra = {}) {
    CAMPOS_BRUTOS.push({ caminho, rotulo, tipo, obrigatorio, origem, secao: secaoAtual, ...extra });
}
function secao(numero) {
    secaoAtual = numero;
}

const SP = { semPendente: true };
const cor = (padrao) => ({ observacao: `Padrão ${padrao}. Opcional; vale o padrão do gerador.` });

// ---------------------------------------------------------------- 5.1 Metadados e marca
secao('5.1');
c('meta.cliente', 'Cliente', 'texto', 'Sim', 'CLIENTE', { observacao: 'Vai para as propriedades do arquivo Word.' });
c('meta.documento', 'Nome do documento', 'texto', 'Sim', 'CLIENTE', { observacao: 'Padrão "Plano de Ensino"; sai em maiúsculas no título e no cabeçalho.' });
c('meta.versao', 'Versão', 'texto', 'Sim', 'SISTEMA', { observacao: 'vX.Y (seção 7.3).' });
c('meta.status', 'Status', 'seleção', 'Sim', 'SISTEMA', { ...SP, observacao: 'Rascunho, Em validação, Devolvido para ajustes ou Aprovado (seção 7.2).' });
c('meta.data_versao', 'Data da versão', 'data', 'Sim', 'SISTEMA', { observacao: 'Data do último evento de versão ou status.' });
c('meta.marca.nome_empresa', 'Nome da empresa', 'texto', 'Sim', 'CLIENTE', { observacao: 'Não aparece no documento; trava do gerador (V12). Nunca "A preencher".' });
c('meta.marca.referencia_estrutural', 'Referência estrutural', 'texto', 'Sim', 'CLIENTE', { observacao: 'Só o trecho do meio do rodapé "Referência estrutural: <isto> | SIGLA". Nunca "A preencher".' });
c('meta.marca.logo_path', 'Logotipo', 'arquivo', 'Não se aplica: null no JSON armazenado', 'CLIENTE', { ...SP, observacao: 'O arquivo fica na configuração do cliente; o caminho absoluto só vai na cópia entregue ao gerador (V13).' });
c('meta.marca.descricao_logo', 'Texto alternativo do logo', 'texto', 'Não', 'CLIENTE');
c('meta.marca.cor_primaria', 'Cor primária', 'cor', 'Não', 'CLIENTE', cor('#000000 (faixas e cabeçalhos de tabela)'));
c('meta.marca.cor_secundaria', 'Cor secundária', 'cor', 'Não', 'CLIENTE', cor('#F2F2F2'));
c('meta.marca.fonte', 'Fonte', 'texto', 'Não', 'CLIENTE', { observacao: 'Padrão Arial. Só letras, dígitos, espaço, ponto, hífen e sublinhado (o & quebra o gerador).' });
c('meta.marca.cor_texto_sobre_primaria', 'Cor do texto sobre a cor primária', 'cor', 'Não', 'CLIENTE', cor('#FFFFFF'));
c('meta.marca.cor_texto', 'Cor do texto', 'cor', 'Não', 'CLIENTE', cor('#000000'));
c('meta.marca.cor_borda', 'Cor das bordas', 'cor', 'Não', 'CLIENTE', cor('#777777'));
c('meta.marca.cor_zebra', 'Cor das linhas alternadas', 'cor', 'Não', 'CLIENTE', cor('#FAFAFA'));
c('meta.marca.cor_linha_cabecalho', 'Cor da linha do cabeçalho', 'cor', 'Não', 'CLIENTE', cor('#000000'));
c('meta.marca.cor_linha_rodape', 'Cor da linha do rodapé', 'cor', 'Não', 'CLIENTE', cor('#A0A0A0'));
c('meta.marca.fonte_progressao', 'Fonte da frase de progressão', 'texto', 'Não', 'CLIENTE', { observacao: 'Padrão Arial Unicode MS.' });

// ---------------------------------------------------------------- 5.2 Sobre a UC
secao('5.2');
const I = 'identificacao.';
c(`${I}instituicao_unidade`, 'Instituição / unidade', 'texto', 'Pend.', 'OFERTA');
c(`${I}curso`, 'Curso', 'texto', 'Sim', 'PLANO_DE_CURSO', { observacao: 'Nome oficial do curso.' });
c(`${I}eixo`, 'Eixo tecnológico', 'texto', 'Sim', 'PLANO_DE_CURSO');
c(`${I}modulo`, 'Módulo', 'texto', 'Sim', 'EMENTA', { observacao: 'Como no cabeçalho da ementa.' });
c(`${I}uc`, 'Unidade Curricular', 'texto', 'Sim', 'EMENTA', { observacao: 'Nome da UC, sem a carga.' });
c(`${I}sigla`, 'Sigla', 'texto', 'Sim', 'EMENTA', { observacao: '2 a 8 letras maiúsculas ou dígitos; vai no título, no cabeçalho e no rodapé.' });
c(`${I}carga_horaria`, 'Carga horária', 'inteiro', 'Sim', 'EMENTA', { ...SP, observacao: 'Em horas.' });
c(`${I}horas_por_encontro`, 'Horas por encontro', 'inteiro', 'Sim', 'DOCENTE', { ...SP, observacao: '1 a 12; precisa dividir a carga sem resto (V18). No plano da turma criado do modelo, igual à do modelo e bloqueada.' });
c(`${I}encontros`, 'Nº de encontros', 'inteiro', 'Sim', 'CALCULADO', { ...SP, observacao: 'carga_horaria / horas_por_encontro.' });
c(`${I}periodicidade`, 'Periodicidade', 'texto', 'Pend.', 'OFERTA', { observacao: 'Do cadastro da turma (ex.: "Semanal").' });
c(`${I}num_sas`, 'Nº de Situações de Aprendizagem', 'inteiro', 'Sim', 'CALCULADO', { ...SP, observacao: 'Quantidade de SAs.' });
c(`${I}modalidade`, 'Modalidade', 'seleção', 'Sim', 'OFERTA', { origemNoModelo: 'DOCENTE', observacao: 'Lista do cliente. No plano-modelo, o docente escolhe; no plano da turma, vem da turma.' });
c(`${I}periodo`, 'Período', 'texto', 'Pend.', 'OFERTA', { observacao: 'Plano da turma: "dd/mm/aaaa a dd/mm/aaaa" (1º e último encontro), calculado.' });
c(`${I}turma`, 'Turma', 'texto', 'Pend.', 'OFERTA');
c(`${I}turno`, 'Turno', 'seleção', 'Pend.', 'OFERTA', { observacao: 'Lista do cliente (Manhã, Tarde, Noite, Integral).' });
c(`${I}num_alunos`, 'Quantidade de alunos', 'inteiro', 'Pend.', 'OFERTA', { observacao: 'Inteiro, ou "A preencher" / "Definido no plano da turma".' });
c(`${I}docente`, 'Docente', 'texto', 'Pend.', 'OFERTA', { observacao: 'Nome do docente responsável.' });
c(`${I}ambientes`, 'Ambientes (ementa)', 'lista', 'Sim', 'EMENTA', { observacao: '"Ambiente Pedagógico" da ementa, literal. Repetido em Recursos, ambientes e acessibilidade (5.11).' });
c(`${I}softwares_recursos`, 'Softwares e recursos sugeridos', 'lista', 'Sim', 'DOCENTE');
c(`${I}plano_de_curso_ref`, 'Plano de Curso de referência', 'texto', 'Sim', 'PLANO_DE_CURSO', { observacao: 'Título e ano do Plano de Curso, mais "Ementa de Conteúdos Formativos".' });

// ---------------------------------------------------------------- 5.3 Dados oficiais da ementa
secao('5.3');
c('objetivo_uc', 'Objetivo oficial da UC', 'texto longo', 'Sim', 'EMENTA', { observacao: 'Literal.' });
c('capacidades_basicas[]', 'Capacidades básicas', 'lista', 'Sim (1 ou mais)', 'EMENTA', { ...SP, minimo: 1, observacao: 'Na ordem da ementa.' });
c('capacidades_basicas[].id', 'Código da capacidade básica', 'texto', 'Sim', 'EMENTA', { ...SP, observacao: 'CB01, CB02...' });
c('capacidades_basicas[].texto', 'Capacidade básica', 'texto', 'Sim', 'EMENTA');
c('capacidades_basicas[].conhecimentos_relacionados', 'Conhecimentos relacionados à capacidade', 'seleção múltipla', 'Não', 'EMENTA', { ...SP, observacao: 'Os da mesma linha da ementa. O gerador ignora; a tela usa para sugerir conhecimentos e para a V28.' });
c('capacidades_socioemocionais[]', 'Capacidades socioemocionais', 'lista', 'Sim (1 ou mais)', 'EMENTA', { ...SP, minimo: 1 });
c('capacidades_socioemocionais[].id', 'Código da capacidade socioemocional', 'texto', 'Sim', 'EMENTA', { ...SP, observacao: 'CS01, CS02... contínuos entre os grupos.' });
c('capacidades_socioemocionais[].grupo', 'Grupo da capacidade', 'texto', 'Sim', 'EMENTA', { observacao: 'Categoria da ementa (ex.: Autogestão).' });
c('capacidades_socioemocionais[].texto', 'Capacidade socioemocional', 'texto', 'Sim', 'EMENTA');
c('conhecimentos[]', 'Conhecimentos', 'árvore', 'Sim', 'EMENTA', { ...SP, observacao: 'Árvore completa, texto literal.' });
c('conhecimentos[].id', 'Código do conhecimento', 'texto', 'Sim', 'EMENTA', { ...SP, observacao: 'K1, K1.1, K1.1.1... pela posição.' });
c('conhecimentos[].texto', 'Conhecimento', 'texto', 'Sim', 'EMENTA');
c('conhecimentos[].filhos', 'Itens abaixo do conhecimento', 'árvore', 'Sim ([] nos itens-folha)', 'EMENTA', { ...SP, observacao: 'Mesma estrutura em qualquer nível; itens sem filhos são os itens-folha da cobertura.' });
c('recomendacoes_metodologicas_oficiais', 'Recomendações metodológicas', 'lista', 'Não', 'EMENTA', { observacao: 'Literal; podem citar capacidades pelo número da ementa.' });
c('referencias_basicas', 'Referências básicas', 'lista', 'Sim', 'EMENTA', { observacao: 'ABNT, literal; título da obra em **negrito**.' });
c('referencias_complementares', 'Referências complementares', 'lista', 'Sim', 'EMENTA', { observacao: 'ABNT, literal.' });
c('observacoes_fonte', 'Observações sobre a transcrição', 'lista', 'Não', 'EMENTA+DOCENTE', { observacao: 'Notas do cadastro, bloqueadas, seguidas das notas do docente.' });
c('documentos_fonte', 'Documentos-fonte', 'lista', 'Sim', 'CALCULADO+DOCENTE', { observacao: 'Gerados do cadastro, bloqueados; o docente pode acrescentar itens.' });

// ---------------------------------------------------------------- 5.4 Análise prévia da turma
secao('5.4');
const D = 'diagnostico_turma.';
c(`${D}perfil_esperado`, 'Perfil esperado da turma', 'texto longo', 'Sim', 'DOCENTE', { observacao: 'Sem dados pessoais; exportado com o prefixo "Perfil esperado: ".' });
c(`${D}conhecimentos_previos`, 'Conhecimentos prévios esperados', 'lista', 'Sim', 'DOCENTE');
c(`${D}atividade_diagnostica`, 'Atividade diagnóstica', 'texto longo', 'Sim', 'DOCENTE', { observacao: 'Sem peso classificatório; dizer em qual encontro acontece.' });
c(`${D}ajustes_previstos`, 'Ajustes previstos', 'texto longo', 'Pend.', 'DOCENTE', { observacao: 'Pode ficar pendente até a atividade diagnóstica acontecer.' });

// ---------------------------------------------------------------- 5.5 Metodologia
secao('5.5');
const M = 'metodologia.';
c(`${M}principios`, 'Princípios e sequência de mediação', 'lista', 'Sim', 'CLIENTE+DOCENTE', { observacao: 'Sai numerada; o cliente define o texto-padrão.' });
c(`${M}estrategias_desafiadoras`, 'Estratégias desafiadoras no plano', 'lista', 'Sim', 'DOCENTE', { observacao: 'Inclui os acréscimos ao conteúdo da ementa (CAMPOS_DA_TELA).' });
c(`${M}cenario.empresa`, 'Empresa do cenário', 'texto', 'Sim', 'DOCENTE', { observacao: 'Uma organização fictícia para todas as SAs; domínios terminados em .test.' });
c(`${M}cenario.descricao`, 'Descrição da empresa', 'texto longo', 'Sim', 'DOCENTE');
c(`${M}cenario.setores`, 'Setores', 'texto longo', 'Não', 'DOCENTE');
c(`${M}cenario.situacao`, 'Situação', 'texto longo', 'Não', 'DOCENTE');
c(`${M}cenario.percurso`, 'Percurso na UC', 'texto longo', 'Não', 'DOCENTE', { observacao: 'Papel dos estudantes ao longo da UC.' });
c(`${M}cenario.personagens[]`, 'Personagens', 'lista', 'Não (recomendado 2 a 4)', 'DOCENTE', { ...SP, observacao: 'Nomes fictícios.' });
c(`${M}cenario.personagens[].nome`, 'Nome do personagem', 'texto', 'Sim', 'DOCENTE');
c(`${M}cenario.personagens[].papel`, 'Papel do personagem', 'texto', 'Sim', 'DOCENTE');
c(`${M}cenario.restricoes`, 'Restrições', 'texto longo', 'Não', 'DOCENTE', { observacao: 'Ex.: "somente dados fictícios".' });
c(`${M}progressao`, 'Frase de progressão', 'texto', 'Sim', 'DOCENTE', { tamanho: { maximo: 2, unidade: 'linhas' }, observacao: 'Liga as SAs: "representar (SA01) -> programar (SA02) -> ...".' });

// ---------------------------------------------------------------- 5.6 Arquitetura (cópia das SAs)
secao('5.6');
const A = 'arquitetura[].';
c('arquitetura[]', 'Arquitetura das SAs', 'tabela', 'Sim', 'CALCULADO', { ...SP, observacao: 'Cópia do cabeçalho de cada SA, na mesma ordem de sas[]; o docente não digita.' });
c(`${A}sa`, 'SA', 'texto', 'Sim', 'CALCULADO', { ...SP, observacao: 'De sas[].id.' });
c(`${A}titulo`, 'Título', 'texto', 'Sim', 'CALCULADO', { observacao: 'De sas[].titulo.' });
c(`${A}estrategia`, 'Estratégia desafiadora', 'seleção', 'Sim', 'CALCULADO', { observacao: 'De sas[].estrategia.' });
c(`${A}capacidades`, 'Capacidades principais', 'seleção múltipla', 'Sim', 'CALCULADO', { ...SP, observacao: 'De sas[].capacidades.' });
c(`${A}conhecimentos`, 'Conhecimentos', 'seleção múltipla', 'Sim', 'CALCULADO', { ...SP, observacao: 'De sas[].conhecimentos.' });
c(`${A}encontros`, 'Encontros', 'lista de inteiros', 'Sim', 'CALCULADO', { ...SP, observacao: 'De sas[].encontros.' });
c(`${A}carga`, 'Carga', 'inteiro', 'Sim', 'CALCULADO', { ...SP, observacao: 'De sas[].carga.' });
c(`${A}produto`, 'Produto', 'texto longo', 'Sim', 'CALCULADO', { observacao: 'De sas[].produto_principal; não aparece na tabela do Word.' });

// ---------------------------------------------------------------- 5.7 Situação de Aprendizagem
secao('5.7');
const S = 'sas[].';
c('sas[]', 'Situações de Aprendizagem', 'lista', 'Sim (1 ou mais)', 'DOCENTE', { ...SP, minimo: 1, observacao: 'Cabeçalho na etapa 5, detalhamento na etapa 6.' });
c(`${S}id`, 'Código', 'texto', 'Sim', 'CALCULADO', { ...SP, observacao: 'SA01, SA02... pela ordem (5.14).' });
c(`${S}titulo`, 'Título', 'texto', 'Sim', 'DOCENTE', { tamanho: { maximo: 70, unidade: 'caracteres' }, observacao: 'Caixa normal; o Word põe em maiúsculas na ficha.' });
c(`${S}estrategia`, 'Estratégia desafiadora', 'seleção', 'Sim', 'DOCENTE', { observacao: 'Lista do cliente; valor importado fora da lista é mantido, com aviso.' });
c(`${S}encontros`, 'Encontros', 'lista de inteiros', 'Sim', 'CALCULADO', { ...SP, observacao: 'Números contínuos, na ordem das SAs.' });
c(`${S}carga`, 'Carga da SA', 'inteiro', 'Sim', 'CALCULADO', { ...SP, observacao: 'Nº de encontros × horas_por_encontro.' });
c(`${S}capacidades`, 'Capacidades da SA', 'seleção múltipla', 'Sim', 'DOCENTE', { ...SP, observacao: 'Só capacidades da ementa (CB e CS).' });
c(`${S}conhecimentos`, 'Conhecimentos da SA', 'seleção múltipla na árvore', 'Sim', 'DOCENTE', { ...SP, observacao: 'Grava exatamente os itens marcados, sem expandir os descendentes.' });
c(`${S}produto_principal`, 'Produto principal', 'texto longo', 'Sim', 'DOCENTE', { tamanho: { maximo: 200, unidade: 'caracteres' }, observacao: 'O detalhe vai nos resultados esperados.' });
c(`${S}contextualizacao`, 'Contextualização', 'grupo', 'Sim (os 6)', 'DOCENTE', { ...SP, tamanho: { minimo: 95, maximo: 155, unidade: 'palavras' }, observacao: 'Os 6 subcampos somados; o contador só informa.' });
c(`${S}contextualizacao.cenario`, 'Cenário', 'texto longo', 'Sim', 'DOCENTE');
c(`${S}contextualizacao.problema`, 'Problema', 'texto longo', 'Sim', 'DOCENTE');
c(`${S}contextualizacao.consequencias`, 'Consequências', 'texto longo', 'Sim', 'DOCENTE');
c(`${S}contextualizacao.papel_estudante`, 'Papel do estudante', 'texto longo', 'Sim', 'DOCENTE', { observacao: 'Sugestão: "Os estudantes atuarão como...".' });
c(`${S}contextualizacao.relacao_curricular`, 'Relação curricular', 'texto longo', 'Sim', 'DOCENTE');
c(`${S}contextualizacao.finalidade`, 'Finalidade', 'texto longo', 'Sim', 'DOCENTE');
c(`${S}desafio`, 'Desafio', 'texto longo', 'Sim', 'DOCENTE', { tamanho: { minimo: 300, maximo: 600, unidade: 'caracteres' }, observacao: 'Infinitivo, uma tarefa com entrega.' });
c(`${S}resultados_esperados[]`, 'Resultados esperados', 'lista', 'Sim (1 ou mais; piloto: 6 a 7)', 'DOCENTE', { ...SP, minimo: 1 });
c(`${S}resultados_esperados[].id`, 'Código do resultado', 'texto', 'Sim', 'CALCULADO', { ...SP, observacao: 'R1, R2...' });
c(`${S}resultados_esperados[].texto`, 'Resultado esperado', 'texto', 'Sim', 'DOCENTE', { tamanho: { minimo: 80, maximo: 230, unidade: 'caracteres' }, observacao: 'Frase nominal que descreve o produto.' });
c(`${S}criterios[]`, 'Critérios de avaliação', 'tabela', 'Sim (1 ou mais)', 'DOCENTE', { ...SP, minimo: 1 });
c(`${S}criterios[].id`, 'Código do critério', 'texto', 'Sim', 'CALCULADO', { ...SP, observacao: 'SA01-C1, SA01-C2...' });
c(`${S}criterios[].resultado`, 'Resultado', 'seleção', 'Sim', 'DOCENTE', { ...SP, observacao: 'Um resultado esperado (R1...) desta SA.' });
c(`${S}criterios[].capacidade`, 'Capacidade', 'seleção', 'Sim', 'DOCENTE', { ...SP, observacao: 'Uma capacidade desta SA.' });
c(`${S}criterios[].criterio`, 'Descrição do critério', 'texto longo', 'Sim', 'DOCENTE', { tamanho: { minimo: 60, maximo: 275, unidade: 'caracteres' }, observacao: 'Presente, 3ª pessoa, um desempenho observável.' });
c(`${S}criterios[].tipo`, 'Tipo', 'seleção', 'Sim', 'DOCENTE', { ...SP, observacao: 'critico ou desejavel ("Crítico" / "Desejável" na tela).' });
c(`${S}instrumentos[]`, 'Instrumentos', 'tabela', 'Sim (1 ou mais)', 'DOCENTE', { ...SP, minimo: 1 });
c(`${S}instrumentos[].id`, 'Código do instrumento', 'texto', 'Sim', 'CALCULADO', { ...SP, observacao: 'I1, I2... (reinicia em cada SA).' });
c(`${S}instrumentos[].nome`, 'Nome do instrumento', 'texto', 'Sim', 'DOCENTE', { observacao: 'Curto: vai para a consolidação.' });
c(`${S}instrumentos[].descricao`, 'Descrição do instrumento', 'texto longo', 'Sim', 'DOCENTE');
c(`${S}recuperacao`, 'Recuperação da SA', 'texto longo', 'Sim', 'DOCENTE', { tamanho: { minimo: 380, maximo: 500, unidade: 'caracteres' } });
c(`${S}aulas[]`, 'Encontros da SA', 'lista', 'Sim', 'DOCENTE', { ...SP, minimo: 1, observacao: 'Seção 5.8.' });

// ---------------------------------------------------------------- 5.8 Encontro
secao('5.8');
const E = 'sas[].aulas[].';
c(`${E}n`, 'Nº do encontro', 'inteiro', 'Sim', 'CALCULADO', { ...SP, observacao: 'Contínuo de 1 a N entre as SAs.' });
c(`${E}data`, 'Data', 'data', 'Pend.', 'OFERTA+DOCENTE', { observacao: 'Plano da turma: pelo calendário (7.4), ajustável à mão. Plano-modelo: "Definida no plano da turma".' });
c(`${E}carga`, 'Carga', 'inteiro', 'Sim', 'CALCULADO', { ...SP, observacao: '= horas_por_encontro.' });
c(`${E}foco`, 'Foco do encontro', 'texto', 'Sim', 'DOCENTE', { tamanho: { maximo: 50, unidade: 'caracteres' }, observacao: 'Sintagma nominal curto.' });
c(`${E}capacidades`, 'Capacidades trabalhadas', 'seleção múltipla', 'Sim', 'DOCENTE', { ...SP, observacao: 'Só as capacidades da SA.' });
c(`${E}conhecimentos`, 'Conhecimentos relacionados', 'seleção múltipla na árvore', 'Sim', 'DOCENTE', { ...SP, observacao: 'Itens da SA ou descendentes deles; preferir itens-folha (V06).' });
c(`${E}sequencia[]`, 'Sequência didática', 'blocos', 'Sim (1 a 8)', 'DOCENTE', { ...SP, minimo: 1, observacao: 'Recomendado: 4 blocos (abertura, dois de desenvolvimento, fechamento).' });
c(`${E}sequencia[].tempo`, 'Tempo do bloco', 'texto', 'Sim', 'CALCULADO', { ...SP, observacao: 'Formato canônico 0h00\u20130h50, calculado das durações.' });
c(`${E}sequencia[].atividade`, 'Atividade do bloco', 'texto', 'Sim', 'DOCENTE', { tamanho: { maximo: 66, maximoPontas: 45, unidade: 'caracteres' }, observacao: 'Sintagma curto: abertura e fechamento até ~45; centrais até ~66.' });
c(`${E}recursos`, 'Recursos e ambientes', 'lista', 'Sim', 'DOCENTE', { tamanho: { maximo: 4, unidade: 'itens' }, observacao: 'Até 4 itens (layout).' });
c(`${E}criterios`, 'Critérios observados', 'seleção múltipla', 'Sim', 'DOCENTE', { ...SP, observacao: 'Só critérios desta SA.' });
c(`${E}instrumentos`, 'Instrumentos usados', 'seleção múltipla', 'Sim', 'DOCENTE', { ...SP, observacao: 'Só instrumentos desta SA.' });
c(`${E}evidencias`, 'Evidências', 'texto', 'Sim', 'DOCENTE', { tamanho: { maximo: 77, unidade: 'caracteres' }, observacao: 'O trecho até o primeiro ";" vai para a legenda "Evidências por encontro".' });
c(`${E}recuperacao`, 'Recuperação no encontro', 'texto', 'Sim', 'DOCENTE', { tamanho: { maximo: 68, unidade: 'caracteres' }, observacao: 'Uma frase curta.' });

// ---------------------------------------------------------------- 5.9 a 5.12
secao('5.9');
c('orientacoes_execucao', 'Orientações de execução', 'lista', 'Sim', 'CLIENTE+DOCENTE', { observacao: 'Unidas num só parágrafo no Word; cada item é uma frase terminada em ponto.' });

secao('5.10');
const V = 'avaliacao.';
c(`${V}concepcao`, 'Concepção da avaliação', 'linhas', 'Sim', 'CLIENTE+DOCENTE');
c(`${V}regra_institucional`, 'Regra institucional', 'texto longo', 'Pend.', 'CLIENTE', { observacao: 'Norma do cliente; sem norma, "A preencher conforme norma do cliente (...)".' });
c(`${V}momentos[]`, 'Momentos da avaliação', 'tabela', 'Não', 'CLIENTE+DOCENTE', { ...SP, observacao: 'Linhas-padrão: Diagnóstica, Formativa, Somativa por SA, Integradora, Recuperação.' });
c(`${V}momentos[].momento`, 'Momento', 'texto', 'Sim', 'CLIENTE+DOCENTE');
c(`${V}momentos[].finalidade`, 'Finalidade do momento', 'texto', 'Sim', 'CLIENTE+DOCENTE');
c(`${V}momentos[].instrumentos`, 'Instrumentos do momento', 'texto', 'Sim', 'CLIENTE+DOCENTE');
c(`${V}momentos[].uso`, 'Uso do momento', 'texto', 'Sim', 'CLIENTE+DOCENTE');
c(`${V}niveis_desempenho[]`, 'Níveis de desempenho', 'tabela', 'Sim (2 ou mais)', 'CLIENTE+DOCENTE', { ...SP, minimo: 2, observacao: 'A escala vem do cliente; a descrição o docente pode ajustar.' });
c(`${V}niveis_desempenho[].nivel`, 'Nível', 'texto', 'Sim', 'CLIENTE');
c(`${V}niveis_desempenho[].descricao`, 'Descrição do nível', 'texto longo', 'Sim', 'CLIENTE+DOCENTE');
c(`${V}recuperacao_continua`, 'Recuperação contínua', 'linhas', 'Sim', 'CLIENTE+DOCENTE', { observacao: 'Passos do feedback ao novo registro.' });
c(`${V}registro`, 'Registro do desempenho', 'linhas', 'Sim', 'CLIENTE+DOCENTE', { observacao: 'Sem nomes de estudantes. Uma linha pendente aqui dentro sai em amarelo, mas não entra na contagem do gerador.' });

secao('5.11');
c('recursos_acessibilidade.recursos', 'Recursos previstos', 'lista', 'Sim', 'DOCENTE', { observacao: 'Inclui contingências (ex.: sem internet).' });
c('recursos_acessibilidade.acessibilidade', 'Acessibilidade e desenho universal', 'lista', 'Sim', 'CLIENTE+DOCENTE', { observacao: 'Lista-padrão; o docente acrescenta o que for da UC.' });

secao('5.12');
const P = 'aprovacao[].';
c('aprovacao[]', 'Aprovação', 'tabela', 'Sim', 'SISTEMA', { ...SP, minimo: 1, observacao: 'Uma linha por etapa do fluxo do cliente, a do docente primeiro.' });
c(`${P}etapa`, 'Etapa', 'texto', 'Sim', 'CLIENTE');
c(`${P}papel`, 'Papel', 'texto', 'Sim', 'CLIENTE');
c(`${P}nome`, 'Nome', 'texto', 'Pend.', 'SISTEMA', { observacao: 'Quem decidiu; "" antes da decisão.' });
c(`${P}data`, 'Data da decisão', 'data', 'Pend.', 'SISTEMA', { observacao: '"" antes da decisão.' });
c(`${P}decisao`, 'Decisão', 'seleção', 'Pend.', 'SISTEMA', { ...SP, observacao: 'Validado, Aprovado, Aprovado com ajustes ou Devolvido para ajustes; "" antes da decisão.' });
c(`${P}ressalvas`, 'Ressalvas', 'texto longo', 'Pend.', 'SISTEMA', { observacao: 'Depois de qualquer decisão, nunca vazia ("Sem ressalvas").' });
c('historico_versoes[]', 'Histórico de versões', 'tabela', 'Sim', 'SISTEMA', { ...SP, minimo: 1, observacao: 'Regras na seção 7.3.' });
c('historico_versoes[].versao', 'Versão', 'texto', 'Sim', 'SISTEMA');
c('historico_versoes[].data', 'Data', 'data', 'Sim', 'SISTEMA');
c('historico_versoes[].descricao', 'Descrição da versão', 'texto longo', 'Sim', 'DOCENTE', { observacao: 'Escrita pelo docente no envio.' });
c('historico_versoes[].responsavel', 'Responsável', 'texto', 'Sim', 'SISTEMA');

// ---------------------------------------------------------------- exportados

/** Todos os campos, na ordem das tabelas da seção 5. Congelados. */
export const CAMPOS = congelar(CAMPOS_BRUTOS.map((campo) => {
    if (campo.tamanho) congelar(campo.tamanho);
    return congelar(campo);
}));

/** Origens da seção 3.1, inclusive as combinações. */
export const ORIGENS = congelar([
    'EMENTA', 'PLANO_DE_CURSO', 'OFERTA', 'CLIENTE', 'CLIENTE+DOCENTE', 'DOCENTE', 'CALCULADO', 'SISTEMA',
    'EMENTA+DOCENTE', 'CALCULADO+DOCENTE', 'OFERTA+DOCENTE',
]);

/** Campos da tela sem chave própria no JSON: para onde o valor vai. */
export const CAMPOS_DA_TELA = congelar([
    congelar({ rotulo: 'Acréscimos ao conteúdo da ementa', secao: '5.5', destino: 'metodologia.estrategias_desafiadoras', observacao: 'Um item com o prefixo fixo "Acréscimos ao conteúdo da ementa (decisão do docente): ". Não entra na cobertura.' }),
    congelar({ rotulo: 'Nº de encontros da SA', secao: '5.7', destino: 'sas[].aulas[]', observacao: 'Define sas[].encontros e sas[].carga; na importação, é a quantidade de aulas.' }),
    congelar({ rotulo: 'Assinatura', secao: '5.12', destino: 'aprovacao[].nome', observacao: 'Nome e data da linha de aprovação; a decisão registrada no iClass vale como assinatura (a confirmar).' }),
]);

const POR_CAMINHO = new Map(CAMPOS.map((campo) => [campo.caminho, campo]));

/**
 * Caminho concreto ('sas[0].aulas[2].foco', ['sas', 0, 'aulas', 2, 'foco']) ou do catálogo
 * ('sas[].aulas[].foco') -> caminho do catálogo. Os níveis da árvore de conhecimentos
 * ('conhecimentos[0].filhos[1].texto') voltam ao nó único 'conhecimentos[].texto'.
 */
export function normalizarCaminho(caminho) {
    let texto = '';
    if (Array.isArray(caminho)) {
        for (const trecho of caminho) {
            if (typeof trecho === 'number') texto += '[]';
            else texto += texto ? `.${trecho}` : String(trecho);
        }
    } else {
        texto = String(caminho ?? '').replace(/\[\d*\]/g, '[]');
    }
    if (texto.startsWith('conhecimentos[]')) texto = texto.replace(/\.filhos\[\](?=\.|$)/g, '');
    return texto;
}

/** O campo do catálogo para um caminho (concreto ou do catálogo), ou null. */
export function porCaminho(caminho) {
    const normal = normalizarCaminho(caminho);
    // 'sas' e 'sas[0].aulas' (a lista inteira) são o campo 'sas[]' e 'sas[].aulas[]'.
    return POR_CAMINHO.get(normal) ?? POR_CAMINHO.get(`${normal}[]`) ?? null;
}

/**
 * Campos de uma origem, na ordem do catálogo. Com { combinadas: true }, entram também as
 * combinações que a contêm ('CLIENTE' traz 'CLIENTE+DOCENTE').
 */
export function porOrigem(origem, { combinadas = false } = {}) {
    return CAMPOS.filter((campo) => campo.origem === origem
        || (combinadas && campo.origem.split('+').includes(origem)));
}

/** Coluna Obrig. "Sim" (com ou sem condição): precisa de conteúdo real para enviar (V17). */
export function exigeConteudo(campo) {
    return Boolean(campo) && /^Sim\b/.test(campo.obrigatorio);
}

function ehObjeto(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Valores de um campo do catálogo num plano: [{ caminho: 'sas[0].aulas[1].foco', valor }],
 * um por item das listas no caminho, na ordem do plano. Chave ausente sai com valor
 * undefined (o item existe, o campo não); item de lista que não é objeto fica de fora.
 * Em 'conhecimentos[]...', percorre todos os níveis da árvore.
 */
export function valoresDoCampo(plano, caminho) {
    const trechos = normalizarCaminho(caminho).split('.');
    const arvore = trechos[0] === 'conhecimentos[]';
    let atuais = [{ caminho: '', valor: plano }];
    trechos.forEach((trecho, i) => {
        const ultimo = i === trechos.length - 1;
        const emLista = trecho.endsWith('[]');
        const chave = emLista ? trecho.slice(0, -2) : trecho;
        const proximos = [];
        for (const { caminho: base, valor } of atuais) {
            if (!ehObjeto(valor)) continue;
            const aqui = base ? `${base}.${chave}` : chave;
            const v = Object.prototype.hasOwnProperty.call(valor, chave) ? valor[chave] : undefined;
            if (!emLista || (ultimo && !Array.isArray(v))) {
                proximos.push({ caminho: aqui, valor: v });
                continue;
            }
            if (!Array.isArray(v)) continue;
            if (ultimo) {
                proximos.push({ caminho: aqui, valor: v });
                continue;
            }
            const itens = v.map((item, k) => ({ caminho: `${aqui}[${k}]`, valor: item }));
            proximos.push(...(arvore && i === 0 ? niveisDaArvore(itens) : itens));
        }
        atuais = proximos;
    });
    return atuais;
}

// Itens de todos os níveis da árvore, em profundidade (a ordem do documento).
function niveisDaArvore(itens) {
    const out = [];
    for (const item of itens) {
        out.push(item);
        const filhos = ehObjeto(item.valor) && Array.isArray(item.valor.filhos) ? item.valor.filhos : [];
        out.push(...niveisDaArvore(filhos.map((f, k) => ({ caminho: `${item.caminho}.filhos[${k}]`, valor: f }))));
    }
    return out;
}

// ---------------------------------------------------------------- nomes para a tela

// 'sas[0].aulas[2].foco' -> ['sas', 0, 'aulas', 2, 'foco'].
function trechosDe(caminho) {
    const out = [];
    for (const parte of caminho.split('.')) {
        const m = /^([^[]*)((?:\[\d+\])*)$/.exec(parte);
        if (!m) {
            out.push(parte); // chave com "[" no nome (só num JSON fora do esquema)
            continue;
        }
        if (m[1]) out.push(m[1]);
        for (const n of m[2].matchAll(/\[(\d+)\]/g)) out.push(Number(n[1]));
    }
    return out;
}

const nomeSa = (s, i) => (ehObjeto(s) && typeof s.id === 'string' ? s.id : `SA ${i + 1}`);
const comId = (singular) => (x, k) => (ehObjeto(x) && typeof x.id === 'string' ? x.id : `${singular} ${k + 1}`);
const NOMES_ITEM = {
    sas: nomeSa,
    aulas: (a, k) => (ehObjeto(a) && Number.isInteger(a.n) ? `encontro ${a.n}` : `encontro ${k + 1} da SA`),
    sequencia: (_, k) => `bloco ${k + 1}`,
    resultados_esperados: comId('resultado'),
    criterios: comId('critério'),
    instrumentos: comId('instrumento'),
    capacidades_basicas: comId('capacidade'),
    capacidades_socioemocionais: comId('capacidade'),
    conhecimentos: comId('conhecimento'),
    filhos: comId('conhecimento'),
    arquitetura: (x, k) => `arquitetura ${ehObjeto(x) && typeof x.sa === 'string' ? x.sa : k + 1}`,
    personagens: (_, k) => `personagem ${k + 1}`,
    momentos: (_, k) => `momento ${k + 1}`,
    niveis_desempenho: (_, k) => `nível ${k + 1}`,
    aprovacao: (x, k) => (ehObjeto(x) && typeof x.papel === 'string' && x.papel.trim() ? `aprovação (${x.papel})` : `linha ${k + 1} da aprovação`),
    historico_versoes: (x, k) => `histórico ${ehObjeto(x) && typeof x.versao === 'string' ? x.versao : k + 1}`,
};

/**
 * Onde fica um campo do plano, em palavras, para as mensagens e a lista de pendências da tela:
 * 'sas[1].aulas[2].sequencia[0].atividade' -> "SA02, encontro 7, bloco 1". Só nomeia itens de
 * listas de objetos (SA, encontro, bloco, resultado, critério, instrumento, linha da aprovação...);
 * campo fora de lista dá "".
 */
export function localDoCampo(plano, caminho) {
    const nomes = [];
    let no = plano;
    let chave = '';
    for (const t of trechosDe(String(caminho ?? ''))) {
        if (typeof t !== 'number') {
            chave = t;
            no = ehObjeto(no) ? no[t] : undefined;
            continue;
        }
        const x = Array.isArray(no) ? no[t] : undefined;
        const nome = NOMES_ITEM[chave]?.(x, t);
        // Nível da árvore e critério que já traz a SA ("SA01-C2") trocam o nome anterior.
        const ultimo = nomes[nomes.length - 1];
        if (nome && ultimo && (chave === 'filhos' || nome.startsWith(`${ultimo}-`))) nomes[nomes.length - 1] = nome;
        else if (nome) nomes.push(nome);
        no = x;
    }
    return nomes.join(', ');
}
