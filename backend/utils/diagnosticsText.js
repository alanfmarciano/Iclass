// Texto do resumo para o suporte (fase 4, D3 = G6-S3; OPS-11, OPS-22): o que a tela mostra
// para copiar e colar no WhatsApp e o resumo.txt do pacote de diagnóstico. Recebe o resumo
// que utils/diagnostics.js monta (já mascarado) e só escreve: nada aqui lê arquivo, banco
// ou configuração. Datas no relógio deste computador (o mesmo dos registros), números e
// plurais no jeito do Brasil (utils/plural.js). Linhas com CRLF, para o Bloco de Notas.
const { plural } = require('./plural.js');

const KB = 1024;
const MB = 1024 * 1024;
const pad2 = value => String(value).padStart(2, '0');

// "07/12/2026 10:31" no relógio deste computador (o mesmo dos registros).
function whenText(value) {
    const ms = value instanceof Date ? value.getTime() : (typeof value === 'number' ? value : Date.parse(String(value || '')));
    if (!Number.isFinite(ms) || ms <= 0) return null;
    const date = new Date(ms);
    return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function sizeText(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value >= 1024 * MB) return `${(value / (1024 * MB)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;
    if (value >= MB) return `${(value / MB).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
    return `${Math.ceil(value / KB).toLocaleString('pt-BR')} KB`;
}

function durationText(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days) return `${plural(days, 'dia', 'dias')} e ${hours} h`;
    if (hours) return `${hours} h ${minutes} min`;
    return `${minutes} min`;
}

// De onde veio o backup (utils/backupStore.js BACKUP_ORIGINS), em português.
const BACKUP_ORIGIN_LABELS = Object.freeze({
    automatico: 'automático',
    manual: 'manual',
    'seguranca-restauracao': 'antes de uma restauração',
    'seguranca-completa': 'de segurança',
    'antes-limpeza-prova': 'antes de limpar a prova',
    'antes-resetar-sala': 'antes de resetar a sala',
    'pre-atualizacao': 'antes da atualização',
    'antes-mesclagem': 'antes de juntar cadastros',
});

function backupLine(backup) {
    if (!backup || !backup.local || !backup.local.ultimoSucesso) return 'Último backup: nenhum registrado.';
    const origin = backup.local.origem ? (BACKUP_ORIGIN_LABELS[backup.local.origem] || backup.local.origem) : '';
    const local = `Último backup: ${whenText(backup.local.ultimoSucesso)}${origin ? ` (${origin})` : ''}`;
    if (backup.destinoConfigurado === false) return `${local}; sem cópia externa configurada.`;
    const external = backup.externo && backup.externo.ultimoSucesso ? `cópia externa: ${whenText(backup.externo.ultimoSucesso)}` : 'cópia externa: nenhuma ainda';
    const reach = backup.externo && backup.externo.acessivel === false ? ' (destino fora do alcance agora)' : '';
    return `${local}; ${external}${reach}.`;
}

function serverLine(summary) {
    const server = summary.servidor || {};
    if (!server.ligado) {
        const last = server.ultimoRegistro;
        return `Servidor: desligado${last && last.iniciadoEm ? ` (última vez ligado em ${whenText(last.iniciadoEm)}, porta ${last.porta})` : ''}.`;
    }
    const restarts = server.supervisionado ? `com o supervisor, ${plural(server.reinicios, 'reinício', 'reinícios', { zero: 'nenhum reinício' })}` : 'sem o supervisor';
    return `Servidor: ${server.situacao}, ligado há ${durationText(server.ligadoHaSegundos)}${server.porta ? `, porta ${server.porta}` : ''} (${restarts}).`;
}

function databaseLine(summary) {
    const bank = summary.banco;
    if (!bank) return null;
    const save = bank.gravacao || {};
    const failures = save.falhasSeguidas ? `${plural(save.falhasSeguidas, 'falha seguida', 'falhas seguidas')} na gravação` : 'gravando normalmente';
    const last = save.ultimoCiclo && save.ultimoCiclo.at ? `; última gravação ${whenText(save.ultimoCiclo.at)}` : '';
    const synced = bank.pastaSincronizada ? `; pasta de dados sincronizada (${bank.pastaSincronizada})` : '';
    return `Banco: ${sizeText((bank.arquivoMb + bank.walMb) * MB)}, ${failures}${last}${synced}.`;
}

// O texto do resumo. completo (o resumo.txt do ZIP): também as rotas mais lentas e os arquivos.
function summaryText(summary, { completo = false, rotasMaisLentas = [], arquivos = [] } = {}) {
    const s = summary || {};
    const install = s.instalacao || {};
    const version = s.versao || {};
    const computer = s.computador || {};
    const lines = ['IClass: resumo para o suporte', `Gerado em ${whenText(s.geradoEm) || '-'} (relógio deste computador)`, ''];
    const mode = install.pacote ? 'instalado pelo pacote' : (install.modo === 'pacote' ? 'pacote, fora da pasta de instalação' : 'pasta do código');
    lines.push(`Instalação: ${install.codigo || 'sem código'} (${mode})`);
    lines.push(`Versão: ${version.app || '-'}${version.build && version.build.id ? `, build ${version.build.id}` : ''}, Node ${version.node || '-'}`);
    lines.push(`Computador: ${computer.sistema || '-'} (${computer.arquitetura || '-'}), memória livre ${sizeText((computer.memoriaLivreMb || 0) * MB)} de ${sizeText((computer.memoriaTotalMb || 0) * MB)}`);
    if (s.disco) lines.push(`Disco da pasta de dados: ${sizeText(s.disco.livreMb * MB)} livres de ${sizeText(s.disco.totalMb * MB)}`);
    const firewall = install.pacote && install.pacote.firewall;
    if (firewall && firewall.estado) {
        lines.push(`Firewall do Windows na instalação: ${firewall.estado === 'liberado' ? 'liberado' : 'recusado'}${firewall.porta ? ` na porta ${firewall.porta}` : ''}${firewall.em ? ` (${whenText(firewall.em)})` : ''}`);
    }
    lines.push(serverLine(s));
    const bank = databaseLine(s);
    if (bank) lines.push(bank);
    lines.push(backupLine(s.backup));
    if (s.backup && s.backup.ultimaFalha && s.backup.ultimaFalha.em) {
        lines.push(`Falha do backup: ${whenText(s.backup.ultimaFalha.em)}${s.backup.ultimaFalha.mensagem ? `: ${s.backup.ultimaFalha.mensagem}` : ''}`);
    }
    const crash = s.servidor && s.servidor.ultimaFalha;
    lines.push(crash && crash.at ? `Última falha registrada: ${whenText(crash.at)} (${crash.kind}): ${crash.summary || '-'}` : 'Última falha registrada: nenhuma.');
    if (s.provas) lines.push(`Provas em andamento: ${s.provas.emAndamento}; alunos conectados agora: ${s.alunosConectados}`);
    if (s.registroDePedidos) {
        const log = s.registroDePedidos;
        const today = log.hoje ? sizeText(log.hoje.bytes) : 'nada ainda';
        lines.push(`Registro de pedidos de hoje: ${today}${log.ligado ? '' : ' (desligado por falhas de gravação)'}${log.hoje && log.hoje.noTeto ? ' (passou do teto do dia)' : ''}`);
    }
    if (s.modoDeTeste) lines.push('Modo de teste (demonstração) ligado.');
    if (completo) {
        lines.push('', 'Rotas mais lentas hoje (p95, pelo registro de pedidos):');
        if (!rotasMaisLentas.length) lines.push('- sem pedidos registrados hoje.');
        rotasMaisLentas.forEach(row => {
            lines.push(`- ${row.metodo ? `${row.metodo} ` : ''}${row.rota}: ${plural(row.pedidos, 'pedido', 'pedidos')}, p95 ${row.p95Ms} ms, média ${row.mediaMs} ms, máximo ${row.maxMs} ms`);
        });
        lines.push('', 'Arquivos neste pacote:', '- resumo.json: este resumo, completo, para o suporte ler com um programa.');
        arquivos.forEach(item => {
            const missing = item.erro ? `não pôde ser lido: ${item.erro}` : 'não existe nesta pasta de dados';
            const state = item.existe ? `${sizeText(item.bytesIncluidos)}${item.cortado ? `, o fim de ${sizeText(item.bytes)}` : ''}` : missing;
            lines.push(`- ${item.nome}: ${item.titulo} (${state}).`);
        });
        lines.push('', 'O que não vai neste pacote: senhas, notas, respostas de prova, textos e nomes dos alunos. Os e-mails aparecem como [e-mail], os endereços IP só com o começo (192.168.0.x) e as pastas dos alunos como [pasta do aluno].');
    }
    return lines.join('\r\n') + '\r\n';
}

module.exports = {
    durationText,
    sizeText,
    summaryText,
    whenText,
};
