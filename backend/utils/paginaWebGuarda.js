// Guarda da página web isolada (fase 4, AG9c, rodadas 2 e 3): o <script> que o servidor põe
// na frente de todo HTML da página, antes de qualquer programa dela (quem garante que ele
// vem primeiro é paginaWebHtml.js, que reescreve o começo do arquivo).
//
// Por que existe: a CSP e o sandbox fecham fetch, XHR, imagem, fonte, quadro com endereço e
// formulário, mas no Chromium três caminhos passam por fora deles:
// - o WebRTC (RTCPeerConnection), que manda UDP (STUN/TURN) para qualquer endereço;
// - o <link rel="prerender"> (NoState Prefetch), que manda um GET com o endereço que a página
//   escolher; a CSP não o confere;
// - um quadro srcdoc criado pela página: a política frame-src não vale para ele, e o programa
//   dele roda numa janela nova, sem esta guarda (com o WebRTC de volta).
// A guarda, então:
// 1. tira da janela tudo o que começa por RTC (e o FencedFrameConfig e o XSLTProcessor), com
//    propriedade que não se apaga nem se troca;
// 2. recusa criar quadro (iframe, frame, fencedframe, portal) por qualquer caminho do
//    programa: createElement, createElementNS, createDocument, customElements.define com
//    extends, e texto com '<iframe' ou '<link' passado a innerHTML, outerHTML,
//    insertAdjacentHTML, setHTML, setHTMLUnsafe, parseHTMLUnsafe, createContextualFragment,
//    DOMParser, document.write e execCommand (o texto escrito por document.write também não
//    pode terminar no meio de uma tag, para não juntar com o que vem depois);
// 3. só deixa no rel de um <link> as palavras de REL_PERMITIDOS (sem prerender, prefetch,
//    next, preconnect, dns-prefetch...), por qualquer caminho: rel, relList (add, toggle,
//    replace, value), setAttribute, setAttributeNS, setAttributeNode, Attr.value, nodeValue,
//    textContent e attributes.setNamedItem; e o srcdoc de um quadro não muda.
// O que vem escrito no próprio HTML (o <iframe> e o <link> estáticos) o servidor já tratou
// (paginaWebHtml.js). A página não acha as funções originais em outra janela: quadro ela não
// cria, Worker cai no worker-src 'none', <object> no object-src 'none' e janela nova no
// sandbox sem allow-popups. As funções e expressões que a guarda usa são guardadas antes de
// qualquer programa da página (Reflect.apply e RegExp.prototype.exec), e cada valor é
// convertido uma vez só: o que foi conferido é o que vai para o navegador.
//
// Isto é uma defesa feita em JavaScript, não uma garantia do navegador: o que está provado é o
// que o e2e e o teste do navegador provam (pagina-web.spec.js). O que continua fora do alcance
// está em docs/GUIA_MATERIAL_WEB.md, "Riscos que continuam".
'use strict';

// Palavras aceitas no rel de um <link> (a mesma lista vale para o HTML estático no servidor).
// preload e modulepreload passam: o navegador confere a CSP do tipo pedido.
const REL_PERMITIDOS = Object.freeze([
    'stylesheet', 'alternate', 'icon', 'shortcut', 'apple-touch-icon', 'author', 'license',
    'help', 'canonical', 'preload', 'modulepreload', 'search', 'bookmark', 'nofollow',
    'noopener', 'noreferrer', 'external', 'tag', 'me',
]);

// O corpo da guarda. Roda no navegador (como texto, em GUARD_SCRIPT); aqui só é escrita. O
// texto dela é só ASCII e sem comentário (entra no HTML em qualquer codificação: um byte acima
// de 127 num Shift_JIS, por exemplo, comeria o caractere seguinte) e sem '<!--', '<script' nem
// '</script' (o <script> da guarda não pode fechar antes). Na ordem: (0) aberta fora de um
// quadro (alguém abriu o endereço numa aba), a página para de carregar ali e mostra só um
// aviso: no alto da janela ela poderia navegar a si mesma e usar as regras de especulação
// (<script type="speculationrules">), que só valem para a janela de cima; (1) WebRTC e outras
// janelas para fora; (2) quadros; (3) rel do <link>; o valor de um atributo já posto no
// elemento passa pelo setter de Attr.value, nodeValue e textContent. No leitor de XML (documento que não
// é HTML: new Document(), createDocument, DOMParser de XML, e o innerHTML dentro deles) o
// nome da tag pode vir com prefixo ('<h:link xmlns:h=...>' cria um HTMLLinkElement) e uma
// entidade da DTD ('<!ENTITY e "&#60;link ...">') monta a tag sem o texto '<link' aparecer:
// ali vale MARCACAO_XML, mais fechada (xmlContext; na dúvida, XML). As listas de argumentos
// que a guarda monta usam put (defineProperty), nunca 'lista[i] = v', para não passar por um
// setter que a página ponha em Array.prototype. Rodada 4.
/* eslint-disable no-var, prefer-rest-params, func-names */
function guardaDaPaginaWeb(relPermitidos) {
    'use strict';
    var w = window;
    if (w.top === w) {
        w.stop();
        var aviso = document.createElement('p');
        aviso.textContent = 'Este material interativo abre s\u00f3 dentro do IClass.';
        document.documentElement.appendChild(aviso);
        return;
    }
    var O = Object;
    var def = O.defineProperty;
    var getDesc = O.getOwnPropertyDescriptor;
    var apply = Reflect.apply;
    var exec = RegExp.prototype.exec;
    var S = String;
    var DE = DOMException;
    var WS = WeakSet;
    var wsAdd = WS.prototype.add;
    var wsHas = WS.prototype.has;
    var relLists = new WS();
    var REL_OK = new RegExp('^(?:' + relPermitidos + ')$', 'i');
    var TOKEN = /[^\t\n\f\r ]+/g;
    var QUADRO = /(?:^|:)(?:i?frame|fencedframe|portal)$/i;
    var QUADRO_OU_LINK = /(?:^|:)(?:i?frame|fencedframe|portal|link)$/i;
    var MARCACAO = /<(?:i?frame|fencedframe|portal|link)/i;
    var MARCACAO_XML = /<[^\t\n\f\r <>\/!?]*(?:i?frame|fencedframe|portal|link)|<!ENTITY/i;
    var TAG_ABERTA = /<[A-Za-z]*$/;
    var REL = /(?:^|:)rel$/i;
    var SRCDOC = /(?:^|:)srcdoc$/i;
    var HTML_TYPE = /^\s*text\/html\s*$/i;
    var INSERT_HTML = /^\s*inserthtml\s*$/i;

    function put(arr, i, v) {
        def(arr, i, { value: v, writable: true, enumerable: true, configurable: true });
    }
    function has(re, s) {
        re.lastIndex = 0;
        return apply(exec, re, [s]) !== null;
    }
    function refuse() {
        throw new DE('Bloqueado na \u00e1rea protegida do IClass.', 'SecurityError');
    }
    function relOk(s) {
        TOKEN.lastIndex = 0;
        var m;
        while ((m = apply(exec, TOKEN, [s])) !== null) if (!has(REL_OK, m[0])) return false;
        return true;
    }
    function markup(v, xml) {
        var s = S(v);
        if (has(MARCACAO, s) || (xml && has(MARCACAO_XML, s))) refuse();
        return s;
    }
    function lock(obj, key, desc) {
        if (!obj) return;
        desc.configurable = false;
        if ('value' in desc) desc.writable = false;
        try { def(obj, key, desc); } catch (e) { return; }
    }
    function method(obj, key, check) {
        var d = obj && getDesc(obj, key);
        if (!d || typeof d.value !== 'function') return;
        var original = d.value;
        lock(obj, key, { value: function () { return apply(original, this, check(this, arguments)); }, enumerable: d.enumerable });
    }
    function setter(obj, key, check) {
        var d = obj && getDesc(obj, key);
        if (!d || !d.set) return;
        var original = d.set;
        lock(obj, key, { get: d.get, set: function (v) { return apply(original, this, [check(this, v)]); }, enumerable: d.enumerable });
    }
    function getterOf(obj, key) {
        var d = obj && getDesc(obj, key);
        return d && d.get;
    }

    var nomes = O.getOwnPropertyNames(w).concat(['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection', 'RTCDataChannel', 'RTCIceTransport', 'RTCSctpTransport', 'RTCDtlsTransport', 'FencedFrameConfig', 'XSLTProcessor']);
    for (var i = 0; i < nomes.length; i += 1) {
        var k = nomes[i];
        if (has(/^(?:(?:webkit|moz)?RTC|FencedFrameConfig$|XSLTProcessor$)/, k)) lock(w, k, { value: undefined, enumerable: false });
    }

    var localName = getterOf(Element.prototype, 'localName');
    var nodeType = getterOf(Node.prototype, 'nodeType');
    var attrName = getterOf(Attr.prototype, 'localName');
    var attrValue = getterOf(Attr.prototype, 'value');
    var attrOwner = getterOf(Attr.prototype, 'ownerElement');
    var ownerDoc = getterOf(Node.prototype, 'ownerDocument');
    var contentType = getterOf(Document.prototype, 'contentType');
    var startContainer = getterOf(Range.prototype, 'startContainer');
    function xmlContext(node) {
        try {
            var doc = apply(nodeType, node, []) === 9 ? node : apply(ownerDoc, node, []);
            return !doc || S(apply(contentType, doc, [])) !== 'text/html';
        } catch (e) { return true; }
    }
    function isNamed(el, re) {
        return el !== null && typeof el === 'object' && has(re, S(apply(localName, el, [])));
    }
    var LINK = /^link$/i;
    var IFRAME = /^iframe$/i;
    function attribute(el, name, value) {
        if (has(REL, name) && isNamed(el, LINK) && !relOk(value)) refuse();
        if (has(SRCDOC, name) && isNamed(el, IFRAME)) refuse();
        return value;
    }
    function attrNode(attr) {
        return attr !== null && typeof attr === 'object' && apply(nodeType, attr, []) === 2;
    }
    function checkAttrNode(el, attr) {
        if (attrNode(attr)) attribute(el, S(apply(attrName, attr, [])), S(apply(attrValue, attr, [])));
    }

    method(Document.prototype, 'createElement', function (self, a) {
        var n = S(a[0]);
        if (has(QUADRO, n)) refuse();
        return [n, a[1]];
    });
    method(Document.prototype, 'createElementNS', function (self, a) {
        var q = S(a[1]);
        if (has(QUADRO, q)) refuse();
        return [a[0], q, a[2]];
    });
    method(DOMImplementation.prototype, 'createDocument', function (self, a) {
        var q = a[1] === null || a[1] === undefined ? a[1] : S(a[1]);
        if (typeof q === 'string' && has(QUADRO_OU_LINK, q)) refuse();
        return [a[0], q, a[2]];
    });
    if (w.CustomElementRegistry) {
        method(CustomElementRegistry.prototype, 'define', function (self, a) {
            var options = a[2];
            if (options === null || options === undefined) return [a[0], a[1]];
            var ext = options.extends;
            if (ext === undefined) return [a[0], a[1]];
            ext = S(ext);
            if (has(QUADRO_OU_LINK, ext)) refuse();
            return [a[0], a[1], { extends: ext }];
        });
    }
    var html = function (self, v) { return markup(v, xmlContext(self)); };
    setter(Element.prototype, 'innerHTML', html);
    setter(Element.prototype, 'outerHTML', html);
    setter(ShadowRoot.prototype, 'innerHTML', html);
    method(Element.prototype, 'insertAdjacentHTML', function (self, a) { return [S(a[0]), markup(a[1], xmlContext(self))]; });
    var firstArg = function (self, a) { return [markup(a[0], xmlContext(self)), a[1]]; };
    var htmlArg = function (self, a) { return [markup(a[0], false), a[1]]; };
    method(Element.prototype, 'setHTMLUnsafe', firstArg);
    method(Element.prototype, 'setHTML', firstArg);
    method(ShadowRoot.prototype, 'setHTMLUnsafe', firstArg);
    method(ShadowRoot.prototype, 'setHTML', firstArg);
    method(Document, 'parseHTMLUnsafe', htmlArg);
    method(Document, 'parseHTML', htmlArg);
    method(Range.prototype, 'createContextualFragment', function (self, a) {
        var xml = true;
        try { xml = xmlContext(apply(startContainer, self, [])); } catch (e) { xml = true; }
        return [markup(a[0], xml)];
    });
    method(DOMParser.prototype, 'parseFromString', function (self, a) {
        var type = S(a[1]);
        return [markup(a[0], !has(HTML_TYPE, type)), type];
    });
    method(Document.prototype, 'execCommand', function (self, a) {
        if (a.length < 3) return a;
        var command = S(a[0]);
        return [command, a[1], has(INSERT_HTML, command) ? markup(a[2], xmlContext(self)) : a[2]];
    });
    var written = function (self, a) {
        var out = [];
        var all = '';
        for (var j = 0; j < a.length; j += 1) { var sj = S(a[j]); put(out, j, sj); all += sj; }
        if (has(MARCACAO, all) || has(TAG_ABERTA, all)) refuse();
        return out;
    };
    method(Document.prototype, 'write', written);
    method(Document.prototype, 'writeln', written);
    setter(HTMLIFrameElement.prototype, 'srcdoc', function () { return refuse(); });

    setter(HTMLLinkElement.prototype, 'rel', function (self, v) {
        var s = S(v);
        if (!relOk(s)) refuse();
        return s;
    });
    var relListDesc = getDesc(HTMLLinkElement.prototype, 'relList');
    if (relListDesc && relListDesc.get) {
        var relListGet = relListDesc.get;
        var relListSet = relListDesc.set;
        lock(HTMLLinkElement.prototype, 'relList', {
            get: function () {
                var list = apply(relListGet, this, []);
                apply(wsAdd, relLists, [list]);
                return list;
            },
            set: relListSet && function (v) {
                var s = S(v);
                if (!relOk(s)) refuse();
                return apply(relListSet, this, [s]);
            },
            enumerable: relListDesc.enumerable,
        });
    }
    function isRelList(list) {
        return apply(wsHas, relLists, [list]);
    }
    function tokens(self, a, from) {
        if (!isRelList(self)) return a;
        var out = [];
        for (var j = 0; j < a.length; j += 1) {
            var aj = a[j];
            var vj = j >= from && typeof aj !== 'boolean' ? S(aj) : aj;
            if (j >= from && typeof vj === 'string' && !relOk(vj)) refuse();
            put(out, j, vj);
        }
        return out;
    }
    method(DOMTokenList.prototype, 'add', function (self, a) { return tokens(self, a, 0); });
    method(DOMTokenList.prototype, 'toggle', function (self, a) {
        if (!isRelList(self)) return a;
        var t = S(a[0]);
        if (!relOk(t)) refuse();
        return a.length > 1 ? [t, a[1]] : [t];
    });
    method(DOMTokenList.prototype, 'replace', function (self, a) {
        if (!isRelList(self)) return a;
        var t = S(a[1]);
        if (!relOk(t)) refuse();
        return [S(a[0]), t];
    });
    setter(DOMTokenList.prototype, 'value', function (self, v) {
        if (!isRelList(self)) return v;
        var s = S(v);
        if (!relOk(s)) refuse();
        return s;
    });
    method(Element.prototype, 'setAttribute', function (self, a) {
        var n = S(a[0]);
        var v = S(a[1]);
        return [n, attribute(self, n, v)];
    });
    method(Element.prototype, 'setAttributeNS', function (self, a) {
        var q = S(a[1]);
        var v = S(a[2]);
        return [a[0], q, attribute(self, q, v)];
    });
    var attrNodeCheck = function (self, a) {
        checkAttrNode(self, a[0]);
        return [a[0]];
    };
    method(Element.prototype, 'setAttributeNode', attrNodeCheck);
    method(Element.prototype, 'setAttributeNodeNS', attrNodeCheck);
    var namedItem = function (self, a) {
        if (attrNode(a[0]) && has(REL, S(apply(attrName, a[0], []))) && !relOk(S(apply(attrValue, a[0], [])))) refuse();
        return [a[0]];
    };
    method(NamedNodeMap.prototype, 'setNamedItem', namedItem);
    method(NamedNodeMap.prototype, 'setNamedItemNS', namedItem);
    function attrSetter(nullable) {
        return function (self, v) {
            if (!attrNode(self)) return v;
            var s = nullable && v === null ? '' : S(v);
            var owner = apply(attrOwner, self, []);
            if (owner) attribute(owner, S(apply(attrName, self, [])), s);
            return s;
        };
    }
    setter(Attr.prototype, 'value', attrSetter(false));
    setter(Node.prototype, 'nodeValue', attrSetter(true));
    setter(Node.prototype, 'textContent', attrSetter(true));
}
/* eslint-enable no-var, prefer-rest-params, func-names */

// Sem o recuo das linhas (o texto vai em todo HTML servido); as quebras de linha ficam.
const GUARD_SCRIPT = `(${guardaDaPaginaWeb.toString().replace(/\n\s+/g, '\n')})(${JSON.stringify(REL_PERMITIDOS.join('|'))});`;
const GUARD_TAG = `<script>${GUARD_SCRIPT}</script>`;

module.exports = { GUARD_SCRIPT, GUARD_TAG, REL_PERMITIDOS };
