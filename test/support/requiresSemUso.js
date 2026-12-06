// require que o arquivo não usa: o nome aparece só na própria declaração (fase 4, F1b e
// F1c; ENG-12). Usado pelo admin-rbac-catalog.test.js (roteadores da divisão do admin.js e
// do student.js) e pelo helpers-unicos.test.js (server.js, middlewares.js, proctoring.js,
// adminExamConfig.js e common.js). Olha só as declarações de topo no formato
// `const { a, b: c } = require('x');` e `const d = require('y');` (o `.campo` depois do
// require também), com o comentário de linha inteira fora da conta.
'use strict';

function unusedRequires(source) {
    const unused = [];
    const code = source.replace(/^\s*\/\/.*$/gm, '');
    for (const match of code.matchAll(/^const\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*require\([^)]*\)[^;\n]*;/gm)) {
        const names = match[1].startsWith('{')
            ? match[1].slice(1, -1).split(',').map(part => part.trim()).filter(Boolean).map(part => part.split(':').pop().trim())
            : [match[1]];
        const rest = code.slice(0, match.index) + code.slice(match.index + match[0].length);
        names.forEach(name => {
            // Uso: o nome sozinho, sem ser propriedade (a.nome), ou espalhado (...nome).
            const escaped = name.replace(/\$/g, '\\$');
            if (!new RegExp(`(?:(?<![\\w$.])|(?<=\\.\\.\\.))${escaped}(?![\\w$])`).test(rest)) unused.push(name);
        });
    }
    return unused;
}

module.exports = { unusedRequires };
