// ---------------------------------------------------------------------------
// Nome fixo na rede da sala: iclass.local por mDNS (fase 3, A21c / P6-S8, D19; OPS-10,
// H6d da fase 2).
//
// O IP do computador do professor muda de uma aula para outra (DHCP do roteador, outra
// sala, outro Wi-Fi). O QR code com o IP (H6a) continua sendo o caminho principal; o nome
// '<nome>.local' (padrão iclass.local) é o "ou digite" para quem prefere digitar, e é ele
// que deixa o https (H6c) valer mesmo quando o IP muda: o certificado do servidor leva o
// nome no SAN (secureConnection.syncLocalName).
//
// Sem pacote novo: dgram udp4 com reuseAddr na porta 5353 (ICLASS_MDNS_PORT nos testes),
// entrada no grupo 224.0.0.251 em cada IPv4 da máquina (refeita pelo vigia de 30 s do
// startServer) e resposta só às perguntas A/ANY (e AAAA, com a negativa NSEC) do nome em
// uso, nunca a outra coisa: o IClass não anuncia serviços nem responde por outros nomes.
// - Pergunta de porta de origem diferente de 5353 (resolvedor simples, "unicast legado",
//   RFC 6762 §6.7): resposta direta, com o mesmo ID, a pergunta repetida e TTL de 10 s;
// - pergunta com o bit QU (pede resposta direta): resposta direta para quem perguntou;
// - nos outros casos: resposta no grupo (multicast), pelo adaptador da rede de quem
//   perguntou.
// O IP da resposta é o do adaptador na mesma sub-rede de quem perguntou (o celular no
// Wi-Fi recebe o IP do Wi-Fi, não o do cabo).
//
// Antes de anunciar, sonda o nome (RFC 6762 §8: três perguntas com 250 ms entre elas): se
// outro computador responde por ele, tenta '<nome>-2' até '<nome>-9' (estado 'ativo' com
// conflitoCom). Todos ocupados: estado 'conflito'. Ao parar, manda a despedida (TTL 0)
// para os aparelhos esquecerem o nome na hora. Porta ocupada ou bloqueada (o mDNS do
// próprio Windows, o Bonjour, o Chrome sem reuseAddr, o firewall): estado 'indisponivel'
// e o servidor segue normalmente (o QR code e o IP continuam valendo); o vigia de 30 s
// tenta abrir a porta de novo e, livre, liga o nome sem reiniciar.
// Só responde a quem está na rede da sala (sub-rede de um adaptador do nome, link-local ou
// este computador; RFC 6762 §11), e resposta pelo nome com um IP deste computador não é
// conflito (registro idêntico, RFC 6762 §9: o mDNS do próprio Windows chamado ICLASS).
//
// Estados: 'desligado' | 'sondando' | 'ativo' | 'conflito' | 'indisponivel'.
//
// O serviço (service, mais abaixo) é o que o startServer liga e a rota de rede reconfigura;
// createMdnsResponder é um responder só, usado pelo serviço e pelos testes.
// ---------------------------------------------------------------------------
const dgram = require('dgram');
const os = require('os');

const MDNS_ADDRESS = '224.0.0.251';
const MDNS_PORT = 5353;
const TYPE_A = 1;
const TYPE_AAAA = 28;
const TYPE_NSEC = 47;
const TYPE_ANY = 255;
const CLASS_IN = 1;
const CACHE_FLUSH = 0x8000;
const QU_BIT = 0x8000;
const FLAGS_RESPONSE = 0x8400; // QR + AA
const DEFAULT_TTL = 120;
const LEGACY_TTL = 10;
const PROBE_COUNT = 3;
const PROBE_INTERVAL_MS = 250;
const ANNOUNCE_COUNT = 2;
const ANNOUNCE_INTERVAL_MS = 1000;
const MAX_SUFFIX = 9;
// Quem perde o desempate de duas sondagens ao mesmo tempo espera 1 s e sonda de novo o
// mesmo nome (RFC 6762 §8.2); depois de 3 vezes, vale como nome em uso.
const TIEBREAK_RETRY_MS = 1000;
const TIEBREAK_MAX_RETRIES = 3;
// Pacotes enviados por este responder voltam para ele pelo grupo (loopback do multicast):
// guardados por 5 s para não virarem "outro computador usando o nome".
const OWN_PACKET_MS = 5000;
const MAX_PACKET_BYTES = 9000;
// Compartilhado entre os responders deste processo: a despedida do responder de antes
// (nome trocado em Sistema → Rede) não vira "outro computador" para o novo.
const ownPackets = new Map();

function rememberOwn(buf) {
    const now = Date.now();
    ownPackets.set(buf.toString('base64'), now + OWN_PACKET_MS);
    if (ownPackets.size > 200) {
        for (const [key, until] of ownPackets) if (until < now) ownPackets.delete(key);
    }
}

function isOwn(buf) {
    const key = buf.toString('base64');
    const until = ownPackets.get(key);
    if (until === undefined) return false;
    if (until < Date.now()) { ownPackets.delete(key); return false; }
    return true;
}

// Nome na rede (settings.network.hostname): letras minúsculas sem acento, números e hífen,
// sem hífen nas pontas, 1 a 32 caracteres. 'localhost' é proibido. O '-2' das tentativas
// cabe no rótulo DNS (63).
const HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const DEFAULT_HOSTNAME = 'iclass';
const STATES = Object.freeze(['desligado', 'sondando', 'ativo', 'conflito', 'indisponivel']);

function isValidHostname(value) {
    return typeof value === 'string' && HOSTNAME_PATTERN.test(value) && value !== 'localhost';
}

// O que a pessoa digitou ('Sala3', ' sala3.local ') no formato gravado ('sala3'), ou null
// quando não serve (espaço, acento, sublinhado, 'localhost').
function normalizeHostnameInput(value) {
    if (typeof value !== 'string') return null;
    let text = value.trim().toLowerCase();
    if (text.endsWith('.local')) text = text.slice(0, -'.local'.length);
    return isValidHostname(text) ? text : null;
}

// ---- Pacote DNS (RFC 1035 com as extensões do mDNS, RFC 6762) --------------------------

function sameName(a, b) {
    return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

// Nome com compressão (ponteiros 0xC0): devolve { name, offset } (offset logo depois do
// nome no lugar original). Ponteiro em laço, rótulo além do fim ou nome com mais de 255
// bytes lançam (o pacote inteiro é ignorado por quem chama).
function readName(buf, start) {
    const labels = [];
    let offset = start;
    let end = -1;
    let jumps = 0;
    let length = 0;
    for (;;) {
        if (offset >= buf.length) throw new Error('nome além do fim do pacote');
        const len = buf[offset];
        if (len === 0) {
            offset += 1;
            break;
        }
        if ((len & 0xc0) === 0xc0) {
            if (offset + 1 >= buf.length) throw new Error('ponteiro além do fim do pacote');
            const pointer = ((len & 0x3f) << 8) | buf[offset + 1];
            if (end < 0) end = offset + 2;
            jumps += 1;
            if (jumps > 64 || pointer >= buf.length) throw new Error('ponteiro inválido');
            offset = pointer;
            continue;
        }
        if (len & 0xc0) throw new Error('tipo de rótulo desconhecido');
        if (offset + 1 + len > buf.length) throw new Error('rótulo além do fim do pacote');
        length += len + 1;
        if (length > 255) throw new Error('nome longo demais');
        labels.push(buf.toString('latin1', offset + 1, offset + 1 + len));
        offset += 1 + len;
    }
    return { name: labels.join('.'), offset: end >= 0 ? end : offset };
}

function readRecord(buf, start) {
    const { name, offset } = readName(buf, start);
    if (offset + 10 > buf.length) throw new Error('registro além do fim do pacote');
    const type = buf.readUInt16BE(offset);
    const rawClass = buf.readUInt16BE(offset + 2);
    const ttl = buf.readUInt32BE(offset + 4);
    const rdlength = buf.readUInt16BE(offset + 8);
    const dataStart = offset + 10;
    if (dataStart + rdlength > buf.length) throw new Error('dados além do fim do pacote');
    const data = buf.subarray(dataStart, dataStart + rdlength);
    const record = { name, type, rrclass: rawClass & 0x7fff, cacheFlush: (rawClass & CACHE_FLUSH) !== 0, ttl, data };
    if (type === TYPE_A && rdlength === 4) record.address = Array.from(data).join('.');
    return { record, offset: dataStart + rdlength };
}

// { id, flags, response, opcode, questions: [{ name, type, qclass, unicast }],
//   answers, authorities, additionals: [{ name, type, rrclass, cacheFlush, ttl, data,
//   address? }] }. Pacote malformado lança.
function parsePacket(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) throw new Error('pacote curto demais');
    const id = buf.readUInt16BE(0);
    const flags = buf.readUInt16BE(2);
    const counts = [4, 6, 8, 10].map(at => buf.readUInt16BE(at));
    let offset = 12;
    const questions = [];
    for (let i = 0; i < counts[0]; i += 1) {
        const read = readName(buf, offset);
        offset = read.offset;
        if (offset + 4 > buf.length) throw new Error('pergunta além do fim do pacote');
        const type = buf.readUInt16BE(offset);
        const rawClass = buf.readUInt16BE(offset + 2);
        offset += 4;
        questions.push({ name: read.name, type, qclass: rawClass & 0x7fff, unicast: (rawClass & QU_BIT) !== 0 });
    }
    const sections = [[], [], []];
    for (let s = 0; s < 3; s += 1) {
        for (let i = 0; i < counts[s + 1]; i += 1) {
            const read = readRecord(buf, offset);
            offset = read.offset;
            sections[s].push(read.record);
        }
    }
    return {
        id,
        flags,
        response: (flags & 0x8000) !== 0,
        opcode: (flags >> 11) & 0x0f,
        questions,
        answers: sections[0],
        authorities: sections[1],
        additionals: sections[2],
    };
}

// Montagem com compressão dos nomes (cada sufixo já escrito vira ponteiro).
function createWriter() {
    const chunks = [];
    let size = 0;
    const offsets = new Map();
    const push = buf => { chunks.push(buf); size += buf.length; };
    return {
        size: () => size,
        push,
        u16(value) { const b = Buffer.alloc(2); b.writeUInt16BE(value & 0xffff); push(b); },
        u32(value) { const b = Buffer.alloc(4); b.writeUInt32BE(value >>> 0); push(b); },
        name(name, { compress = true } = {}) {
            const labels = String(name || '').split('.').filter(Boolean);
            for (let i = 0; i < labels.length; i += 1) {
                const suffix = labels.slice(i).join('.').toLowerCase();
                if (compress && offsets.has(suffix)) {
                    const pointer = offsets.get(suffix);
                    push(Buffer.from([0xc0 | (pointer >> 8), pointer & 0xff]));
                    return;
                }
                if (compress && size < 0x3fff) offsets.set(suffix, size);
                const label = Buffer.from(labels[i], 'latin1');
                if (label.length > 63) throw new Error('rótulo longo demais');
                push(Buffer.from([label.length]));
                push(label);
            }
            push(Buffer.from([0]));
        },
        buffer: () => Buffer.concat(chunks, size),
    };
}

function ipv4Data(address) {
    return Buffer.from(String(address).split('.').map(Number));
}

// Registro para buildPacket: { name, type, ttl, cacheFlush, address } (A) ou
// { name, type: TYPE_NSEC, ttl, cacheFlush, types: [TYPE_A] } (só os tipos que existem).
function writeRecord(writer, record) {
    writer.name(record.name);
    writer.u16(record.type);
    writer.u16((record.rrclass || CLASS_IN) | (record.cacheFlush ? CACHE_FLUSH : 0));
    writer.u32(record.ttl === undefined ? DEFAULT_TTL : record.ttl);
    let data;
    if (record.type === TYPE_A) {
        data = ipv4Data(record.address);
    } else if (record.type === TYPE_NSEC) {
        // Próximo nome = o próprio (sem compressão dentro dos dados) e o mapa dos tipos
        // da janela 0 (só A, nesta versão).
        const nameWriter = createWriter();
        nameWriter.name(record.name, { compress: false });
        const bitmap = Buffer.alloc(32);
        let last = 0;
        (record.types || [TYPE_A]).forEach(type => {
            if (type < 256) {
                bitmap[type >> 3] |= 0x80 >> (type & 7);
                last = Math.max(last, (type >> 3) + 1);
            }
        });
        data = Buffer.concat([nameWriter.buffer(), Buffer.from([0, last]), bitmap.subarray(0, last)]);
    } else {
        data = Buffer.isBuffer(record.data) ? record.data : Buffer.alloc(0);
    }
    writer.u16(data.length);
    writer.push(data);
}

function buildPacket({ id = 0, flags = 0, questions = [], answers = [], authorities = [], additionals = [] } = {}) {
    const writer = createWriter();
    writer.u16(id);
    writer.u16(flags);
    writer.u16(questions.length);
    writer.u16(answers.length);
    writer.u16(authorities.length);
    writer.u16(additionals.length);
    questions.forEach(q => {
        writer.name(q.name);
        writer.u16(q.type);
        writer.u16((q.qclass || CLASS_IN) | (q.unicast ? QU_BIT : 0));
    });
    [answers, authorities, additionals].forEach(list => list.forEach(record => writeRecord(writer, record)));
    return writer.buffer();
}

// ---- Endereços ---------------------------------------------------------------------------

function ipv4Number(address) {
    const parts = String(address || '').split('.');
    if (parts.length !== 4) return null;
    let value = 0;
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
        value = (value * 256) + Number(part);
    }
    return value;
}

function sameSubnet(a, b, netmask) {
    const x = ipv4Number(a);
    const y = ipv4Number(b);
    const m = ipv4Number(netmask || '255.255.255.0');
    if (x === null || y === null || m === null) return false;
    // >>> 0: o & do JavaScript é com sinal.
    return ((x & m) >>> 0) === ((y & m) >>> 0);
}

// Os adaptadores onde o nome vale: os de rede e o link-local (o adaptador virtual, VPN ou
// máquina virtual, fica de fora: o aluno não chega por ele, e anunciar pela VPN levaria o
// nome para a rede da secretaria). Vem de utils/networkAddresses.js (os mesmos que a tela
// mostra, relidos a cada 2 s).
function defaultInterfaces() {
    const { currentAdapters } = require('./networkAddresses.js');
    return currentAdapters()
        .filter(item => item.kind === 'rede' || item.kind === 'link-local')
        .map(item => ({ address: item.address, netmask: item.netmask || '255.255.255.0' }));
}

// Todos os IPv4 deste computador (qualquer adaptador, o loopback e o virtual também): uma
// resposta que aponta o nome para um deles descreve este computador, não outro.
function defaultLocalAddresses() {
    const out = [];
    try {
        Object.values(os.networkInterfaces() || {}).forEach(list => (list || []).forEach(item => {
            if (item && (item.family === 'IPv4' || item.family === 4) && item.address) out.push(item.address);
        }));
    } catch (error) { /* sem a lista: só os adaptadores do nome e o 127.0.0.1 */ }
    return out;
}

// Origem de quem pode perguntar (RFC 6762 §11): este computador (127.x ou um IP dele), o
// link-local (169.254/16, que é sempre da mesma rede) ou a sub-rede de um adaptador onde o
// nome vale. Pergunta de outra rede (pela VPN, roteada da rede da secretaria) fica sem
// resposta: o nome é só da sala.
function isOnLinkSource(source, adapters, localSet) {
    const value = ipv4Number(source);
    if (value === null) return false;
    if (String(source).startsWith('127.') || localSet.has(source)) return true;
    if (sameSubnet(source, '169.254.0.0', '255.255.0.0')) return true;
    return adapters.some(item => sameSubnet(item.address, source, item.netmask));
}

function compareRecordSets(ours, theirs) {
    // RFC 6762 §8.2.1: compara registro a registro (classe, tipo, dados) nas listas
    // ordenadas; quem tem mais registros, depois dos iguais, ganha.
    const key = record => Buffer.concat([
        Buffer.from([(record.rrclass || CLASS_IN) >> 8, (record.rrclass || CLASS_IN) & 0xff, record.type >> 8, record.type & 0xff]),
        record.data || (record.address ? ipv4Data(record.address) : Buffer.alloc(0)),
    ]);
    const a = ours.map(key).sort(Buffer.compare);
    const b = theirs.map(key).sort(Buffer.compare);
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
        const cmp = Buffer.compare(a[i], b[i]);
        if (cmp !== 0) return cmp;
    }
    return a.length - b.length;
}

// ---- Responder -------------------------------------------------------------------------

// options:
// - hostname: o nome configurado ('iclass'); port: a porta UDP (5353; 0 nos testes);
// - interfaces(): [{ address, netmask }] (padrão: os adaptadores de rede e link-local);
// - multicastAddress / multicastPort: para onde vão sondagem, anúncio e despedida
//   (224.0.0.251:5353; os testes apontam para uma porta local);
// - joinMulticast: entra no grupo (false nos testes sem multicast); standardPort: a porta
//   de origem que não é unicast legado (5353);
// - probeIntervalMs, announceIntervalMs: tempos (os testes encurtam);
// - onState(status): cada mudança de estado; onConflict({ pedido, emUso, ip }): uma vez
//   por sondagem que achou o nome em uso;
// - createSocket(): o socket (padrão dgram udp4 com reuseAddr);
// - localAddresses(): os IPv4 deste computador (padrão: os de os.networkInterfaces()).
function createMdnsResponder(options = {}) {
    const configured = isValidHostname(options.hostname) ? options.hostname : DEFAULT_HOSTNAME;
    const bindPort = options.port === undefined ? MDNS_PORT : Number(options.port);
    const multicastAddress = options.multicastAddress || MDNS_ADDRESS;
    const multicastPort = options.multicastPort === undefined ? MDNS_PORT : Number(options.multicastPort);
    const joinMulticast = options.joinMulticast !== false;
    // Porta de origem das perguntas "de mDNS de verdade"; de outra porta é unicast legado.
    // Os testes trocam para conferir as respostas QU e no grupo sem usar a 5353.
    const standardPort = options.standardPort === undefined ? MDNS_PORT : Number(options.standardPort);
    const probeIntervalMs = options.probeIntervalMs === undefined ? PROBE_INTERVAL_MS : Math.max(1, Number(options.probeIntervalMs));
    const announceIntervalMs = options.announceIntervalMs === undefined ? ANNOUNCE_INTERVAL_MS : Math.max(1, Number(options.announceIntervalMs));
    const tiebreakRetryMs = options.tiebreakRetryMs === undefined ? TIEBREAK_RETRY_MS : Math.max(1, Number(options.tiebreakRetryMs));
    const interfacesOf = typeof options.interfaces === 'function' ? options.interfaces : defaultInterfaces;
    const localAddressesOf = typeof options.localAddresses === 'function' ? options.localAddresses : defaultLocalAddresses;
    const onState = typeof options.onState === 'function' ? options.onState : () => {};
    const onConflict = typeof options.onConflict === 'function' ? options.onConflict : () => {};
    const createSocket = typeof options.createSocket === 'function'
        ? options.createSocket
        : () => dgram.createSocket({ type: 'udp4', reuseAddr: true });

    let socket = null;
    let state = 'desligado';
    let inUse = null;
    let conflictWith = null;
    let lastError = null;
    let boundPort = null;
    let generation = 0;
    let probing = null;
    let stopped = false;
    // Esperas em andamento (timer -> função): parar o responder solta todas na hora, e as
    // sondagens em andamento terminam como canceladas (nada fica pendurado).
    const timers = new Map();
    const joined = new Set();
    let sendChain = Promise.resolve();
    let lastInterfacesKey = null;
    let rebinding = false;

    function status() {
        return {
            estado: state,
            configurado: configured,
            emUso: state === 'ativo' ? inUse : null,
            conflitoCom: conflictWith ? { ...conflictWith } : null,
            erro: lastError,
            porta: boundPort,
        };
    }

    function setState(next) {
        if (state === next) return;
        state = next;
        try { onState(status()); } catch (error) { /* quem ouve não derruba o responder */ }
    }

    function later(ms, fn) {
        const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms);
        if (typeof timer.unref === 'function') timer.unref();
        timers.set(timer, fn);
        return timer;
    }

    function releaseTimers() {
        const pendingFns = [...timers.values()];
        timers.forEach((fn, timer) => clearTimeout(timer));
        timers.clear();
        pendingFns.forEach(fn => { try { fn(); } catch (error) { /* já parado */ } });
    }
    const wait = ms => new Promise(resolve => later(ms, resolve));

    function interfaces() {
        try {
            const list = interfacesOf() || [];
            return list.filter(item => item && ipv4Number(item.address) !== null);
        } catch (error) {
            return [];
        }
    }

    function rawSend(buf, port, address) {
        return new Promise(resolve => {
            if (!socket) return resolve(false);
            rememberOwn(buf);
            try {
                socket.send(buf, 0, buf.length, port, address, error => resolve(!error));
            } catch (error) {
                resolve(false);
            }
        });
    }

    // Envio no grupo por um adaptador (setMulticastInterface antes de cada envio). Em fila:
    // o adaptador é opção do socket, e dois envios ao mesmo tempo trocariam um o do outro.
    function sendMulticast(buf, ifaceAddress) {
        const next = sendChain.then(() => {
            if (!socket) return false;
            if (ifaceAddress && joinMulticast) {
                try { socket.setMulticastInterface(ifaceAddress); } catch (error) { /* adaptador que sumiu: vai pelo padrão */ }
            }
            return rawSend(buf, multicastPort, multicastAddress);
        });
        sendChain = next.catch(() => false);
        return next;
    }

    // Em cada adaptador, o pacote montado com o IP dele (build(ip)); sem adaptador
    // nenhum, uma vez pelo caminho padrão, com 127.0.0.1.
    async function sendOnEachInterface(build) {
        const list = interfaces();
        if (!list.length) return sendMulticast(build(['127.0.0.1']), null);
        for (const item of list) await sendMulticast(build([item.address]), item.address);
        return true;
    }

    function refreshMemberships() {
        if (!socket || !joinMulticast) return { joined: 0, total: 0 };
        const wanted = new Set(interfaces().map(item => item.address));
        for (const address of [...joined]) {
            if (!wanted.has(address)) {
                try { socket.dropMembership(multicastAddress, address); } catch (error) { /* adaptador já sumiu */ }
                joined.delete(address);
            }
        }
        // Em toda volta, pede a entrada no grupo de novo por TODOS os adaptadores, também os
        // que já estavam em `joined`: o Wi-Fi que cai e volta com o mesmo IP entre duas
        // voltas do vigia (menos de 30 s) tira o socket do grupo sem o IP sumir da lista,
        // e só olhar os adaptadores novos deixava as perguntas no grupo (QM, as dos
        // celulares) sem resposta até mudar o IP ou reiniciar. Se o socket continua no
        // grupo, o sistema recusa com EADDRINUSE e nada muda. Outro erro não tira o
        // adaptador de `joined` (o código de "já no grupo" pode ser outro em outro sistema).
        for (const address of wanted) {
            try {
                socket.addMembership(multicastAddress, address);
                joined.add(address);
            } catch (error) {
                // EADDRINUSE: o socket já estava no grupo por este adaptador.
                if (error && error.code === 'EADDRINUSE') joined.add(address);
            }
        }
        return { joined: joined.size, total: wanted.size };
    }

    // O IP desta máquina para quem perguntou: o adaptador na mesma sub-rede; pergunta deste
    // próprio computador (127.x) ou de fora das sub-redes: o primeiro adaptador; sem rede
    // nenhuma, 127.0.0.1.
    function addressFor(source) {
        const list = interfaces();
        const match = list.find(item => sameSubnet(item.address, source, item.netmask));
        if (match) return match.address;
        return list.length ? list[0].address : '127.0.0.1';
    }

    function fqdn(name) {
        return `${name}.local`;
    }

    // Os IPv4 deste computador: os adaptadores do nome, os outros (virtual, loopback) e o
    // 127.0.0.1.
    function localSet() {
        const set = new Set(['127.0.0.1']);
        interfaces().forEach(item => set.add(item.address));
        try { (localAddressesOf() || []).forEach(address => { if (ipv4Number(address) !== null) set.add(address); }); } catch (error) { /* só os de cima */ }
        return set;
    }

    // Resposta pelo nome que aponta para um IP deste computador: é este mesmo computador
    // (o nome do Windows igual ao do IClass, respondido pelo mDNS do próprio Windows; um
    // segundo IClass na mesma máquina). Registro idêntico não é conflito (RFC 6762 §8.2 e
    // §9): sem isso, um Windows chamado ICLASS levaria o IClass para iclass-2 sem motivo.
    function describesThisComputer(packet, target) {
        const own = localSet();
        return [...packet.answers, ...packet.additionals].some(record => sameName(record.name, target)
            && record.type === TYPE_A && own.has(record.address));
    }

    function probeRecords(name) {
        const list = interfaces();
        const addresses = list.length ? list.map(item => item.address) : ['127.0.0.1'];
        return addresses.map(address => ({ name: fqdn(name), type: TYPE_A, ttl: DEFAULT_TTL, address }));
    }

    function handleDuringProbe(packet, rinfo) {
        if (!probing) return;
        const target = fqdn(probing.name);
        if (packet.response) {
            // TTL 0 é despedida (o nome está ficando livre), não uso. Resposta que aponta o
            // nome para este computador também não é outro computador usando o nome.
            if (describesThisComputer(packet, target)) return;
            const claim = [...packet.answers, ...packet.additionals].find(record => sameName(record.name, target)
                && record.type !== TYPE_NSEC && record.ttl > 0);
            if (claim) {
                probing.conflict = { nome: probing.name, ip: claim.address || rinfo.address };
            }
            return;
        }
        // Outra sondagem do mesmo nome ao mesmo tempo: desempate pelos registros propostos.
        const asks = packet.questions.some(question => sameName(question.name, target));
        const theirs = packet.authorities.filter(record => sameName(record.name, target));
        if (asks && theirs.length && compareRecordSets(probeRecords(probing.name), theirs) < 0) {
            probing.lostTiebreak = true;
        }
    }

    function answerQuery(packet, rinfo) {
        if (state !== 'ativo' || !inUse || packet.opcode !== 0) return;
        const target = fqdn(inUse);
        const relevant = packet.questions.filter(question => sameName(question.name, target)
            && (question.qclass === CLASS_IN || question.qclass === TYPE_ANY)
            && (question.type === TYPE_A || question.type === TYPE_ANY || question.type === TYPE_AAAA));
        if (!relevant.length) return;
        // Só quem está na rede da sala (ou neste computador) recebe o IP (RFC 6762 §11).
        if (!isOnLinkSource(rinfo.address, interfaces(), localSet())) return;
        const address = addressFor(rinfo.address);
        const legacy = rinfo.port !== standardPort;
        const wantsA = relevant.some(question => question.type === TYPE_A || question.type === TYPE_ANY);
        // Resposta conhecida (RFC 6762 §7.1): quem perguntou já tem o nosso A com mais da
        // metade do TTL: não precisa de resposta.
        const known = packet.answers.some(record => sameName(record.name, target) && record.type === TYPE_A
            && record.address === address && record.ttl >= DEFAULT_TTL / 2);
        if (known && !legacy && !relevant.some(question => question.type === TYPE_AAAA)) return;
        const aRecord = { name: target, type: TYPE_A, ttl: legacy ? LEGACY_TTL : DEFAULT_TTL, cacheFlush: !legacy, address };
        // Sem IPv6 nesta versão: a negativa NSEC diz que o nome só tem A (o iPhone e o
        // Android não ficam esperando um AAAA que nunca vem).
        const nsec = { name: target, type: TYPE_NSEC, ttl: legacy ? LEGACY_TTL : DEFAULT_TTL, cacheFlush: !legacy, types: [TYPE_A] };
        const answers = wantsA ? [aRecord] : [nsec];
        const additionals = wantsA ? [nsec] : [aRecord];
        if (legacy) {
            const reply = buildPacket({ id: packet.id, flags: FLAGS_RESPONSE, questions: relevant.map(q => ({ name: q.name, type: q.type, qclass: CLASS_IN })), answers, additionals });
            return rawSend(reply, rinfo.port, rinfo.address);
        }
        const reply = buildPacket({ id: 0, flags: FLAGS_RESPONSE, answers, additionals });
        if (relevant.some(question => question.unicast)) return rawSend(reply, rinfo.port, rinfo.address);
        return sendMulticast(reply, address === '127.0.0.1' ? null : address);
    }

    function handleWhileActive(packet, rinfo) {
        if (!packet.response) return answerQuery(packet, rinfo);
        // Outro computador respondendo pelo nome em uso (ligou depois e não sondou, ou a
        // rede juntou duas salas): sonda de novo desde o nome configurado.
        const target = fqdn(inUse);
        const claim = [...packet.answers, ...packet.additionals].find(record => sameName(record.name, target)
            && record.type === TYPE_A && record.ttl > 0);
        if (!claim || describesThisComputer(packet, target)) return;
        runProbing().catch(() => {});
    }

    function onMessage(buf, rinfo) {
        if (!buf || buf.length > MAX_PACKET_BYTES || isOwn(buf)) return;
        let packet;
        try {
            packet = parsePacket(buf);
        } catch (error) {
            return; // pacote estranho: ignorado
        }
        if (probing) return handleDuringProbe(packet, rinfo);
        if (state === 'ativo') handleWhileActive(packet, rinfo);
    }

    async function probeName(name, gen) {
        const current = { name, conflict: null, lostTiebreak: false };
        probing = current;
        for (let i = 0; i < PROBE_COUNT; i += 1) {
            if (gen !== generation) break;
            await sendOnEachInterface(() => buildPacket({
                questions: [{ name: fqdn(name), type: TYPE_ANY, unicast: true }],
                authorities: probeRecords(name),
            }));
            await wait(probeIntervalMs);
            if (current.conflict) break;
        }
        if (probing === current) probing = null;
        if (gen !== generation) return { cancelled: true };
        return { conflict: current.conflict, lostTiebreak: current.lostTiebreak };
    }

    async function announce(ttl = DEFAULT_TTL, count = ANNOUNCE_COUNT) {
        if (!socket || !inUse) return;
        const name = fqdn(inUse);
        for (let i = 0; i < count; i += 1) {
            await sendOnEachInterface(addresses => buildPacket({
                flags: FLAGS_RESPONSE,
                answers: addresses.map(address => ({ name, type: TYPE_A, ttl, cacheFlush: true, address })),
            }));
            if (i < count - 1) await wait(announceIntervalMs);
        }
    }

    // Sonda '<nome>', depois '<nome>-2' até '<nome>-9'. Resolve com o status final (ou o
    // de agora, se outra sondagem começou no meio).
    async function runProbing() {
        generation += 1;
        const gen = generation;
        probing = null;
        const firstConflict = { value: null };
        inUse = null;
        conflictWith = null;
        setState('sondando');
        for (let suffix = 1; suffix <= MAX_SUFFIX; suffix += 1) {
            const name = suffix === 1 ? configured : `${configured}-${suffix}`;
            let result = await probeName(name, gen);
            for (let retry = 0; !result.cancelled && !result.conflict && result.lostTiebreak && retry < TIEBREAK_MAX_RETRIES; retry += 1) {
                await wait(tiebreakRetryMs);
                if (gen !== generation) return status();
                result = await probeName(name, gen);
            }
            if (result.cancelled || gen !== generation) return status();
            const taken = result.conflict || (result.lostTiebreak ? { nome: name, ip: null } : null);
            if (!taken) {
                inUse = name;
                conflictWith = firstConflict.value;
                setState('ativo');
                if (firstConflict.value) {
                    try { onConflict({ pedido: configured, emUso: name, ip: firstConflict.value.ip }); } catch (error) { /* auditoria não para o nome */ }
                }
                announce().catch(() => {});
                return status();
            }
            if (!firstConflict.value) firstConflict.value = taken;
        }
        conflictWith = firstConflict.value;
        setState('conflito');
        try { onConflict({ pedido: configured, emUso: null, ip: firstConflict.value ? firstConflict.value.ip : null }); } catch (error) { /* idem */ }
        return status();
    }

    function bind() {
        return new Promise(resolve => {
            let settled = false;
            const done = ok => { if (!settled) { settled = true; resolve(ok); } };
            // s: este socket (parar no meio do bind troca o socket para null).
            let s;
            try {
                s = createSocket();
                socket = s;
            } catch (error) {
                lastError = error && error.code ? error.code : 'erro';
                socket = null;
                return done(false);
            }
            s.on('error', error => {
                lastError = error && error.code ? error.code : 'erro';
                if (!settled) {
                    try { s.close(); } catch (e) { /* já fechado */ }
                    if (socket === s) socket = null;
                    return done(false);
                }
                // Erro depois de ligado (envio para um adaptador que sumiu): segue.
            });
            s.on('close', () => done(false));
            s.on('message', onMessage);
            try {
                s.bind({ port: bindPort, exclusive: false }, () => {
                    try {
                        s.setMulticastTTL(255);
                        s.setMulticastLoopback(true);
                    } catch (error) { /* opção indisponível: segue */ }
                    try {
                        boundPort = s.address().port;
                    } catch (error) {
                        return done(false); // fechado no meio (parar)
                    }
                    done(true);
                });
            } catch (error) {
                lastError = error && error.code ? error.code : 'erro';
                if (socket === s) socket = null;
                done(false);
            }
        });
    }

    // Liga: abre a porta, entra no grupo e sonda. Resolve com o status depois da sondagem
    // (ou 'indisponivel', sem lançar).
    async function start() {
        stopped = false;
        const ok = await bind();
        if (stopped) return status();
        if (!ok) {
            setState('indisponivel');
            return status();
        }
        return afterBind();
    }

    // Porta aberta: entra no grupo e sonda.
    function afterBind() {
        lastInterfacesKey = interfacesKey();
        if (joinMulticast) {
            const { joined: count, total } = refreshMemberships();
            if (total > 0 && count === 0) {
                lastError = 'multicast';
                setState('indisponivel');
                return status();
            }
        }
        return runProbing();
    }

    function interfacesKey() {
        return interfaces().map(item => item.address).sort().join(',');
    }

    // Vigia de 30 s e troca de rede: refaz a entrada no grupo (adaptador novo, Wi-Fi que
    // voltou) e, se os IPs mudaram, sonda de novo (o nome pode estar com outro computador
    // na rede nova). Entrada no grupo que voltou a funcionar tira o 'indisponivel'.
    function networkChanged() {
        if (stopped) return;
        if (!socket) {
            if (state === 'indisponivel') retryBind().catch(() => {});
            return;
        }
        const key = interfacesKey();
        const before = lastInterfacesKey;
        lastInterfacesKey = key;
        const { joined: count, total } = refreshMemberships();
        if (state === 'indisponivel' && lastError === 'multicast') {
            if (count > 0 || total === 0) { lastError = null; runProbing().catch(() => {}); }
            return;
        }
        if (before !== key && (state === 'ativo' || state === 'conflito')) runProbing().catch(() => {});
    }

    // A porta 5353 estava ocupada (o Bonjour ou outro programa sem reuseAddr) e o vigia
    // tenta de novo a cada volta: a porta que ficou livre liga o nome sem reiniciar o
    // IClass. Enquanto continuar ocupada, o estado fica 'indisponivel', sem nova mensagem.
    async function retryBind() {
        if (rebinding || socket || stopped) return status();
        rebinding = true;
        try {
            const gen = generation;
            const ok = await bind();
            if (stopped || gen !== generation) {
                if (ok && socket) {
                    const closing = socket;
                    socket = null;
                    try { closing.close(); } catch (error) { /* já fechado */ }
                }
                return status();
            }
            if (!ok) return status();
            lastError = null;
            return await afterBind();
        } finally {
            rebinding = false;
        }
    }

    // Desliga: despedida (TTL 0) se o nome estava anunciado, sai do grupo e fecha a porta.
    async function stop() {
        stopped = true;
        generation += 1;
        probing = null;
        releaseTimers();
        if (socket && state === 'ativo' && inUse) {
            const name = fqdn(inUse);
            try {
                await sendOnEachInterface(addresses => buildPacket({
                    flags: FLAGS_RESPONSE,
                    answers: addresses.map(address => ({ name, type: TYPE_A, ttl: 0, cacheFlush: true, address })),
                }));
            } catch (error) { /* despedida perdida: os aparelhos esquecem em 2 min */ }
        }
        await sendChain.catch(() => {});
        if (socket) {
            for (const address of joined) {
                try { socket.dropMembership(multicastAddress, address); } catch (error) { /* já saiu */ }
            }
            joined.clear();
            const closing = socket;
            socket = null;
            await new Promise(resolve => {
                try { closing.close(() => resolve()); } catch (error) { resolve(); }
            });
        }
        inUse = null;
        setState('desligado');
        return status();
    }

    return {
        start,
        stop,
        status,
        networkChanged,
        refreshMemberships: networkChanged,
        announce: () => announce(),
    };
}

// Quem desliga o anúncio pelo ambiente do processo (o startServer passa como disabledBy).
// - ICLASS_MDNS=1 liga sempre (o teste do servidor de verdade e a conferência ao vivo,
//   com ICLASS_MDNS_PORT numa porta só deles);
// - TEST_MODE=1 (demonstração e testes de ponta a ponta), ICLASS_MDNS=0 (os testes que
//   sobem o servidor de verdade, sem TEST_MODE) e NODE_TEST_CONTEXT (processo filho do
//   `node --test`, a rede de segurança para o teste que esquecer o ICLASS_MDNS=0):
//   desligado ('modo-teste'). Sem isso, cada teste com TEST_MODE=0 abria a UDP 5353 de
//   verdade, anunciava iclass.local com o IP da máquina na rede de quem roda os testes e,
//   morto sem a despedida, deixava o nome no cache dos aparelhos por 2 min.
// Na escola nenhuma dessas variáveis existe: o anúncio segue settings.network.mdns.
function disabledByEnvironment(env = process.env) {
    const flag = String(env.ICLASS_MDNS || '');
    if (flag === '1') return null;
    if (flag === '0' || env.TEST_MODE === '1' || (env.NODE_TEST_CONTEXT && String(env.NODE_TEST_CONTEXT) !== '')) return 'modo-teste';
    return null;
}

// ---- Serviço do servidor -----------------------------------------------------------------
// Um responder por processo. O startServer liga (start) com o settings.network de agora;
// a rota POST /api/admin/network-settings reconfigura (o responder anterior se despede e
// um novo sonda o nome novo); o desligamento ordenado para (stop). Sem start (testes com
// createApp, scripts), o estado é 'desligado' e reconfigure só guarda a configuração.
const SERVICE_WAIT_MS = 1500;

function createService() {
    let config = { hostname: DEFAULT_HOSTNAME, enabled: true };
    let started = false;
    let disabledBy = null;
    let current = null;
    let responderOptions = {};
    let listeners = { onState: null, onConflict: null };
    // Os passos (ligar, trocar, parar) correm em fila: cada um despede o responder de antes
    // antes de criar o próximo, e nunca há dois ao mesmo tempo neste processo.
    let queue = Promise.resolve();
    let lastStart = Promise.resolve();

    function status() {
        const desligadoPor = !started ? 'nao-iniciado' : (disabledBy || (config.enabled ? null : 'configuracao'));
        const base = current ? current.status() : {
            estado: 'desligado', configurado: config.hostname, emUso: null, conflitoCom: null, erro: null, porta: null,
        };
        return { ...base, configurado: config.hostname, mdns: config.enabled, desligadoPor: base.estado === 'desligado' ? desligadoPor : null };
    }

    function emit() {
        if (typeof listeners.onState !== 'function') return;
        try { listeners.onState(status()); } catch (error) { /* quem ouve não derruba */ }
    }

    async function relaunch() {
        if (current) {
            const previous = current;
            current = null;
            await previous.stop();
        }
        if (!started || disabledBy || !config.enabled) {
            lastStart = Promise.resolve();
            emit();
            return;
        }
        const responder = createMdnsResponder({
            ...responderOptions,
            hostname: config.hostname,
            onState: () => { if (current === responder) emit(); },
            onConflict: info => {
                if (current !== responder || typeof listeners.onConflict !== 'function') return;
                try { listeners.onConflict(info); } catch (error) { /* auditoria não para o nome */ }
            },
        });
        current = responder;
        lastStart = responder.start().catch(() => {});
    }

    function enqueue() {
        queue = queue.then(relaunch).catch(() => {});
        return queue.then(() => lastStart).then(() => status());
    }

    function waitCapped(promise, ms) {
        let timer;
        return Promise.race([
            promise.finally(() => clearTimeout(timer)),
            new Promise(resolve => {
                timer = setTimeout(() => resolve(status()), ms);
                if (typeof timer.unref === 'function') timer.unref();
            }),
        ]);
    }

    // options: { hostname, enabled, disabledBy ('modo-teste' | null), onState, onConflict,
    // waitMs, e as do createMdnsResponder (port, interfaces, multicastAddress...) }.
    // Resolve com o status quando a sondagem termina ou em waitMs (o que vier antes).
    function start(options = {}) {
        const { hostname, enabled, disabledBy: off, onState, onConflict, waitMs = SERVICE_WAIT_MS, ...rest } = options;
        config = { hostname: isValidHostname(hostname) ? hostname : DEFAULT_HOSTNAME, enabled: enabled !== false };
        disabledBy = off || null;
        listeners = { onState: onState || null, onConflict: onConflict || null };
        responderOptions = rest;
        started = true;
        return waitCapped(enqueue(), waitMs);
    }

    // Nome ou mDNS trocados em Sistema → Rede: o responder de antes se despede e um novo
    // sonda o nome novo. Devolve o status (em até waitMs). Nada mudou: não reinicia.
    function reconfigure({ hostname, enabled } = {}, { waitMs = SERVICE_WAIT_MS } = {}) {
        const next = {
            hostname: isValidHostname(hostname) ? hostname : config.hostname,
            enabled: enabled === undefined ? config.enabled : enabled !== false,
        };
        const same = next.hostname === config.hostname && next.enabled === config.enabled;
        config = next;
        if (!started || same) return Promise.resolve(status());
        return waitCapped(enqueue(), waitMs);
    }

    // Desligamento: despedida e porta fechada.
    function stop() {
        started = false;
        return enqueue();
    }

    return {
        start,
        stop,
        reconfigure,
        status,
        isStarted: () => started,
        networkChanged: () => { if (current) current.networkChanged(); },
        refreshMemberships: () => { if (current) current.refreshMemberships(); },
        // Só nos testes: volta ao estado inicial (chame stop antes).
        resetForTests: () => {
            config = { hostname: DEFAULT_HOSTNAME, enabled: true };
            started = false;
            disabledBy = null;
            current = null;
            responderOptions = {};
            listeners = { onState: null, onConflict: null };
            queue = Promise.resolve();
            lastStart = Promise.resolve();
        },
    };
}

const service = createService();

// Endereço pelo nome para a tela: 'http(s)://<nome em uso>.local:<porta>' só com o estado
// 'ativo'; null nos outros. scheme: o dos alunos ('https' só quando o certificado do
// servidor tem o nome: quem decide é quem chama).
function nameUrlFor(statusValue, port, scheme = 'http') {
    if (!statusValue || statusValue.estado !== 'ativo' || !statusValue.emUso) return null;
    return `${scheme === 'https' ? 'https' : 'http'}://${statusValue.emUso}.local:${port}`;
}

module.exports = {
    DEFAULT_HOSTNAME,
    HOSTNAME_PATTERN,
    MAX_SUFFIX,
    MDNS_ADDRESS,
    MDNS_PORT,
    STATES,
    TYPE_A,
    TYPE_AAAA,
    TYPE_ANY,
    TYPE_NSEC,
    buildPacket,
    createMdnsResponder,
    createService,
    disabledByEnvironment,
    isValidHostname,
    nameUrlFor,
    normalizeHostnameInput,
    parsePacket,
    readName,
    sameSubnet,
    service,
};
