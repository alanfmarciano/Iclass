// Simulador sintético: mostra o tipo do valor digitado.
document.getElementById('converter').addEventListener('click', function () {
  var valor = document.getElementById('valor').value
  var tipo = /^-?\d+$/.test(valor) ? 'int' : /^-?\d+\.\d+$/.test(valor) ? 'float' : 'str'
  document.getElementById('saida').textContent = tipo
})
