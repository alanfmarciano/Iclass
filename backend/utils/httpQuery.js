// Leitor da query string do servidor (app.set('query parser') do createApp em server.js;
// saiu de lá na fase 4, D0b, para o server.js não passar do teto de linhas da R8).
// Parâmetro repetido (?email=a&email=b) vira o último valor, sempre texto: com a lista, 9
// rotas do professor respondiam 500 ao chamar .trim() (ENG-03). Mesma forma do leitor
// 'simple' do Express 5 (objeto sem protótipo, sem aninhamento).
function parseQueryLastValue(queryString) {
    const out = Object.create(null);
    if (!queryString) return out;
    for (const [key, value] of new URLSearchParams(String(queryString))) out[key] = value;
    return out;
}

module.exports = { parseQueryLastValue };
