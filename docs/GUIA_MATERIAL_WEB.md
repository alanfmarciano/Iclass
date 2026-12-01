# Guia do material web (página interativa)

Este guia é para quem monta uma apostila em HTML com partes interativas (exercício que
confere a resposta, simulador, animação) e quer que ela abra **como foi feita** dentro do
IClass.

O IClass mostra essa página numa **área protegida**: a página roda o programa dela, com o
visual dela, mas **sem internet** e **sem acesso aos dados do IClass** (nem do aluno, nem da
turma). O aluno vê a página no leitor, com o botão **Versão em texto** para ler a mesma
apostila convertida em texto (que serve para a busca, a impressão e as anotações).

Um exemplo pronto, inventado, fica em
[`test/fixtures/l4u/pagina-web-exemplo/`](../test/fixtures/l4u/pagina-web-exemplo/).

## 1. Como montar a pasta

Uma pasta por apostila, com tudo o que a página usa dentro dela:

```
minha-apostila/
  index.html          a página de entrada (o que abre primeiro)
  estilo.css          o visual da página
  app.js              o programa da página (exercícios, simulador)
  imagens/
    esquema.svg
    foto.jpg
  sons/
    alerta.mp3
```

Regras:

1. **A entrada** é o `index.html`. Sem ele, vale o `.html` mais perto da raiz da pasta. Na
   pasta de uma unidade (veja [`test/fixtures/l4u/LEIAME.md`](../test/fixtures/l4u/LEIAME.md)),
   a apostila pode se chamar `apostila.html`, do jeito de sempre.
2. **Caminhos só relativos**: `imagens/esquema.svg`, `../comum/estilo.css`. Nada de
   `C:\...`, `file:///...`, `/imagens/...` (com barra no começo) nem `http://...`.
3. **Tudo offline**: fontes, bibliotecas (por exemplo um `.js` de gráficos), imagens, sons
   e vídeos vão **dentro da pasta**. Um endereço da internet não abre: a área protegida não
   tem internet.
4. **Nomes de arquivo simples**: letras sem acento, números, `-`, `_` e `.`. Evite espaço.
   Escreva o nome no HTML exatamente como está no disco (maiúsculas e minúsculas iguais).
5. Na pasta de uma unidade, o estilo e o programa podem ficar numa pasta comum (por
   exemplo `assets/`) e ser usados por várias apostilas: o IClass leva junto o que cada
   página cita.

Quando a pasta da unidade é importada, o IClass guarda cada página interativa num ZIP com o
nome terminado em `.pagina-web.zip`, ligado à unidade. O relatório da importação lista as
páginas em "Páginas web".

## 2. O que não funciona na área protegida

A página roda isolada. Estas coisas **não funcionam** e a página precisa funcionar sem
elas:

| Não funciona | Por quê | O que fazer |
|---|---|---|
| `fetch(...)`, `XMLHttpRequest`, WebSocket | sem internet e sem falar com o servidor | ponha os dados num `.js` da pasta (`const dados = [...]`) |
| formulário que envia (`<form action=...>` com botão enviar) | não há para onde enviar | use `<button type="button">` e confira a resposta no `app.js` |
| cookies (`document.cookie`) | a página não tem cookies | guarde o estado numa variável enquanto a página está aberta |
| `localStorage` e `sessionStorage` | bloqueados na área protegida | idem; o progresso que vale vai pelo aviso ao IClass (seção 3) |
| abrir outra janela ou aba (`window.open`, `target="_blank"`) | bloqueado | mostre o conteúdo na própria página |
| mudar a janela de cima (`window.top.location = ...`) | bloqueado | use links entre as páginas da própria pasta |
| `alert`, `confirm` e `prompt` | bloqueados | escreva a mensagem na página (`elemento.textContent = ...`) |
| vídeo do YouTube ou outro site, fonte do Google | sem internet | baixe o arquivo e ponha na pasta |

Use `try { ... } catch (e) { ... }` em volta de qualquer coisa que possa falhar, para um
erro não parar o resto da página.

## 3. Avisar o IClass do progresso (opcional)

A página pode avisar o IClass quando o aluno vê uma seção, termina uma atividade ou
termina a apostila. O IClass guarda isso no progresso do aluno. A página **não recebe
nada de volta**.

Primeiro, marque no HTML as seções e as atividades que contam, com um id (letras sem
acento, números e `_ . : -`, até 100 caracteres):

```html
<section data-iclass-secao="intro"> ... </section>
<section data-iclass-secao="exercicio" data-iclass-atividade="ohm-1"> ... </section>
```

O IClass só aceita os ids que estão marcados assim na página (até 200 de cada). Uma página
sem nenhuma marca só pode avisar "terminei a apostila".

Depois, copie esta função para o seu `app.js` e chame quando for a hora:

```js
// Avisa o IClass do progresso. tipo: 'secao-vista', 'atividade-concluida' ou
// 'apostila-concluida'. id: o mesmo do data-iclass-secao ou data-iclass-atividade.
function avisarIClass(tipo, id) {
  if (window.parent === window) return; // página aberta fora do IClass
  window.parent.postMessage({ iclass: 'progresso', v: 1, tipo: tipo, id: id }, '*');
}

// Exemplos:
avisarIClass('secao-vista', 'intro');            // o aluno chegou à seção "intro"
avisarIClass('atividade-concluida', 'ohm-1');    // acertou o exercício "ohm-1"
avisarIClass('apostila-concluida', 'fim');       // terminou: marca a unidade como concluída
```

Regras do aviso:

- O formato é exatamente esse (as quatro chaves, `v: 1`). Qualquer outra coisa é ignorada.
- Cada seção e atividade conta uma vez. Mandar de novo não muda nada.
- O IClass aceita até 30 avisos por minuto de uma página aberta.
- O aviso sempre vale para a unidade que está aberta; a página não escolhe outra.
- Na pré-visualização do professor ("ver como aluno") nada é gravado.

Para marcar a seção quando ela aparece na tela, veja o `app.js` do exemplo
(`IntersectionObserver`).

## 4. Tamanhos e tipos de arquivo

- **Tipos aceitos dentro da página**: `.html`, `.htm`, `.css`, `.js`, `.mjs`, `.json`,
  `.txt`, `.csv`, `.xml`, `.vtt` (legendas), imagens (`.svg`, `.png`, `.jpg`, `.jpeg`,
  `.gif`, `.webp`, `.avif`, `.ico`, `.bmp`), fontes (`.woff`, `.woff2`, `.ttf`, `.otf`),
  som (`.mp3`, `.wav`, `.ogg`, `.m4a`), vídeo (`.mp4`, `.webm`, `.ogv`), `.pdf` e `.wasm`.
  Outro tipo não abre dentro da página.
- **Cada arquivo**: até 100 MB.
- **A página inteira**: até 2.000 arquivos. Na importação, a página com tudo o que ela usa
  precisa caber no limite de um arquivo do pacote; se passar, a unidade fica só com a
  versão em texto, com aviso no relatório.
- Prefira imagens leves (até uns 500 KB cada) e vídeos curtos: a página abre pela rede da
  sala, em todos os computadores ao mesmo tempo.
- Escreva os arquivos de texto em UTF-8 e ponha `<meta charset="utf-8">` no começo do
  HTML.

## 5. Lista de conferência final

Antes de entregar a pasta, confira:

- [ ] A página de entrada se chama `index.html` (ou `apostila.html` na pasta da unidade).
- [ ] Abri a página no navegador **com a internet desligada** e tudo apareceu (imagens,
      estilo, fontes, exercícios).
- [ ] Nenhum endereço começa com `http://`, `https://`, `//`, `/` ou `C:\`.
- [ ] Os nomes dos arquivos no HTML batem com os da pasta, letra por letra.
- [ ] Não uso `fetch`, formulário que envia, cookies, `localStorage`, `window.open`,
      `alert` nem `confirm`.
- [ ] Os botões são `<button type="button">` e funcionam também pelo teclado (Tab e
      Enter); cada imagem tem um `alt`.
- [ ] Se a página avisa o progresso: cada id está marcado com `data-iclass-secao` ou
      `data-iclass-atividade`, e a função `avisarIClass` é a da seção 3.
- [ ] A página funciona numa tela estreita (celular, 375 px de largura).
- [ ] Nenhum arquivo passa de 100 MB e a pasta tem menos de 2.000 arquivos.
- [ ] O texto principal também está no HTML (não só montado pelo programa), para a
      "Versão em texto" e a busca encontrarem.
