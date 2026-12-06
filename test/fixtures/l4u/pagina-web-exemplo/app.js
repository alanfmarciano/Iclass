// Programa próprio da página. Roda numa área protegida: sem internet, sem cookies, sem
// localStorage e sem abrir janelas. A única conversa com o IClass é o postMessage abaixo.
(function () {
  'use strict';

  // Avisa o IClass do progresso. O IClass confere o formato e os ids e nunca responde.
  function avisarIClass(tipo, id) {
    if (window.parent === window) return; // aberta fora do IClass: não há a quem avisar
    window.parent.postMessage({ iclass: 'progresso', v: 1, tipo: tipo, id: id }, '*');
  }

  // Cada seção com data-iclass-secao avisa uma vez, quando aparece na tela.
  var vistas = {};
  function marcarVista(secao) {
    var id = secao.getAttribute('data-iclass-secao');
    if (!id || vistas[id]) return;
    vistas[id] = true;
    avisarIClass('secao-vista', id);
  }
  var secoes = document.querySelectorAll('[data-iclass-secao]');
  if ('IntersectionObserver' in window) {
    var observador = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (entrada) { if (entrada.isIntersecting) marcarVista(entrada.target); });
    }, { threshold: 0.3 });
    secoes.forEach(function (secao) { observador.observe(secao); });
  } else {
    secoes.forEach(marcarVista);
  }

  // O exercício: confere a resposta aqui mesmo, sem enviar nada para lugar nenhum.
  var resposta = document.getElementById('resposta');
  var resultado = document.getElementById('resultado');
  document.getElementById('conferir').addEventListener('click', function () {
    var valor = Number(String(resposta.value).replace(',', '.'));
    if (valor === 15) {
      resultado.textContent = 'Certo! 5 × 3 = 15 volts.';
      resultado.className = 'certo';
      avisarIClass('atividade-concluida', 'ohm-1');
    } else {
      resultado.textContent = 'Ainda não. Multiplique a resistência pela corrente.';
      resultado.className = 'errado';
    }
  });
  resposta.addEventListener('keydown', function (evento) {
    if (evento.key === 'Enter') document.getElementById('conferir').click();
  });

  document.getElementById('terminei').addEventListener('click', function () {
    avisarIClass('apostila-concluida', 'fim');
  });
})();
