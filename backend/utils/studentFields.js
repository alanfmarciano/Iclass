// Campos comuns da entrada das rotas do aluno (fase 2, H9b: ENG-03). Eram do student.js;
// na divisão por domínio (fase 4, F1c; ENG-11, decisão D10 do G5) os roteadores do aluno
// (studentSession, studentExam, studentContent e forum) usam daqui, em vez de uma cópia
// em cada arquivo.
//
// O schema confere tipo e tamanho (utils/inputSchema.js) e responde 400
// { success:false, error, field }; a presença de cada campo continua com a rota, com as
// mensagens de antes. Escritos a partir do que as telas mandam (web/src): identificadores
// que a tela pode mandar vazios ou null (prova sem aplicação, aluno sem curso) aceitam null.
const { KEY_PATTERN, either, num, str } = require('./inputSchema.js');

const emailField = (label = 'e-mail') => str({ max: 254, nullable: true, label });
const passwordField = (label = 'senha') => str({ max: 200, trim: false, nullable: true, label });
const courseField = () => str({ max: 100, nullable: true, label: 'curso' });
const classField = () => str({ max: 200, nullable: true, label: 'turma' });
const idField = (label) => str({ max: 100, nullable: true, label });
const unitKeyField = (label = 'unidade') => str({ max: 200, pattern: KEY_PATTERN, nullable: true, label });
// Versão da configuração da prova: a data ISO de cfg.updatedAt (ou um número, em
// registro antigo), sempre comparada como veio.
const examConfigVersionField = () => either([str({ max: 64 }), num()], { nullable: true, label: 'versão da prova' });

module.exports = {
    emailField,
    passwordField,
    courseField,
    classField,
    idField,
    unitKeyField,
    examConfigVersionField,
};
