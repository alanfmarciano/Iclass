// ---------------------------------------------------------------------------
// Portal do aluno (e o fórum, que o painel do professor também usa): este arquivo só monta
// os roteadores, na ordem em que o Express os tenta (contrato K5 do G5). Rota nova vai para
// o arquivo do domínio (student<Domínio>.js ou forum.js) ou para um roteador novo montado
// numa linha do bloco da trilha, sem mover as linhas que já existem. O server.js continua
// montando só este arquivo, no mesmo lugar (depois de studentMessages e antes de admin).
//
// Divisão por domínio (fase 4, F1c; ENG-11, decisão D10 do G5): as rotas que moravam no
// corpo deste arquivo foram para 4 roteadores, sem mudar comportamento:
// - studentSession.js: presença do ping, sair, turmas abertas para cadastro, estado da
//   turma, cadastro, Minha conta, matrícula, login, recuperação e troca de senha;
// - studentExam.js: aplicações abertas, sincronização da prova, começar tentativa,
//   reportar questão, pedido de revisão, envio e histórico das entregas;
// - studentContent.js: Biblioteca, avisos, calendário, progresso, sino, painel do aluno,
//   acesso às unidades, Meu caderno e anotações;
// - forum.js: /api/forum*, as dúvidas do aluno e a moderação do painel (/api/admin/forum/*).
// Nenhuma rota de um roteador atende um pedido de outro (caminhos diferentes, e o
// router.use('/api/forum') vale só para as rotas do fórum, que ficam todas depois dele):
// juntar as rotas por domínio não muda quem responde (test/backend/rotas-ordem.test.js
// confere a pilha inteira contra a fixture da J4). readJSON e writeJSON saíram: a leitura é
// db.memory.<coleção> e a gravação, db.save() completo, como antes (D12).
// ---------------------------------------------------------------------------
const express = require('express');
const router = express.Router();
const { createStudentSessionRouter } = require('./studentSession.js');
const { createStudentExamRouter } = require('./studentExam.js');
const { createStudentContentRouter } = require('./studentContent.js');
const { createForumRouter } = require('./forum.js');

router.use(createStudentSessionRouter());
router.use(createStudentExamRouter());
router.use(createStudentContentRouter());
router.use(createForumRouter());

module.exports = router;
