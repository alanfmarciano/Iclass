// Nome fixo na rede da sala (fase 3, A21c / P6-S8, D19; OPS-10): o responder mDNS do
// IClass (backend/utils/mdnsResponder.js), sem pacote novo. Antes não havia nada: o aluno
// só tinha o IP, que muda de uma aula para outra, e o https (H6c) dependia do IP.
// Tudo aqui roda no loopback, com a porta UDP 0 (sorteada) no lugar da 5353 e um "grupo"
// que é uma porta local de teste (o multicast de verdade é conferido ao vivo).
const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');

const mdns = require('../../backend/utils/mdnsResponder.js');

const { TYPE_A, TYPE_AAAA, TYPE_ANY, TYPE_NSEC, buildPacket, parsePacket } = mdns;
const IFACES = [{ address: '192.168.0.10', netmask: '255.255.255.0' }];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Um socket de teste: guarda o que recebe e pode responder.
async function peer({ onPacket } = {}) {
    const socket = dgram.createSocket('udp4');
    const received = [];
    socket.on('message', (buf, rinfo) => {
        let packet = null;
        try { packet = parsePacket(buf); } catch (e) { packet = null; }
        received.push({ buf, rinfo, packet });
        if (onPacket && packet) onPacket(packet, rinfo, socket);
    });
    await new Promise(resolve => socket.bind(0, '127.0.0.1', resolve));
    return {
        socket,
        received,
        port: socket.address().port,
        send: (buf, port) => new Promise(resolve => socket.send(buf, port, '127.0.0.1', () => resolve())),
        close: () => new Promise(resolve => socket.close(resolve)),
    };
}

async function waitFor(check, ms = 2000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        const value = check();
        if (value) return value;
        await sleep(10);
    }
    return check();
}

function responderFor(sink, extra = {}) {
    return mdns.createMdnsResponder({
        hostname: 'iclass',
        port: 0,
        interfaces: () => IFACES,
        joinMulticast: false,
        multicastAddress: '127.0.0.1',
        multicastPort: sink.port,
        probeIntervalMs: 15,
        announceIntervalMs: 15,
        tiebreakRetryMs: 30,
        ...extra,
    });
}

test('[UC-REDE-006] pacote DNS: montagem com nomes comprimidos e leitura de volta', () => {
    const buf = buildPacket({
        id: 0x1234,
        flags: 0x8400,
        questions: [{ name: 'iclass.local', type: TYPE_A }],
        answers: [{ name: 'iclass.local', type: TYPE_A, ttl: 120, cacheFlush: true, address: '192.168.0.10' }],
        additionals: [{ name: 'iclass.local', type: TYPE_NSEC, ttl: 120, cacheFlush: true, types: [TYPE_A] }],
    });
    // O nome aparece uma vez por extenso; depois, ponteiro (0xC0 0x0C, o offset 12).
    assert.equal(buf.indexOf(Buffer.from('iclass')), 13);
    assert.equal(buf.indexOf(Buffer.from('iclass'), 14), buf.lastIndexOf(Buffer.from('iclass')), 'só o NSEC repete o nome (sem compressão nos dados)');
    assert.ok(buf.includes(Buffer.from([0xc0, 0x0c])));
    const packet = parsePacket(buf);
    assert.equal(packet.id, 0x1234);
    assert.equal(packet.response, true);
    assert.deepEqual(packet.questions, [{ name: 'iclass.local', type: TYPE_A, qclass: 1, unicast: false }]);
    assert.equal(packet.answers[0].address, '192.168.0.10');
    assert.equal(packet.answers[0].ttl, 120);
    assert.equal(packet.answers[0].cacheFlush, true);
    // NSEC: próximo nome = o próprio, janela 0 com só o tipo A (bit 1).
    const nsec = packet.additionals[0];
    assert.equal(nsec.type, TYPE_NSEC);
    assert.deepEqual([...nsec.data.subarray(-3)], [0, 1, 0x40]);
});

test('[UC-REDE-006] pacote malformado (ponteiro em laço, rótulo além do fim) é recusado sem travar', () => {
    const loop = Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0xc0, 12, 0, 1, 0, 1]);
    assert.throws(() => parsePacket(loop));
    const short = Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 20, 0x61]);
    assert.throws(() => parsePacket(short));
    assert.throws(() => parsePacket(Buffer.alloc(4)));
});

test('[UC-REDE-006] nome na rede: formato aceito e o que a pessoa digita', () => {
    assert.equal(mdns.normalizeHostnameInput('sala3'), 'sala3');
    assert.equal(mdns.normalizeHostnameInput(' Sala3 '), 'sala3');
    assert.equal(mdns.normalizeHostnameInput('sala3.local'), 'sala3');
    assert.equal(mdns.normalizeHostnameInput('Sala 3'), null);
    assert.equal(mdns.normalizeHostnameInput('sala_3'), null);
    assert.equal(mdns.normalizeHostnameInput('salão'), null);
    assert.equal(mdns.normalizeHostnameInput('-sala'), null);
    assert.equal(mdns.normalizeHostnameInput('localhost'), null);
    assert.equal(mdns.normalizeHostnameInput('a'.repeat(33)), null);
    assert.equal(mdns.normalizeHostnameInput('a'.repeat(32)), 'a'.repeat(32));
    assert.equal(mdns.sameSubnet('192.168.0.10', '192.168.0.77', '255.255.255.0'), true);
    assert.equal(mdns.sameSubnet('192.168.0.10', '192.168.1.77', '255.255.255.0'), false);
    assert.equal(mdns.sameSubnet('10.1.2.3', '10.9.9.9', '255.0.0.0'), true);
});

test('[UC-REDE-006] pergunta unicast legada no loopback: resposta A com o mesmo ID, a pergunta repetida e TTL ≤ 10', async () => {
    const sink = await peer();
    const responder = responderFor(sink);
    const final = await responder.start();
    assert.equal(final.estado, 'ativo');
    assert.equal(final.emUso, 'iclass');
    const client = await peer();
    try {
        await client.send(buildPacket({ id: 0xbeef, questions: [{ name: 'IClass.Local', type: TYPE_A }] }), final.porta);
        const reply = await waitFor(() => client.received[0]);
        assert.ok(reply, 'respondeu');
        const packet = reply.packet;
        assert.equal(packet.id, 0xbeef);
        assert.equal(packet.response, true);
        assert.equal(packet.questions[0].name.toLowerCase(), 'iclass.local');
        assert.equal(packet.answers.length, 1);
        assert.equal(packet.answers[0].type, TYPE_A);
        // Quem perguntou (127.0.0.1) não está na sub-rede do adaptador: vale o adaptador.
        assert.equal(packet.answers[0].address, '192.168.0.10');
        assert.ok(packet.answers[0].ttl <= 10);
        assert.equal(packet.answers[0].cacheFlush, false, 'unicast legado sem o bit de cache-flush');

        // Outro nome, outro tipo de registro ou outra classe: nenhuma resposta.
        await client.send(buildPacket({ id: 2, questions: [{ name: 'outro.local', type: TYPE_A }] }), final.porta);
        await client.send(buildPacket({ id: 3, questions: [{ name: 'iclass.local', type: 16 }] }), final.porta);
        await client.send(Buffer.from('lixo que não é DNS'), final.porta);
        await sleep(120);
        assert.equal(client.received.length, 1);

        // AAAA: a negativa NSEC (só há A), com o A junto.
        await client.send(buildPacket({ id: 4, questions: [{ name: 'iclass.local', type: TYPE_AAAA }] }), final.porta);
        const aaaa = await waitFor(() => client.received[1]);
        assert.equal(aaaa.packet.id, 4);
        assert.equal(aaaa.packet.answers[0].type, TYPE_NSEC);
        assert.equal(aaaa.packet.additionals[0].address, '192.168.0.10');
    } finally {
        await responder.stop();
        await client.close();
        await sink.close();
    }
});

test('[UC-REDE-006] pergunta mDNS de verdade: QU responde direto e sem QU responde no grupo, com TTL 120', async () => {
    const sink = await peer();
    const client = await peer();
    const responder = responderFor(sink, { standardPort: client.port });
    try {
        const started = await responder.start();
        assert.equal(started.estado, 'ativo');
        await waitFor(() => sink.received.filter(item => item.packet && item.packet.response).length >= 2);
        const before = sink.received.length;
        await client.send(buildPacket({ questions: [{ name: 'iclass.local', type: TYPE_ANY, unicast: true }] }), started.porta);
        const direct = await waitFor(() => client.received[0]);
        assert.equal(direct.packet.id, 0);
        assert.equal(direct.packet.answers[0].address, '192.168.0.10');
        assert.equal(direct.packet.answers[0].ttl, 120);
        assert.equal(direct.packet.answers[0].cacheFlush, true);
        assert.equal(direct.packet.questions.length, 0);

        await client.send(buildPacket({ questions: [{ name: 'iclass.local', type: TYPE_A }] }), started.porta);
        const group = await waitFor(() => sink.received.slice(before).find(item => item.packet && item.packet.response));
        assert.ok(group, 'resposta no grupo');
        assert.equal(group.packet.answers[0].address, '192.168.0.10');
        assert.equal(client.received.length, 1, 'sem QU, nada direto');

        // Quem já tem o A com mais da metade do TTL não recebe de novo (RFC 6762 §7.1).
        const count = sink.received.length;
        await client.send(buildPacket({
            questions: [{ name: 'iclass.local', type: TYPE_A }],
            answers: [{ name: 'iclass.local', type: TYPE_A, ttl: 100, address: '192.168.0.10' }],
        }), started.porta);
        await sleep(120);
        assert.equal(sink.received.length, count);
    } finally {
        await responder.stop();
        await client.close();
        await sink.close();
    }
});

test('[UC-REDE-006] sondagem: 3 perguntas antes de anunciar e anúncio com o IP de cada adaptador', async () => {
    const sink = await peer();
    const responder = responderFor(sink);
    try {
        const started = await responder.start();
        assert.equal(started.estado, 'ativo');
        const probes = sink.received.filter(item => item.packet && !item.packet.response);
        assert.equal(probes.length, 3);
        probes.forEach(({ packet }) => {
            assert.equal(packet.questions[0].name, 'iclass.local');
            assert.equal(packet.questions[0].type, TYPE_ANY);
            assert.equal(packet.questions[0].unicast, true);
            assert.equal(packet.authorities[0].address, '192.168.0.10');
        });
        const announces = await waitFor(() => {
            const list = sink.received.filter(item => item.packet && item.packet.response);
            return list.length >= 2 ? list : null;
        });
        assert.equal(announces[0].packet.answers[0].ttl, 120);
        assert.equal(announces[0].packet.answers[0].address, '192.168.0.10');
    } finally {
        await responder.stop();
        await sink.close();
    }
});

test('[UC-REDE-006] outro computador responde pelo nome durante a sondagem: usa iclass-2 e registra o conflito', async () => {
    // O "outro computador" responde por iclass.local (com o IP dele), não por iclass-2.
    const sink = await peer({
        onPacket(packet, rinfo, socket) {
            if (packet.response || !packet.questions.some(q => q.name.toLowerCase() === 'iclass.local')) return;
            const reply = buildPacket({ flags: 0x8400, answers: [{ name: 'iclass.local', type: TYPE_A, ttl: 120, cacheFlush: true, address: '192.168.0.99' }] });
            socket.send(reply, rinfo.port, '127.0.0.1');
        },
    });
    const conflicts = [];
    const states = [];
    const responder = responderFor(sink, { onConflict: info => conflicts.push(info), onState: s => states.push(s.estado) });
    try {
        const started = await responder.start();
        assert.equal(started.estado, 'ativo');
        assert.equal(started.emUso, 'iclass-2');
        assert.deepEqual(started.conflitoCom, { nome: 'iclass', ip: '192.168.0.99' });
        assert.deepEqual(conflicts, [{ pedido: 'iclass', emUso: 'iclass-2', ip: '192.168.0.99' }]);
        assert.deepEqual(states, ['sondando', 'ativo']);
        // Responde por iclass-2.local, não por iclass.local.
        const client = await peer();
        await client.send(buildPacket({ id: 7, questions: [{ name: 'iclass.local', type: TYPE_A }] }), started.porta);
        await client.send(buildPacket({ id: 8, questions: [{ name: 'iclass-2.local', type: TYPE_A }] }), started.porta);
        const reply = await waitFor(() => client.received[0]);
        await sleep(80);
        assert.equal(client.received.length, 1);
        assert.equal(reply.packet.id, 8);
        await client.close();
    } finally {
        await responder.stop();
        await sink.close();
    }
});

test('[UC-REDE-006] todos os nomes de iclass a iclass-9 em uso: estado "conflito", sem responder por nenhum', async () => {
    const sink = await peer({
        onPacket(packet, rinfo, socket) {
            if (packet.response) return;
            const name = packet.questions[0] && packet.questions[0].name;
            if (!name) return;
            socket.send(buildPacket({ flags: 0x8400, answers: [{ name, type: TYPE_A, ttl: 120, address: '192.168.0.50' }] }), rinfo.port, '127.0.0.1');
        },
    });
    const conflicts = [];
    const responder = responderFor(sink, { onConflict: info => conflicts.push(info) });
    try {
        const started = await responder.start();
        assert.equal(started.estado, 'conflito');
        assert.equal(started.emUso, null);
        assert.equal(started.conflitoCom.nome, 'iclass');
        const asked = new Set(sink.received.filter(item => item.packet && !item.packet.response).map(item => item.packet.questions[0].name));
        assert.deepEqual([...asked], ['iclass.local', ...[2, 3, 4, 5, 6, 7, 8, 9].map(n => `iclass-${n}.local`)]);
        assert.deepEqual(conflicts, [{ pedido: 'iclass', emUso: null, ip: '192.168.0.50' }]);
    } finally {
        await responder.stop();
        await sink.close();
    }
});

test('[UC-REDE-006] despedida (TTL 0) de quem sai não conta como nome em uso; desempate de duas sondagens', async () => {
    let mode = 'goodbye';
    const sink = await peer({
        onPacket(packet, rinfo, socket) {
            if (packet.response || !packet.questions.some(q => q.name === 'iclass.local')) return;
            if (mode === 'goodbye') {
                socket.send(buildPacket({ flags: 0x8400, answers: [{ name: 'iclass.local', type: TYPE_A, ttl: 0, address: '192.168.0.99' }] }), rinfo.port, '127.0.0.1');
            } else if (mode === 'tiebreak') {
                // Outro computador sondando o mesmo nome agora, com um IP "maior": ele ganha
                // o desempate, e este espera e sonda de novo (uma vez só, aqui).
                mode = 'quiet';
                socket.send(buildPacket({
                    questions: [{ name: 'iclass.local', type: TYPE_ANY, unicast: true }],
                    authorities: [{ name: 'iclass.local', type: TYPE_A, ttl: 120, address: '192.168.0.200' }],
                }), rinfo.port, '127.0.0.1');
            }
        },
    });
    try {
        const first = responderFor(sink);
        const one = await first.start();
        assert.equal(one.emUso, 'iclass', 'despedida não é uso');
        await first.stop();

        mode = 'tiebreak';
        const second = responderFor(sink);
        const begin = Date.now();
        const two = await second.start();
        assert.equal(two.emUso, 'iclass');
        assert.ok(Date.now() - begin >= 30, 'esperou para sondar de novo');
        const probes = sink.received.filter(item => item.packet && !item.packet.response && item.packet.questions[0].name === 'iclass.local');
        assert.ok(probes.length >= 6, `sondou de novo (${probes.length})`);
        await second.stop();
    } finally {
        await sink.close();
    }
});

test('[UC-REDE-006] porta UDP ocupada: estado "indisponivel", sem exceção', async () => {
    const holder = dgram.createSocket('udp4');
    await new Promise(resolve => holder.bind(0, resolve));
    const busyPort = holder.address().port;
    const states = [];
    const responder = mdns.createMdnsResponder({
        hostname: 'iclass',
        port: busyPort,
        interfaces: () => IFACES,
        joinMulticast: false,
        // Sem reuseAddr, como o mDNS do Windows ou outro programa que prende a porta.
        createSocket: () => dgram.createSocket({ type: 'udp4' }),
        onState: s => states.push(s.estado),
    });
    try {
        const result = await responder.start();
        assert.equal(result.estado, 'indisponivel');
        assert.equal(result.erro, 'EADDRINUSE');
        assert.deepEqual(states, ['indisponivel']);
        const stopped = await responder.stop();
        assert.equal(stopped.estado, 'desligado');
    } finally {
        await new Promise(resolve => holder.close(resolve));
    }
});

test('[UC-REDE-006] ao parar, manda a despedida com TTL 0', async () => {
    const sink = await peer();
    const responder = responderFor(sink);
    try {
        await responder.start();
        await sleep(60);
        const before = sink.received.length;
        const stopped = await responder.stop();
        assert.equal(stopped.estado, 'desligado');
        const goodbye = await waitFor(() => sink.received.slice(before).find(item => item.packet && item.packet.response));
        assert.ok(goodbye, 'despedida enviada');
        assert.equal(goodbye.packet.answers[0].name, 'iclass.local');
        assert.equal(goodbye.packet.answers[0].ttl, 0);
    } finally {
        await sink.close();
    }
});

test('[UC-REDE-006] parar no meio da sondagem não deixa nada pendurado', async () => {
    const sink = await peer();
    const responder = responderFor(sink, { probeIntervalMs: 500 });
    try {
        const starting = responder.start();
        await sleep(50);
        const stopped = await responder.stop();
        assert.equal(stopped.estado, 'desligado');
        const result = await Promise.race([starting, sleep(1500).then(() => 'pendurado')]);
        assert.notEqual(result, 'pendurado');
    } finally {
        await sink.close();
    }
});

test('[UC-REDE-006] serviço: sem start fica desligado; start, troca de nome e desligar; modo teste não liga', async () => {
    const service = mdns.createService();
    const sink = await peer();
    try {
        assert.equal(service.status().estado, 'desligado');
        assert.equal(service.status().desligadoPor, 'nao-iniciado');
        // Sem start (testes com createApp, scripts): reconfigure só guarda.
        const kept = await service.reconfigure({ hostname: 'sala3', enabled: true });
        assert.equal(kept.configurado, 'sala3');
        assert.equal(kept.estado, 'desligado');

        const options = { port: 0, interfaces: () => IFACES, joinMulticast: false, multicastAddress: '127.0.0.1', multicastPort: sink.port, probeIntervalMs: 10, announceIntervalMs: 10 };
        const states = [];
        const on = await service.start({ hostname: 'iclass', enabled: true, ...options, onState: s => states.push(`${s.estado}:${s.emUso || ''}`) });
        assert.equal(on.estado, 'ativo');
        assert.equal(on.emUso, 'iclass');
        assert.equal(on.mdns, true);
        assert.equal(on.desligadoPor, null);

        const renamed = await service.reconfigure({ hostname: 'sala3', enabled: true });
        assert.equal(renamed.estado, 'ativo');
        assert.equal(renamed.emUso, 'sala3');
        assert.equal(renamed.configurado, 'sala3');
        // O de antes se despediu (TTL 0 de iclass.local) antes de o novo sondar.
        const goodbye = sink.received.find(item => item.packet && item.packet.response && item.packet.answers.some(a => a.name === 'iclass.local' && a.ttl === 0));
        assert.ok(goodbye, 'despedida do nome antigo');
        // Repetir a mesma configuração não reinicia.
        const count = states.length;
        await service.reconfigure({ hostname: 'sala3', enabled: true });
        assert.equal(states.length, count);

        const off = await service.reconfigure({ hostname: 'sala3', enabled: false });
        assert.equal(off.estado, 'desligado');
        assert.equal(off.desligadoPor, 'configuracao');
        assert.equal(mdns.nameUrlFor(off, 3000), null);
        assert.deepEqual(states.filter(s => s.startsWith('ativo')), ['ativo:iclass', 'ativo:sala3']);

        await service.stop();
        const test = await service.start({ hostname: 'iclass', enabled: true, disabledBy: 'modo-teste', ...options });
        assert.equal(test.estado, 'desligado');
        assert.equal(test.desligadoPor, 'modo-teste');
        await service.stop();
        assert.equal(service.status().desligadoPor, 'nao-iniciado');
    } finally {
        await service.stop();
        await sink.close();
    }
});

test('[UC-REDE-006] endereço pelo nome só com o estado ativo', () => {
    assert.equal(mdns.nameUrlFor({ estado: 'ativo', emUso: 'iclass' }, 3000), 'http://iclass.local:3000');
    assert.equal(mdns.nameUrlFor({ estado: 'ativo', emUso: 'sala3' }, 3000, 'https'), 'https://sala3.local:3000');
    ['sondando', 'conflito', 'indisponivel', 'desligado'].forEach(estado => {
        assert.equal(mdns.nameUrlFor({ estado, emUso: 'iclass' }, 3000), null, estado);
    });
});

// Servidor de verdade (fixtures/server-main-child.js) com o nome ligado: o banner mostra o
// nome, o certificado ganha <nome>.local, e o desligar (SIGTERM) manda a despedida (TTL 0)
// sem tirar o nome do certificado. Antes, o desligar refazia o certificado sem o nome (e o
// boot seguinte o refazia de novo com ele) e imprimia "Nome na rede desligado".
test('[UC-REDE-006] servidor de verdade: nome no banner e no certificado; o desligar se despede sem refazer o certificado', { timeout: 60000 }, async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const { X509Certificate } = require('node:crypto');
    const proc = require('./fixtures/server-process.js');
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-mdns-server-'));
    const interfacesFile = path.join(dataDir, 'interfaces.json');
    fs.writeFileSync(interfacesFile, JSON.stringify({
        'Wi-Fi': [{ address: '192.168.0.10', netmask: '255.255.255.0', family: 'IPv4', mac: '00:11:22:33:44:55', internal: false, cidr: '192.168.0.10/24' }],
    }));
    const sink = await peer();
    const port = await proc.freePort();
    const server = proc.launch(require('node:path').join(__dirname, 'fixtures', 'server-main-child.js'), {
        dataDir,
        port,
        env: { ICLASS_MDNS: '1', ICLASS_MDNS_PORT: '0', ICLASS_TEST_INTERFACES_FILE: interfacesFile, ICLASS_TEST_MDNS_SINK: `127.0.0.1:${sink.port}` },
    });
    const certNames = () => new X509Certificate(fs.readFileSync(path.join(dataDir, 'tls', 'servidor.crt.pem'))).subjectAltName;
    try {
        await proc.waitForHealth(server.base, { exited: server.exited });
        await proc.waitFor(() => /Nome na rede: .*iclass\.local:\d+.*\(ativo\)/.test(server.output()), { what: 'linha do nome no banner' });
        assert.match(server.output(), new RegExp(`Nome na rede: .*http://iclass\\.local:${port}`));
        assert.match(certNames(), /DNS:iclass\.local/);
        const announced = sink.received.some(({ packet }) => packet && packet.response
            && packet.answers.some(answer => answer.name === 'iclass.local' && answer.type === TYPE_A && answer.ttl > 0 && answer.address === '192.168.0.10'));
        assert.ok(announced, 'anunciou iclass.local com o IP do adaptador');
        const before = sink.received.length;

        server.child.kill('SIGTERM');
        const exit = await server.exited;
        assert.equal(exit.code, 0, server.output());
        const goodbye = sink.received.slice(before).some(({ packet }) => packet && packet.response
            && packet.answers.some(answer => answer.name === 'iclass.local' && answer.ttl === 0));
        assert.ok(goodbye, 'despedida com TTL 0 ao desligar');
        assert.match(certNames(), /DNS:iclass\.local/, 'o certificado continua com o nome para o próximo boot');
        const afterStop = server.output().split('Desligando o servidor')[1] || '';
        assert.doesNotMatch(afterStop, /Certificado do servidor refeito|Nome na rede desligado/, afterStop);
    } finally {
        if (server.child.exitCode === null) server.child.kill('SIGKILL');
        await server.exited;
        await sink.close();
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

// ---- Ajuste 1 da A21c ----------------------------------------------------------------------

// Resposta pelo nome que aponta para um IP deste computador não é "outro computador": é o
// mDNS do próprio Windows respondendo pelo nome do computador (um Windows chamado ICLASS)
// ou um segundo IClass na mesma máquina. Registro idêntico não é conflito (RFC 6762 §8.2 e
// §9). Antes, o IClass ia sem motivo para iclass-2 com conflitoCom.ip = o próprio IP.
test('[UC-REDE-006] resposta pelo nome com o IP deste computador não é conflito (na sondagem e depois)', async () => {
    const own = ['192.168.0.10', '10.8.0.2'];
    for (const address of own) {
        let replyWith = address;
        const sink = await peer({
            onPacket(packet, rinfo, socket) {
                if (packet.response || !packet.questions.some(q => q.name.toLowerCase() === 'iclass.local')) return;
                socket.send(buildPacket({ flags: 0x8400, answers: [
                    { name: 'ICLASS.local', type: TYPE_A, ttl: 120, cacheFlush: true, address: replyWith },
                ] }), rinfo.port, '127.0.0.1');
            },
        });
        const conflicts = [];
        const states = [];
        // 192.168.0.10 é o adaptador do nome; 10.8.0.2, outro adaptador deste computador
        // (a VPN), que não anuncia o nome mas continua sendo este computador.
        const responder = responderFor(sink, {
            localAddresses: () => ['127.0.0.1', '10.8.0.2'],
            onConflict: info => conflicts.push(info),
            onState: s => states.push(s.estado),
        });
        try {
            const started = await responder.start();
            assert.equal(started.estado, 'ativo', address);
            assert.equal(started.emUso, 'iclass', address);
            assert.equal(started.conflitoCom, null, address);
            assert.deepEqual(conflicts, [], address);

            // Já ativo: a mesma resposta (este computador) não faz sondar de novo...
            const client = await peer();
            await client.send(buildPacket({ flags: 0x8400, answers: [{ name: 'iclass.local', type: TYPE_A, ttl: 120, address }] }), started.porta);
            await sleep(120);
            assert.deepEqual(states, ['sondando', 'ativo'], address);
            // ...e a de outro IP faz (outro computador ligou com o mesmo nome): sonda de
            // novo e, como ele agora responde por iclass.local, fica com iclass-2.
            replyWith = '192.168.0.99';
            await client.send(buildPacket({ flags: 0x8400, answers: [{ name: 'iclass.local', type: TYPE_A, ttl: 120, address: '192.168.0.99' }] }), started.porta);
            const moved = await waitFor(() => responder.status().emUso === 'iclass-2' && responder.status());
            assert.ok(moved, `sondou de novo (${address})`);
            assert.deepEqual(moved.conflitoCom, { nome: 'iclass', ip: '192.168.0.99' });
            await client.close();
        } finally {
            await responder.stop();
            await sink.close();
        }
    }
});

// Socket de mentira: deixa o teste entregar perguntas com qualquer IP de origem (no
// loopback, a origem é sempre 127.0.0.1) e guarda o que o responder mandaria.
function fakeSocketFactory() {
    const sent = [];
    const handlers = {};
    let instance = null;
    const create = () => {
        instance = {
            on(event, fn) { (handlers[event] = handlers[event] || []).push(fn); return instance; },
            bind(opts, cb) { setImmediate(cb); },
            address() { return { address: '0.0.0.0', port: 5353 }; },
            setMulticastTTL() {}, setMulticastLoopback() {}, setMulticastInterface() {},
            addMembership() {}, dropMembership() {},
            send(buf, offset, length, port, address, cb) {
                let packet = null;
                try { packet = parsePacket(buf); } catch (e) { packet = null; }
                sent.push({ packet, port, address });
                setImmediate(() => cb && cb(null));
            },
            close(cb) { (handlers.close || []).forEach(fn => fn()); if (cb) setImmediate(cb); },
        };
        return instance;
    };
    const deliver = (buf, rinfo) => (handlers.message || []).forEach(fn => fn(buf, { family: 'IPv4', size: buf.length, ...rinfo }));
    return { create, sent, deliver };
}

// RFC 6762 §11: só quem está na rede da sala recebe o IP. Antes, uma pergunta direta que
// chegava pela VPN (rede da secretaria) recebia o IP do primeiro adaptador.
test('[UC-REDE-006] pergunta de fora da rede da sala (VPN, outra sub-rede) fica sem resposta', async () => {
    const fake = fakeSocketFactory();
    const responder = mdns.createMdnsResponder({
        hostname: 'iclass',
        interfaces: () => [{ address: '192.168.0.10', netmask: '255.255.255.0' }],
        localAddresses: () => ['127.0.0.1', '192.168.0.10', '10.8.0.2'],
        joinMulticast: false,
        createSocket: fake.create,
        probeIntervalMs: 5,
        announceIntervalMs: 5,
    });
    // As esperas do responder não seguram o processo (unref) e o socket é de mentira:
    // este timer mantém o teste vivo até o fim.
    const keepAlive = setInterval(() => {}, 1000);
    try {
        const started = await responder.start();
        assert.equal(started.estado, 'ativo');
        await sleep(40);
        const ask = (id, address) => {
            const before = fake.sent.length;
            fake.deliver(buildPacket({ id, questions: [{ name: 'iclass.local', type: TYPE_A }] }), { address, port: 40000 });
            return sleep(20).then(() => fake.sent.slice(before).filter(item => item.packet && item.packet.id === id));
        };
        // Celular no Wi-Fi da sala: o IP do Wi-Fi.
        const lan = await ask(11, '192.168.0.57');
        assert.equal(lan.length, 1);
        assert.equal(lan[0].address, '192.168.0.57');
        assert.equal(lan[0].packet.answers[0].address, '192.168.0.10');
        // Este computador (127.x ou um IP dele) e o link-local também recebem.
        assert.equal((await ask(12, '127.0.0.1')).length, 1);
        assert.equal((await ask(13, '10.8.0.2')).length, 1);
        assert.equal((await ask(14, '169.254.20.30')).length, 1);
        // Da rede da secretaria pela VPN ou de outra sub-rede: nada.
        assert.equal((await ask(15, '10.8.0.77')).length, 0);
        assert.equal((await ask(16, '192.168.1.57')).length, 0);
        assert.equal((await ask(17, '200.160.2.3')).length, 0);
    } finally {
        await responder.stop();
        clearInterval(keepAlive);
    }
});

// O vigia de 30 s (refreshMemberships) tenta abrir a porta de novo quando ela estava
// ocupada: a porta que ficou livre liga o nome sem reiniciar o IClass. Antes, só a falha
// de entrar no grupo era tentada de novo; com a porta presa no boot, o nome só voltava
// reiniciando o servidor.
test('[UC-REDE-006] porta UDP que fica livre: o vigia liga o nome sem reiniciar', async () => {
    const sink = await peer();
    const holder = dgram.createSocket('udp4');
    await new Promise(resolve => holder.bind(0, '0.0.0.0', resolve));
    const busyPort = holder.address().port;
    const states = [];
    let attempts = 0;
    const responder = responderFor(sink, {
        port: busyPort,
        createSocket: () => { attempts += 1; return dgram.createSocket({ type: 'udp4' }); },
        onState: s => states.push(s.estado),
    });
    try {
        assert.equal((await responder.start()).estado, 'indisponivel');
        // Continua ocupada: tenta, fica 'indisponivel' sem nova mudança de estado.
        responder.refreshMemberships();
        await waitFor(() => attempts >= 2);
        await sleep(40);
        assert.equal(responder.status().estado, 'indisponivel');
        assert.deepEqual(states, ['indisponivel']);
        // Livre: a próxima volta do vigia abre a porta, sonda e anuncia.
        await new Promise(resolve => holder.close(resolve));
        responder.refreshMemberships();
        const active = await waitFor(() => responder.status().estado === 'ativo' && responder.status());
        assert.ok(active, 'ligou depois que a porta ficou livre');
        assert.equal(active.emUso, 'iclass');
        assert.equal(active.porta, busyPort);
        assert.equal(active.erro, null);
        assert.deepEqual(states, ['indisponivel', 'sondando', 'ativo']);
    } finally {
        await responder.stop();
        try { holder.close(); } catch (e) { /* já fechado */ }
        await sink.close();
    }
    // Parado, o vigia não abre a porta de novo.
    const before = attempts;
    responder.refreshMemberships();
    await sleep(30);
    assert.equal(attempts, before);
});

// O vigia de 30 s pede a entrada no grupo de novo por TODOS os adaptadores. Antes, só os
// adaptadores novos: o Wi-Fi que cai e volta com o mesmo IP entre duas voltas tira o
// socket do grupo sem o IP sumir da lista, e as perguntas no grupo (QM, as dos celulares)
// ficavam sem resposta até mudar o IP ou reiniciar o IClass.
test('[UC-REDE-006] Wi-Fi que cai e volta com o mesmo IP: o vigia entra no grupo de novo', async () => {
    const memberships = new Set();
    const adds = [];
    const fake = fakeSocketFactory();
    const create = () => {
        const socket = fake.create();
        socket.addMembership = (group, address) => {
            adds.push(address);
            const key = `${group}|${address}`;
            if (memberships.has(key)) {
                const error = new Error('addMembership EADDRINUSE');
                error.code = 'EADDRINUSE';
                throw error;
            }
            memberships.add(key);
        };
        socket.dropMembership = (group, address) => { memberships.delete(`${group}|${address}`); };
        return socket;
    };
    const responder = mdns.createMdnsResponder({
        hostname: 'iclass',
        interfaces: () => [{ address: '192.168.0.10', netmask: '255.255.255.0' }],
        joinMulticast: true,
        createSocket: create,
        probeIntervalMs: 5,
        announceIntervalMs: 5,
    });
    const keepAlive = setInterval(() => {}, 1000);
    try {
        assert.equal((await responder.start()).estado, 'ativo');
        assert.deepEqual([...memberships], ['224.0.0.251|192.168.0.10']);
        // Ainda no grupo: o vigia pede de novo, o sistema diz EADDRINUSE e nada muda.
        responder.refreshMemberships();
        assert.deepEqual([...memberships], ['224.0.0.251|192.168.0.10']);
        assert.equal(responder.status().estado, 'ativo');
        // O Wi-Fi caiu e voltou com o mesmo IP: o sistema tirou o socket do grupo.
        memberships.clear();
        const before = adds.length;
        responder.refreshMemberships();
        assert.equal(adds.length, before + 1, 'pediu a entrada no grupo de novo');
        assert.deepEqual([...memberships], ['224.0.0.251|192.168.0.10'], 'de volta no grupo sem mudar o IP');
        assert.equal(responder.status().estado, 'ativo');
    } finally {
        await responder.stop();
        clearInterval(keepAlive);
    }
});

// Quem desliga o anúncio pelo ambiente. Antes, só o TEST_MODE=1: os testes que sobem o
// servidor de verdade sem TEST_MODE abriam a UDP 5353 real e anunciavam iclass.local com
// o IP da máquina na rede de quem roda os testes (e, mortos sem a despedida, deixavam o
// nome no cache dos aparelhos por 2 min).
test('[UC-REDE-006] ambiente: TEST_MODE, ICLASS_MDNS=0 e o node --test desligam o anúncio; ICLASS_MDNS=1 liga', () => {
    const off = mdns.disabledByEnvironment;
    assert.equal(off({}), null, 'na escola: segue settings.network.mdns');
    assert.equal(off({ TEST_MODE: '0' }), null);
    assert.equal(off({ TEST_MODE: '1' }), 'modo-teste');
    assert.equal(off({ ICLASS_MDNS: '0' }), 'modo-teste');
    assert.equal(off({ TEST_MODE: '0', ICLASS_MDNS: '0' }), 'modo-teste');
    assert.equal(off({ TEST_MODE: '0', NODE_TEST_CONTEXT: 'child-v8' }), 'modo-teste');
    assert.equal(off({ TEST_MODE: '1', ICLASS_MDNS: '1' }), null);
    assert.equal(off({ NODE_TEST_CONTEXT: 'child-v8', ICLASS_MDNS: '1' }), null);
    // O ambiente dos servidores de teste já sai com o nome desligado.
    const proc = require('./fixtures/server-process.js');
    assert.equal(proc.processEnv('/tmp/x', 1).ICLASS_MDNS, '0');
    assert.equal(off(proc.processEnv('/tmp/x', 1, { TEST_MODE: '0' })), 'modo-teste');
    assert.equal(proc.processEnv('/tmp/x', 1, { ICLASS_MDNS: '1' }).ICLASS_MDNS, '1');
});

// Servidor de verdade sem TEST_MODE, como nos testes de instalação limpa e de licença:
// nem a linha "Nome na rede" nem a UDP 5353 no lembrete do firewall (o anúncio não liga).
// Uma vez pelo ambiente dos testes (ICLASS_MDNS=0) e uma pela rede de segurança do
// node --test (sem ICLASS_MDNS, com NODE_TEST_CONTEXT).
test('[UC-REDE-006] servidor de verdade nos testes (TEST_MODE=0) não anuncia o nome na rede', { timeout: 120000 }, async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const proc = require('./fixtures/server-process.js');
    const child = path.join(__dirname, 'fixtures', 'server-main-child.js');
    for (const env of [{ TEST_MODE: '0' }, { TEST_MODE: '0', ICLASS_MDNS: undefined, NODE_TEST_CONTEXT: 'child-v8' }]) {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-mdns-off-'));
        const server = proc.launch(child, {
            dataDir: path.join(root, 'data'),
            port: await proc.freePort(),
            env: { ...env, ICLASS_CONTENT_DIR: path.join(root, 'content'), ICLASS_ARCHIVE_DIR: path.join(root, 'arquivados') },
        });
        try {
            await proc.waitForHealth(server.base, { exited: server.exited, timeoutMs: 60000 });
            await proc.waitFor(() => /Para os alunos/.test(server.output()), { what: 'banner' });
            assert.doesNotMatch(server.output(), /Nome na rede|UDP 5353|iclass\.local/, JSON.stringify(env));
        } finally {
            server.child.kill('SIGTERM');
            await server.exited;
            fs.rmSync(root, { recursive: true, force: true });
        }
    }
});
