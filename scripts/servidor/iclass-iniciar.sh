#!/usr/bin/env bash
# Liga o IClass da versão atual no servidor (fase 4, trilha N, N8a). Quem chama é o systemd
# (iclass.service, como o usuário iclass); ninguém precisa rodar isto à mão.
#
# A versão que vale está em /opt/iclass/programa/versao-atual.txt (o mesmo esquema da
# instalação no Windows); o programa de cada versão fica em /opt/iclass/programa/<versão>,
# com o Node dentro. O supervisor do IClass religa o servidor depois de uma queda e atende
# o "Reiniciar" da tela Sistema; o systemd religa o supervisor se ele sair com erro.
# Saída 2 (configuração): versão ausente ou pasta incompleta. O systemd não insiste
# (RestartPreventExitStatus=2 3 na unidade), porque repetir não resolve.
set -euo pipefail

PROGRAMA=${ICLASS_PROGRAMA_DIR:-/opt/iclass/programa}
PONTEIRO=$PROGRAMA/versao-atual.txt

if [[ ! -f $PONTEIRO ]]; then
    echo "ERRO: falta $PONTEIRO. Rode a instalação de novo: sudo /opt/iclass/scripts/instalar.sh --pacote <pacote>" >&2
    exit 2
fi
if [[ ! -r $PONTEIRO ]]; then
    echo "ERRO: o IClass (usuário $(id -un)) não consegue ler $PONTEIRO. Acerte com: sudo chmod 0644 $PONTEIRO e ligue de novo com: sudo systemctl restart iclass" >&2
    exit 2
fi
versao=$(tr -d '[:space:]' < "$PONTEIRO")
if [[ ! $versao =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    echo "ERRO: $PONTEIRO não tem uma versão válida (\"$versao\")." >&2
    exit 2
fi
pasta=$PROGRAMA/$versao
if [[ ! -x $pasta/node/node || ! -f $pasta/backend/supervisor.js ]]; then
    echo "ERRO: a versão $versao não está completa em $pasta. Instale o pacote de novo com atualizar.sh." >&2
    exit 2
fi
cd -- "$pasta"
exec "$pasta/node/node" "$pasta/backend/supervisor.js"
