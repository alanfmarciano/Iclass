// Esperas por estado para a e2e (fase 3, A23; ENG-14): no lugar de page.waitForTimeout(N),
// o teste espera o pedido que importa chegar ao servidor e voltar. Assim o teste não fica
// lento numa máquina rápida nem quebra numa máquina lenta. A guarda
// test/backend/test-sem-pausas.test.js reprova pausa fixa de 700 ms ou mais sem o
// comentário "// pausa necessária: <motivo>".

function caminhoDe(url) {
    try { return new URL(url).pathname; } catch (e) { return String(url || ''); }
}

// Conta as respostas que voltam para um caminho da API (ex.: '/api/student/sync') a partir
// de agora. contador.total() diz quantas chegaram; contador.esperar(n) resolve quando
// chegarem n (contadas desde a criação) e rejeita depois de `timeout` ms dizendo quantas
// vieram. contador.parar() tira o ouvinte da página. `filtro(response)` opcional escolhe
// quais respostas contam (por exemplo, só as que levam uma resposta do aluno).
function contarRespostas(page, caminho, { filtro = null } = {}) {
    let total = 0;
    const esperando = [];
    const avisar = () => {
        for (let index = esperando.length - 1; index >= 0; index -= 1) {
            if (total >= esperando[index].quantas) {
                const item = esperando.splice(index, 1)[0];
                clearTimeout(item.timer);
                item.resolve(total);
            }
        }
    };
    const ouvir = async response => {
        if (caminhoDe(response.url()) !== caminho) return;
        if (filtro && !(await Promise.resolve(filtro(response)).catch(() => false))) return;
        total += 1;
        avisar();
    };
    page.on('response', ouvir);
    return {
        total: () => total,
        esperar(quantas = 1, { timeout = 30000 } = {}) {
            if (total >= quantas) return Promise.resolve(total);
            return new Promise((resolve, reject) => {
                const item = { quantas, resolve, timer: null };
                item.timer = setTimeout(() => {
                    const index = esperando.indexOf(item);
                    if (index >= 0) esperando.splice(index, 1);
                    reject(new Error(`esperava ${quantas} resposta(s) de ${caminho} em ${timeout} ms; chegaram ${total}`));
                }, timeout);
                esperando.push(item);
            });
        },
        parar() { page.off('response', ouvir); },
    };
}

// Atalho para uma resposta só: crie antes da ação que dispara o pedido e espere depois.
//   const salvo = esperarResposta(page, '/api/student/autosave-progress');
//   await botao.click();
//   await salvo;
function esperarResposta(page, caminho, opcoes = {}) {
    const contador = contarRespostas(page, caminho, opcoes);
    return contador.esperar(1, opcoes).finally(() => contador.parar());
}

module.exports = { contarRespostas, esperarResposta };
