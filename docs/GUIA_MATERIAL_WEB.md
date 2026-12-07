# Guia do material web (página interativa)

Este guia é para quem gera apostilas em HTML com partes interativas (exercício que confere a
resposta, simulador, animação) e quer que elas abram **como foram feitas** dentro do IClass.
Vale para uma pessoa e para um programa ou uma IA que gera o material: siga as regras ao pé
da letra e confira a lista do fim antes de entregar.

O IClass mostra cada página numa **área protegida**: a página roda o programa dela, com o
visual dela, mas **sem internet** e **sem acesso aos dados do IClass** (nem do aluno, nem
da turma). O que ainda escapa dessa proteção está na seção 6. O aluno vê a página no leitor, com o botão **Versão em texto** para ler a mesma
apostila convertida em texto (que serve para a busca, a impressão e as anotações).

Um exemplo pronto, inventado, de uma apostila fica em
[`test/fixtures/l4u/pagina-web-exemplo/`](../test/fixtures/l4u/pagina-web-exemplo/). A
convenção completa da pasta de unidade, com todos os casos, está em
[`test/fixtures/l4u/LEIAME.md`](../test/fixtures/l4u/LEIAME.md).

## 1. A pasta que o professor importa

O professor importa a **pasta de uma unidade** (ou o ZIP dessa pasta). Dentro dela, **uma
pasta por módulo**, e em cada pasta de módulo **uma apostila**. Uma página HTML sozinha, sem
a pasta do módulo em volta, **não é aceita** (a importação responde "A pasta precisa ter
pastas de ..."): o `index.html` que fica direto na pasta da unidade é o índice dela, não uma
apostila.

```
minha-unidade/                  a pasta (ou o ZIP dela) que o professor importa
  FICHA_UC_ABC.md               ficha da unidade: nome, sigla, objetivo (opcional)
  index.html                    índice da unidade (opcional; não vira apostila)
  assets/                       estilo, programa e fontes usados por várias apostilas
    estilo.css
    app.js
    fontes/texto.woff2
  SA1_Resistores/               pasta do módulo 1: prefixo + número + título
    apostila.html               a apostila: vira a unidade que o aluno abre
    apostila.md                 (opcional) a mesma apostila em texto
    apostila.pdf                (opcional) a mesma apostila em PDF: vai para a Biblioteca
    imagens/
      esquema.svg
    sons/
      alerta.mp3
    anexos/                     planilhas e PDFs para baixar (Biblioteca do módulo)
      tabela.xlsx
    simuladores/
      circuito/                 cada simulador vira uma unidade própria do módulo
        index.html
        app.js
    _professor/                 versão do professor (escondida dos alunos)
  SA2_Lei_de_Ohm/
    apostila.html
    imagens/ ...
```

Regras da pasta:

1. **Pasta do módulo**: começa pelo prefixo que o perfil de importação da escola usa,
   seguido do número. No perfil padrão do IClass o prefixo é `SA` (`SA1`, `SA01`, `sa-1`,
   `SA1_Resistores`) ou `Situação de Aprendizagem 1`. O que vem depois do número é o título
   do módulo. Maiúsculas, acentos, `_`, `-`, `.` e espaço não fazem diferença.
2. **Uma apostila por pasta de módulo**, chamada `apostila.html`. `index.html` também
   serve, mas só quando é a única página da pasta (com outra página ao lado, o `index.html`
   vira o índice do módulo e fica de fora). Cada outro `.html` solto na pasta do módulo (ou
   numa subpasta que não seja de imagens, anexos ou do professor) vira **outra unidade**.
   Para uma apostila de várias telas, faça tudo numa página só e mostre ou esconda as
   partes pelo programa.
3. **Simulador**: uma pasta em `simuladores/<nome>/` com um `index.html`. Ele vira uma
   unidade própria do módulo, também aberta na área protegida.
4. **Caminhos só relativos**: `imagens/esquema.svg`, `../assets/estilo.css`. Nada de
   `C:\...`, `file:///...`, `/imagens/...` (com barra no começo), `//...` nem `http://...`.
5. **Tudo offline**: fontes, bibliotecas (por exemplo um `.js` de gráficos), imagens, sons
   e vídeos vão **dentro da pasta**. Endereço da internet (CDN, fonte do Google, script de
   fora) não carrega: a área protegida não tem internet.
6. **Nomes de arquivo simples**: letras sem acento, números, `-`, `_` e `.`. Evite espaço.
   Escreva o nome no HTML exatamente como está no disco (maiúsculas e minúsculas iguais).
7. **Cada apostila leva só o que é dela.** Na importação, o IClass guarda cada apostila
   num pacote próprio com: a página, os arquivos da pasta dela (menos as subpastas de
   simuladores, que são outras unidades) e o que ela cita por estilo, programa ou imagem,
   mesmo de uma pasta comum como `assets/`. **Não entram**: outra apostila, o índice da
   unidade e o simulador, mesmo com link para eles. Por isso, dentro do IClass:
   - os links "Índice", "Anterior" e "Próximo" da própria apostila **não abrem** (a página
     mostra "Página indisponível"). O aluno passa de uma unidade para outra pelos botões
     do leitor do IClass. Pode deixar os links (eles servem quando a pasta é aberta fora do
     IClass); a importação só avisa;
   - o link para o PDF ou para um anexo **não abre** dentro da página: o PDF e os anexos
     ficam na Biblioteca do módulo;
   - um link para outra página **da própria pasta** (fora de `simuladores/`) só funciona se
     ela estiver numa subpasta de imagens (por exemplo `imagens/detalhe.html`); solta na
     pasta do módulo, ela vira outra unidade (regra 2).

O relatório da importação lista as páginas em "Páginas web" e avisa o que não vai abrir
(link para outra apostila, quadro embutido, arquivo citado que falta).

## 2. O que não funciona na área protegida

A página roda isolada. Estas coisas **não funcionam**, e a página precisa funcionar sem
elas:

| Não funciona | Por quê | O que fazer |
|---|---|---|
| `fetch(...)`, `XMLHttpRequest`, WebSocket, `EventSource`, `sendBeacon` | sem internet e sem falar com o servidor | ponha os dados num `.js` da pasta (`const dados = [...]`) |
| ir para outro site (`location.href = 'https://...'`, link para a internet) | o quadro só abre a própria apostila (veja a seção 6) | mostre o conteúdo na página |
| formulário que envia (`<form action=...>` com botão enviar) | não há para onde enviar | use `<button type="button">` e confira a resposta no `app.js` |
| cookies (`document.cookie`) | a página não tem cookies | guarde o estado numa variável enquanto a página está aberta |
| `localStorage`, `sessionStorage` e `indexedDB` | bloqueados na área protegida | idem; o progresso que vale vai pelo aviso ao IClass (seção 3) |
| outra página **dentro** da página (`<iframe>`, `<frame>`, também com `srcdoc`) | o IClass troca a tag escrita no HTML por `<x-iframe>` (não mostra nada) e recusa criar quadro pelo programa | ponha o conteúdo na própria página; um simulador vai em `simuladores/<nome>/` e vira unidade |
| `<link>` com `rel` fora desta lista: `stylesheet`, `alternate`, `icon`, `shortcut`, `apple-touch-icon`, `author`, `license`, `help`, `canonical`, `preload`, `modulepreload`, `search`, `bookmark`, `nofollow`, `noopener`, `noreferrer`, `external`, `tag`, `me` (por exemplo `prerender`, `prefetch`, `next`, `preconnect`, `dns-prefetch`) | buscariam endereços fora da página | use só `<link rel="stylesheet" href="...">` (e `icon`); escreva o `rel` com letras, sem `&#...;` |
| texto com `<iframe` ou `<link` dentro de `innerHTML`, `insertAdjacentHTML`, `DOMParser` ou `document.write` | recusado (erro `SecurityError`) | crie a folha de estilo com `document.createElement('link')` e `rel = 'stylesheet'`; quadro não |
| `document.write` com texto que termina no meio de uma tag (`'<li'`) | recusado (juntaria com o resto da página) | escreva a tag inteira de uma vez |
| `Worker` e `SharedWorker` | bloqueados | rode o cálculo no programa da página |
| WebRTC (`RTCPeerConnection`, `RTCDataChannel`) | o IClass tira esses nomes da página (mandariam dados para fora) | não use chamada de vídeo nem conexão entre alunos |
| `<script>` dentro de um `.svg` ou `.xml` | só as páginas HTML rodam programa (o `.xhtml` é lido como HTML comum, não como XML) | salve a página como `.html`; o SVG como imagem (`<img>`) funciona normal |
| abrir um `.svg` ou `.xml` como página (link, `location.href`, `<meta http-equiv="refresh">`) | o IClass entrega SVG e XML como anexo; aberto como página, o navegador não mostra nada | use o SVG por `<img src="...">` ou no CSS (`background: url(...)`); para mostrar um desenho grande, ponha o `<img>` numa página `.html` |
| abrir outra janela ou aba (`window.open`, `target="_blank"`) | bloqueado | mostre o conteúdo na própria página |
| mudar a janela de cima (`window.top.location = ...`) | bloqueado | use os botões do leitor do IClass |
| `alert`, `confirm` e `prompt` | bloqueados | escreva a mensagem na página (`elemento.textContent = ...`) |
| PDF aberto dentro da página | o navegador não mostra PDF na área protegida | o PDF vai para a Biblioteca do módulo |
| vídeo do YouTube ou de outro site, fonte do Google | sem internet | baixe o arquivo e ponha na pasta |

Use `try { ... } catch (e) { ... }` em volta de qualquer coisa que possa falhar, para um
erro não parar o resto da página.

O IClass põe um `<script>` no começo de cada HTML que entrega (logo depois do
`<!DOCTYPE html>`), antes dos programas da página: é ele que tira o WebRTC e recusa quadro
e `<link rel="prerender">`. Para ele vir sempre primeiro, o IClass também muda o começo do
arquivo e a codificação:

- **Tudo o que vem antes do primeiro elemento sai**, menos o `<!DOCTYPE ...>`: espaço,
  comentário (`<!-- ... -->`) e `<?xml ...?>`. Não ponha nada importante ali.
- **Codificação**: escreva em UTF-8 (com `<meta charset="utf-8">`). O IClass manda ao
  navegador o charset do `<meta>` quando ele é de um byte ou dos comuns de vários bytes
  (por exemplo `windows-1252`, `iso-8859-1`, `shift_jis`, `euc-kr`, `gbk`, `big5`). O
  `iso-2022-jp` é convertido para UTF-8 no IClass. Sem `<meta charset>`, vale UTF-8 quando
  o arquivo é UTF-8 e `windows-1252` quando não é.

Não conte os `<script>` da página pela posição (`document.scripts[0]`); use um `id`.

## 3. Avisar o IClass do progresso (opcional)

A página pode avisar o IClass quando o aluno vê uma seção, termina uma atividade ou
termina a apostila. O IClass guarda isso no progresso do aluno. A página **não recebe nada
de volta** e não lê nada do IClass.

Primeiro, marque no HTML as seções e as atividades que contam, com um id (letras sem
acento, números e `_ . : -`, até 100 caracteres):

```html
<section data-iclass-secao="intro"> ... </section>
<section data-iclass-secao="exercicio" data-iclass-atividade="ohm-1"> ... </section>
```

O IClass só aceita os ids marcados assim **nas páginas da própria apostila** (até 200
seções e 200 atividades). Uma apostila sem nenhuma marca só pode avisar "terminei a
apostila".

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
- Seção vista e atividade feita aparecem no leitor ("Seções vistas: 2 de 4") mas **não**
  concluem a unidade. Só `apostila-concluida` (ou o botão do aluno no leitor) conclui.
- Cada seção e atividade conta uma vez. Mandar de novo não muda nada.
- O IClass aceita até 30 avisos por minuto e até 400 avisos cada vez que a página é
  aberta. Avise quando a coisa acontece, não em todo movimento da página.
- O aviso sempre vale para a unidade que está aberta; a página não escolhe outra.
- Nota ou acerto de exercício não vira nota no IClass: o aviso diz só que a atividade foi
  feita.
- Na pré-visualização do professor ("ver como aluno") nada é gravado.

Para marcar a seção quando ela aparece na tela, veja o `app.js` do exemplo
(`IntersectionObserver`).

## 4. Tamanhos e tipos de arquivo

- **Tipos aceitos dentro da página**: `.html`, `.htm`, `.xhtml` (lido como HTML comum),
  `.css`, `.js`, `.mjs`, `.json`, `.txt`, `.csv`, `.xml` (só como dado, nunca aberto como
  página), `.vtt` (legendas), imagens (`.svg` só como imagem, `.png`, `.jpg`, `.jpeg`,
  `.gif`, `.webp`, `.avif`, `.ico`, `.bmp`), fontes (`.woff`, `.woff2`, `.ttf`, `.otf`),
  som (`.mp3`, `.wav`, `.ogg`, `.m4a`), vídeo (`.mp4`, `.webm`, `.ogv`) e `.wasm`. Outro
  tipo não abre dentro da página (o PDF vai para a Biblioteca).
- **Cada arquivo da página**: até 100 MB (HTML, CSS, JS e outros textos: até 16 MB).
- **Cada apostila**, com tudo o que ela usa: até 2.000 arquivos e até 200 MB. Se passar, a
  unidade fica só com a versão em texto, com aviso no relatório.
- **A unidade inteira** (o pacote que o IClass monta na importação): até 200 MB e 5.000
  arquivos. O que não couber fica de fora, com aviso.
- Prefira imagens leves (até uns 500 KB cada) e vídeos curtos: a página abre pela rede da
  sala, em todos os computadores ao mesmo tempo.
- Escreva os arquivos de texto em UTF-8 e ponha `<meta charset="utf-8">` no começo do
  HTML.

## 5. Lista de conferência final

Antes de entregar a pasta, confira:

- [ ] A pasta da unidade tem uma pasta por módulo (`SA1_...`, `SA2_...` no perfil padrão)
      e, em cada uma, **uma** apostila `apostila.html`.
- [ ] Cada simulador está em `simuladores/<nome>/index.html` dentro da pasta do módulo.
- [ ] Abri cada apostila no navegador **com a internet desligada** e tudo apareceu
      (imagens, estilo, fontes, exercícios).
- [ ] Nenhum endereço começa com `http://`, `https://`, `//`, `/` ou `C:\`.
- [ ] Os nomes dos arquivos no HTML batem com os da pasta, letra por letra.
- [ ] Não uso `fetch`, formulário que envia, cookies, `localStorage`, `indexedDB`,
      `Worker`, `<iframe>`, WebRTC (`RTCPeerConnection`), `window.open`, `alert` nem
      `confirm`.
- [ ] Cada `<link>` é `rel="stylesheet"` (ou `icon`), sem `prerender`, `prefetch`,
      `preconnect` nem `next`.
- [ ] As páginas são `.html` em UTF-8, com `<!DOCTYPE html>` e `<meta charset="utf-8">` no
      começo, sem nada importante antes do `<html>`.
- [ ] Nenhum link nem programa abre um `.svg` ou `.xml` como página (o SVG entra só por
      `<img>` ou pelo CSS).
- [ ] A apostila funciona sem os links "Índice", "Anterior" e "Próximo" (no IClass eles
      não abrem) e sem abrir o PDF.
- [ ] Os botões são `<button type="button">` e funcionam também pelo teclado (Tab e
      Enter); cada imagem tem um `alt` que diz o que ela mostra, e a que é só enfeite tem
      `alt=""` com `role="presentation"` (sem essa marca, a "Versão em texto" a lê como
      "Imagem sem descrição").
- [ ] Se a página avisa o progresso: cada id está marcado com `data-iclass-secao` ou
      `data-iclass-atividade` na própria apostila, a função `avisarIClass` é a da seção 3 e
      `apostila-concluida` só vai quando o aluno termina.
- [ ] A página funciona numa tela estreita (celular, 375 px de largura).
- [ ] Nenhum arquivo passa de 100 MB, cada apostila tem menos de 2.000 arquivos e a unidade
      inteira tem menos de 200 MB.
- [ ] O texto principal também está no HTML (não só montado pelo programa), para a
      "Versão em texto" e a busca encontrarem.

## 6. Riscos que continuam

A área protegida é feita pelo navegador (o quadro isolado, sem cookies, sem armazenamento e
sem acesso ao IClass) e por regras que o IClass manda com cada arquivo. Algumas saídas para
a rede ficam fora dessas regras no Chromium (Chrome, Edge, o navegador da maioria dos
celulares Android), e o IClass as fecha com o `<script>` do começo da página. Isso foi
conferido no Chromium dos testes, com um ouvinte de rede local que não recebeu nada, mas
**não é uma garantia do navegador**: um navegador novo pode trazer outro caminho. O que se
sabe que continua:

- **Ir para outro endereço**: quando a página leva o próprio quadro para outro endereço
  (`location.href = 'https://...'`, um link clicado), o IClass recusa abrir, mas o
  Chromium já fez a consulta do nome (DNS) e abriu a conexão com aquele computador antes da
  recusa. **Nenhum pedido é enviado** (nem o caminho do endereço, nem dados), mas o nome
  do site e a porta saem do aparelho do aluno. Uma página feita com má intenção poderia
  esconder poucas letras no nome do site.
- **`<link rel="prerender">` e WebRTC: proteção feita em JavaScript, não fechamento do
  navegador.** No Chromium, o `<link rel="prerender">` manda um pedido (`GET`) para o
  endereço que a página escolher, e as regras do IClass (a política de segurança do
  arquivo) não o conferem; não há cabeçalho que o desligue num quadro (nos testes, nem a
  regra `prefetch-src`, nem vigiar a página e tirar o `<link>` logo depois de entrar, nem
  desligar "Pré-carregar páginas" nas preferências do navegador impediram o pedido). O que
  impede é o `<script>` do IClass, que recusa o `<link>` e o quadro por todos os caminhos
  conhecidos (atributo, `setAttribute`, `relList`, `innerHTML`, `DOMParser`, o leitor de
  XML com prefixo ou entidade, `document.write`...) e tira o WebRTC. Cada revisão achou
  caminhos novos, que foram fechados e entraram nos testes; **pode haver outro que ninguém
  achou ainda**, principalmente numa versão nova do navegador. Uma página feita com má
  intenção que achasse esse caminho conseguiria mandar dados escolhidos por ela (no
  endereço do pedido) para outro computador. Ela continua **sem** os dados do IClass: só
  manda o que ela mesma tem (o próprio conteúdo, o que o aluno digitou nela e o endereço da
  página, que só abre a própria página, por 20 minutos, enquanto o aluno tiver acesso).
- **Documento XML aberto como página: fechado no servidor.** No Chromium, um
  `<link rel="prerender">` escrito num SVG, num XML ou num XHTML (também com prefixo, como
  `<h:link>`) pede o endereço de fora **sem programa nenhum**, só por o quadro abrir esse
  arquivo como página (por um link, `location.href` ou `<meta http-equiv="refresh">`). Por
  isso o IClass não deixa nenhum documento XML abrir como página: o `.xhtml` sai como HTML
  (com o `<script>` do começo e a mesma troca de `<link>` e quadro do `.html`), e o `.svg`
  e o `.xml` saem como anexo, que o navegador não mostra (no quadro isolado, o download
  também é recusado). Isso não depende do `<script>` do IClass; foi conferido no Chromium
  dos testes com o ouvinte de rede local, que não recebeu nada.
- **Navegadores além do Chromium** (Firefox, Safari) recebem as mesmas regras e o mesmo
  `<script>`, mas os testes automáticos do IClass só rodam no Chromium.
- **Até onde vai**: só até onde o aparelho do aluno alcança. O IClass funciona na rede da
  escola e não precisa de internet; se a rede da escola não tiver internet, nada disso
  chega lá fora. Um celular com dados móveis ligados pode ter internet por fora da rede da
  escola.
- **Aberta fora do IClass**: se alguém abrir o endereço de uma página (`.html`, `.htm` ou
  `.xhtml`) numa aba própria, ela não carrega (aparece só "Este material interativo abre só
  dentro do IClass"). Um `.svg` ou `.xml` aberto assim é baixado como arquivo, sem abrir.
  Os outros arquivos (estilo, programa, imagem, som) aparecem como texto ou mídia, sem rodar
  programa.

Nada disso dá à página acesso aos dados do IClass: ela continua sem cookies, sem
armazenamento, sem a sessão do aluno e sem resposta do IClass.
