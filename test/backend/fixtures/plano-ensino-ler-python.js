// Testes do motor do Plano de Ensino: lê o texto do JSON como o json.load do Python. O JSON.parse
// não separa 80.0 de 80, e o gerador sim ("80.0 horas", erro V01; legenda "E4.0"). Cada número
// escrito com ponto ou expoente vira, antes do parse, um texto marcado, e o reviver o troca por
// NumeroDecimal (do motor, texto.mjs) se o valor for inteiro.
const MARCA_DECIMAL = '\u0000decimal:';
const RE_TOKEN = /"(?:[^"\\]|\\[\s\S])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function lerComoPython(texto, NumeroDecimal) {
    const marcado = texto.replace(RE_TOKEN, t => (t[0] !== '"' && /[.eE]/.test(t) ? `"\\u0000decimal:${t}"` : t));
    return JSON.parse(marcado, (_k, v) => {
        if (typeof v !== 'string' || !v.startsWith(MARCA_DECIMAL)) return v;
        const x = Number(v.slice(MARCA_DECIMAL.length));
        return Number.isInteger(x) ? new NumeroDecimal(x) : x;
    });
}

// O contrário, para comparar com o esperado/: o json.dump do gerador grava 4.0, que o JSON.parse
// do esperado lê como 4. Troca cada NumeroDecimal pelo número.
function comoJson(v) {
    if (Array.isArray(v)) return v.map(comoJson);
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, comoJson(x)]));
    }
    return v && typeof v === 'object' && v.constructor && v.constructor.name === 'NumeroDecimal' ? v.valor : v;
}

module.exports = { comoJson, lerComoPython };
