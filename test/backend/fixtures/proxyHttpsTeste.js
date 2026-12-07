// Proxy https de teste no papel do Caddy (trilha N, N1b): recebe o visitante pela conexão
// segura (certificado de uma CA de teste, gerada por utils/tlsCertificates.js numa pasta
// temporária) e repassa ao IClass em http://127.0.0.1:<porta>, como o Caddyfile do
// servidor faz:
// - X-Forwarded-Proto 'https' (ou 'http' no listener sem cifra, o Caddy mal configurado
//   que repassasse o http em vez de redirecionar);
// - X-Forwarded-Host com o Host do pedido;
// - X-Forwarded-For com o IP do visitante. O visitante de verdade aqui é o próprio teste
//   (127.0.0.1); o IP do "visitante da internet" é visitorIp. Por padrão o X-Forwarded-For
//   que o visitante mandou é jogado fora (o Caddy não confia nele); com append: true, o
//   valor dele fica à esquerda (o jeito do nginx com $proxy_add_x_forwarded_for).
// Uso: const proxy = await startTestProxy({ targetPort, tlsDir }); proxy.request(...);
// await proxy.close().
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { ensureTlsMaterial } = require('../../../backend/utils/tlsCertificates.js');

const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'];

function cleanHeaders(headers) {
    const out = { ...headers };
    HOP_BY_HOP.forEach(name => { delete out[name]; });
    return out;
}

async function startTestProxy({ targetPort, tlsDir, visitorIp = '203.0.113.77' }) {
    fs.mkdirSync(tlsDir, { recursive: true });
    const material = ensureTlsMaterial({ dir: path.join(tlsDir, 'proxy'), addresses: [] });
    const settings = { visitorIp, append: false };
    const sockets = new Set();

    function forward(proto) {
        return (req, res) => {
            const headers = cleanHeaders(req.headers);
            const received = req.headers['x-forwarded-for'];
            delete headers['x-forwarded-for'];
            delete headers['x-forwarded-proto'];
            delete headers['x-forwarded-host'];
            headers['x-forwarded-for'] = settings.append && received ? `${received}, ${settings.visitorIp}` : settings.visitorIp;
            headers['x-forwarded-proto'] = proto;
            headers['x-forwarded-host'] = req.headers.host || '';
            const upstream = http.request({ host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers, agent: false }, answer => {
                res.writeHead(answer.statusCode, cleanHeaders(answer.headers));
                answer.pipe(res);
            });
            upstream.on('error', () => {
                if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
                res.end('proxy de teste: o IClass não respondeu');
            });
            req.pipe(upstream);
        };
    }

    const secure = https.createServer({ key: material.key, cert: material.cert }, forward('https'));
    const plain = http.createServer(forward('http'));
    for (const server of [secure, plain]) {
        server.on('connection', socket => {
            sockets.add(socket);
            socket.on('close', () => sockets.delete(socket));
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    }

    // Pedido do "navegador" ao proxy: scheme 'https' (pela conexão segura, confiando na CA
    // de teste) ou 'http' (o listener sem cifra). Devolve { status, headers, body, text }.
    function request(scheme, { method = 'GET', path: pathName = '/', headers = {}, body } = {}) {
        const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
        const mod = scheme === 'https' ? https : http;
        const port = (scheme === 'https' ? secure : plain).address().port;
        return new Promise((resolve, reject) => {
            const req = mod.request({
                host: '127.0.0.1', port, method, path: pathName, agent: false,
                headers: {
                    host: 'iclass.escola.test',
                    ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}),
                    ...headers,
                },
                // O certificado de teste vale para localhost e 127.0.0.1; o Host continua o
                // do endereço público.
                ...(scheme === 'https' ? { ca: material.ca.certPem, servername: 'localhost' } : {}),
            }, res => {
                const chunks = [];
                res.on('data', chunk => chunks.push(chunk));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    let json = null;
                    try { json = JSON.parse(text); } catch (e) { json = null; }
                    resolve({ status: res.statusCode, headers: res.headers, body: json, text });
                });
            });
            req.on('error', reject);
            if (payload) req.write(payload);
            req.end();
        });
    }

    async function close() {
        sockets.forEach(socket => socket.destroy());
        await Promise.all([secure, plain].map(server => new Promise(resolve => server.close(() => resolve()))));
    }

    return {
        ca: material.ca.certPem,
        httpsPort: () => secure.address().port,
        httpPort: () => plain.address().port,
        // Troca o jeito do X-Forwarded-For (append) e o IP do visitante simulado.
        configure: ({ append, visitorIp: ip } = {}) => {
            if (append !== undefined) settings.append = append === true;
            if (ip) settings.visitorIp = ip;
        },
        request,
        close,
    };
}

module.exports = { startTestProxy };
