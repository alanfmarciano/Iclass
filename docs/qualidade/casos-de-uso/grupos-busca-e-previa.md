# Grupos, busca, pré-visualização e material para levar

Grupos de alunos da turma (fase 3, P5-S4 e P5-S5; CRIT-11), busca sem acento no painel e no portal (P5-S1 e P5-S2; CRIT-07), pré-visualização do portal como aluno (P5-S6a e P5-S6b; CRIT-08) e a apostila e o caderno para imprimir ou levar (P5-S3; UXA-14). Regras em `backend/utils/classGroups.js`, `backend/utils/textSearch.js` e `web/src/lib/textSearch.js`, `backend/utils/previewAccess.js` e `backend/utils/studentNotes.js`.

## UC-GRUPO-001 — Criar e manter os grupos da turma

**Atores:** professor (turmas dele) e administrador; a Coordenação só vê.

**Fluxo principal:**

1. Em **Turmas** (ou **Alunos**), o professor toca em **Grupos** e cria um grupo com o nome, o conjunto (por exemplo "Laboratório" ou "Projeto integrador"), o tipo (equipe ou subturma) e os alunos.
2. Edita, move um aluno de um grupo para outro do mesmo conjunto ("Sai de ..."), arquiva com motivo e reativa.
3. O aluno vê o cartão **Meus grupos** na Início, com o nome dos colegas (sem e-mail nem matrícula).

**Fluxos alternativos:**

- Aluno que já está noutro grupo ativo do mesmo conjunto: recusado (ou movido, quando o professor escolhe mover).
- Nome repetido no conjunto: recusado. Só aluno ativo da turma entra.
- Outra pessoa mudou o grupo enquanto a tela estava aberta: a tela avisa e recarrega.

**Resultado esperado:** cada mudança fica na Auditoria com quem entrou e quem saiu; quem saiu da turma, foi desligado ou anonimizado deixa de contar como membro.

## UC-GRUPO-002 — Sortear os grupos

**Resultado esperado:** **Sortear grupos** mostra a proposta antes de gravar (por quantidade de grupos ou por tamanho máximo, com tamanhos que diferem no máximo em 1); **Sortear de novo** muda a proposta e **Criar estes grupos** grava exatamente o que estava na tela. Se a turma mudou no meio, nada é criado e a tela pede outro sorteio. Num conjunto que já tem grupos, só quem está sem grupo é sorteado.

## UC-GRUPO-003 — Usar os grupos

**Resultado esperado:** aviso e evento do calendário "Para um grupo da turma" chegam só aos membros atuais (Avisos, sino, Início, calendário e agenda `.ics`); **Liberar para um grupo** em Materiais acrescenta a liberação só para o grupo (a turma continua como está); a Chamada pode ser feita por grupo; em **Para quem** da preparação da prova, "Um grupo" grava a lista dos membros, que fica congelada daí em diante. Grupo arquivado deixa de valer e volta ao reativar.

## UC-GRUPO-004 — Grupos no ciclo de vida do aluno

**Resultado esperado:** trocar o e-mail leva o aluno junto nos grupos; Meus dados mostra os grupos dele (sem os colegas); anonimizar mantém o grupo com o pseudônimo; apagar de vez tira o aluno do grupo; mesclar cadastros junta sem repetir. Backup antigo sem a coleção mantém os grupos de agora.

## UC-BUSCA-001 — Buscar e ordenar sem acento no painel

**Resultado esperado:** em todas as listas do painel, "joao" acha "João" e "acao" acha "AÇÃO"; o termo com várias palavras acha o registro que tem todas, em qualquer campo; a ordem é a do português ("ana, Ângela, Bruno, Carlos, Érica, Zélia") e "Turma 2" vem antes de "Turma 10". A Auditoria acha a pessoa por palavras do nome em qualquer ordem. A mesma regra vale no servidor e na tela.

## UC-BUSCA-002 — Guarda do código das telas

**Resultado esperado:** o teste de contrato recusa busca nova com `.toLowerCase().includes(` e ordem com `localeCompare` sem `'pt-BR'` nas telas; a tabela padrão usa a regra única de `lib/textSearch`.

## UC-BUSCA-003 — Busca do aluno

**Fluxo principal:**

1. O aluno toca na lupa do portal e digita pelo menos 2 letras.
2. O sistema procura nas apostilas liberadas (por seção), na Biblioteca e nos avisos da turma, sem acento, e mostra até 50 resultados com o trecho e o termo marcado.
3. O resultado abre a unidade na seção certa, com o termo destacado (**Tirar destaque** limpa), o material da Biblioteca ou o aviso.

**Resultado esperado:** apostila bloqueada nunca aparece; a busca roda no aparelho e não grava nada; o termo fica no endereço (`?q=`).

## UC-PREVIA-001 — Abrir e encerrar a pré-visualização como aluno

**Atores:** professor e administrador com a permissão de materiais (`page.materials`); a Coordenação, a Secretaria e o Professor auxiliar não abrem.

**Resultado esperado:** **Ver como aluno** abre uma sessão de leitura de 60 minutos como um aluno virtual da turma (opcionalmente de um grupo), que não entra no cadastro e fica na Auditoria (`content_preview_started`). Ela acaba com o Sair, com a troca de senha, ao vencer, quando a turma sai do escopo da conta e ao restaurar um backup.

## UC-PREVIA-002 — O que a pré-visualização mostra

**Resultado esperado:** o portal da prévia é o de um aluno da turma sem exceções individuais: as apostilas, a Biblioteca, os avisos, o calendário, o sino, a Início e as provas abertas da turma (com o grupo escolhido, o que o grupo vê); a liberação e o aviso particulares de outro aluno não aparecem.

## UC-PREVIA-003 — Nada grava na pré-visualização

**Resultado esperado:** toda rota do portal fora da lista de leitura responde 403 `preview_read_only` com o token da prévia (presença, prova, caderno, anotação, progresso, fórum, Termos, Meus dados...); nas da lista, a memória do servidor fica igual e nada é gravado. O teste percorre todas as rotas do portal e falha quando aparece uma rota nova sem decisão.

## UC-PREVIA-004 — Telas da pré-visualização

**Resultado esperado:** o diálogo "Ver o portal como um aluno de <turma>" avisa que nada é gravado e deixa escolher o grupo; a faixa da prévia fica visível em todas as telas do portal, com **Sair da pré-visualização**; os botões que gravam aparecem desativados ("Desativado na pré-visualização") e a prova não começa. A sessão do painel continua a mesma.

## UC-CONTEUDO-002 — Imprimir ou salvar a apostila em PDF

**Resultado esperado:** no leitor, **Imprimir ou salvar em PDF** (e o Ctrl+P) imprime só a apostila: o cabeçalho com a escola e o curso, o título da unidade, o texto com as imagens e o rodapé "Material de uso dos alunos de <curso>", sem menu, caderno, fórum nem anotações. Em Editar curso, "Alunos podem imprimir ou salvar a apostila em PDF" (ligado por padrão, também nos cursos antigos) desligado tira o botão, e a impressão sai só com "Impressão desativada pela escola.".

## UC-CADERNO-002 — Levar o caderno

**Resultado esperado:** o Caderno mostra "Minhas notas por unidade", na ordem do curso, com o link para a unidade; **Imprimir caderno** sai com o cabeçalho da escola e **Baixar caderno (.txt)** gera o arquivo no aparelho (UTF-8, `caderno-<curso>-<data>.txt`). Só o próprio aluno vê o caderno dele; nota de unidade que saiu do curso continua guardada e em Meus dados. A busca do aluno também procura no que ele escreveu no caderno.
