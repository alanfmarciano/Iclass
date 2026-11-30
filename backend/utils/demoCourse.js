// O curso de demonstração "Curso Técnico em TI (Legado)" (FUTEC, FECOP e IRCOM, 15 unidades
// com as apostilas e as avaliações de content/). O seed do modo demonstração (TEST_MODE,
// database.js populateDefaultsIfEmpty) cria o curso com esta estrutura, e o
// scripts/release/montar-exemplo.js gera dela o pacote do curso de exemplo (fase 3, A21 /
// P6-S7, D18 do P6). Cada chamada devolve uma cópia nova.

const LEGACY_DEMO_COURSE = Object.freeze({
    id: 'curso_legacy_01',
    name: 'Curso Técnico em TI (Legado)',
    description: 'Curso original contendo os módulos FUTEC, FECOP e IRCOM.',
});

function legacyDemoStructure() {
    return [
        {
            id: 'FUTEC',
            name: 'FUTEC — Fund. de TI (80h)',
            units: [
                { id: "1", name: "Sistemas Operacionais + Dispositivos", apostilaKey: "Apostila_FUTEC_1", avaliacaoKey: "Avaliacao_FUTEC_1", files: [] },
                { id: "2", name: "Indústria 4.0 + Internet", apostilaKey: "Apostila_FUTEC_2", avaliacaoKey: "Avaliacao_FUTEC_2", files: [] },
                { id: "3", name: "Hardware + BIOS/UEFI + Periféricos", apostilaKey: "Apostila_FUTEC_3", avaliacaoKey: "Avaliacao_FUTEC_3", files: [] },
                { id: "4", name: "Instalação de Windows Server + KMS", apostilaKey: "Apostila_FUTEC_4", avaliacaoKey: "Avaliacao_FUTEC_4", files: [] },
                { id: "5", name: "CLI de Linux + Permissões + FHS", apostilaKey: "Apostila_FUTEC_5", avaliacaoKey: "Avaliacao_FUTEC_5", files: [] }
            ]
        },
        {
            id: 'FECOP',
            name: 'FECOP — Colab. e Prod. (120h)',
            units: [
                { id: "1", name: "Produtividade + Office 365", apostilaKey: "Apostila_FECOP_1", avaliacaoKey: "Avaliacao_FECOP_1", files: [] },
                { id: "2", name: "Active Directory + LDAP + Grupos/GPO", apostilaKey: "Apostila_FECOP_2", avaliacaoKey: "Avaliacao_FECOP_2", files: [] },
                { id: "3", name: "Serviços em Nuvem + AWS/Azure", apostilaKey: "Apostila_FECOP_3", avaliacaoKey: "Avaliacao_FECOP_3", files: [] },
                { id: "4", name: "Políticas Corporativas + Auditoria/Logs", apostilaKey: "Apostila_FECOP_4", avaliacaoKey: "Avaliacao_FECOP_4", files: [] },
                { id: "5", name: "Trabalho Remoto + VPN + Segurança", apostilaKey: "Apostila_FECOP_5", avaliacaoKey: "Avaliacao_FECOP_5", files: [] }
            ]
        },
        {
            id: 'IRCOM',
            name: 'IRCOM — Inst. Rec. Comp. (120h)',
            units: [
                { id: "1", name: "Planejamento de Instalação + Requisitos", apostilaKey: "Apostila_IRCOM_1", avaliacaoKey: "Avaliacao_IRCOM_1", files: [] },
                { id: "2", name: "CLP (PLC) + Redes Industriais", apostilaKey: "Apostila_IRCOM_2", avaliacaoKey: "Avaliacao_IRCOM_2", files: [] },
                { id: "3", name: "Protocolos Industriais + Modbus/OPC-UA", apostilaKey: "Apostila_IRCOM_3", avaliacaoKey: "Avaliacao_IRCOM_3", files: [] },
                { id: "4", name: "Comissionamento de Sistemas + Testes", apostilaKey: "Apostila_IRCOM_4", avaliacaoKey: "Avaliacao_IRCOM_4", files: [] },
                { id: "5", name: "Manutenção Preventiva e Corretiva", apostilaKey: "Apostila_IRCOM_5", avaliacaoKey: "Avaliacao_IRCOM_5", files: [] }
            ]
        }
    ];
}

// As chaves de content/ que o curso usa (as 15 apostilas e as 15 avaliações), na ordem.
function legacyDemoContentKeys() {
    const keys = [];
    legacyDemoStructure().forEach(module => module.units.forEach(unit => keys.push(unit.apostilaKey, unit.avaliacaoKey)));
    return keys;
}

module.exports = { LEGACY_DEMO_COURSE, legacyDemoStructure, legacyDemoContentKeys };
