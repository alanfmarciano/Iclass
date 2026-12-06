#!/usr/bin/env bash
# Atualiza o IClass do servidor para uma versão nova (fase 4, trilha N, N8a).
#
#   sudo /opt/iclass/scripts/atualizar.sh --pacote IClass-<versão>-linux-x64.zip [--mesmo-com-prova]
#
# Passos:
#  1. confere o pacote (nome e .sha256) e recusa versão igual ou mais antiga que a atual;
#  2. com prova em andamento, recusa (a atualização desliga o IClass por alguns minutos);
#     --mesmo-com-prova passa por cima;
#  3. instala a versão nova em /opt/iclass/programa/<versão> (a atual continua lá);
#  4. desliga o IClass e faz o backup antes (backup-cli criar --dados da versão atual, em
#     /var/lib/iclass/dados/backups), anotado em /opt/iclass/programa/ultima-atualizacao.txt;
#  5. troca a versão no versao-atual.txt (a de antes vai para o versao-anterior.txt) e,
#     se o pacote trouxer scripts/servidor, atualiza os scripts e as unidades do systemd;
#  6. liga o IClass e espera o /api/health responder "ok" com a versão nova (até 3 min, ou
#     até 15 min enquanto ele atualiza os dados);
#  7. se não responder, VOLTA SOZINHO: desliga, põe a versão de antes no versao-atual.txt,
#     restaura o backup do passo 4 com a backup-cli da versão de antes (o que a versão nova
#     gravou vai para /var/lib/iclass/dados/quarentena, nada é apagado) e liga de novo.
#  Deu certo: guarda só a versão atual e a anterior em /opt/iclass/programa.
# Códigos de saída: 0 atualizado (ou já estava nesta versão); 1 recusado ou falhou antes de
# mudar qualquer coisa; 2 uso errado; 3 a versão nova não respondeu e o IClass voltou para a
# de antes; 4 a volta também falhou (a mensagem diz o que fazer).
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

uso() {
    cat << 'FIM'
Uso: sudo /opt/iclass/scripts/atualizar.sh --pacote IClass-<versão>-linux-x64.zip [--mesmo-com-prova]
  --pacote <arquivo>    o pacote novo do IClass para Linux (o .sha256 precisa estar ao lado)
  --mesmo-com-prova     atualiza mesmo com prova em andamento (os alunos ficam sem o IClass
                        por alguns minutos)
  --ajuda               mostra esta ajuda
FIM
}

PACOTE_ARG=''
MESMO_COM_PROVA=0
ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --pacote) PACOTE_ARG=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --pacote=*) PACOTE_ARG=${1#*=}; shift ;;
        --mesmo-com-prova) MESMO_COM_PROVA=1; shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) uso; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n\n' "$1" >&2; uso >&2; exit 2 ;;
    esac
done

iclass_preparar "${ARGUMENTOS[@]}"
iclass_exigir_falsos systemctl chown runuser curl
iclass_ler_env

# Quantas provas estão em andamento (pela rota de controle do IClass, só no próprio
# servidor, com o token que ele grava ao ligar). Vazio quando não deu para saber.
provas_em_andamento() {
    local token_arquivo=$DADOS/runtime/control.token cabecalho corpo porta
    [[ -r $token_arquivo ]] || return 0
    porta=$(iclass_valor PORT 3000)
    cabecalho=$(mktemp)
    chmod 0600 "$cabecalho"
    printf 'x-iclass-control: %s\n' "$(tr -d '[:space:]' < "$token_arquivo")" > "$cabecalho"
    corpo=$(curl -sS --max-time 5 -H "@$cabecalho" "http://127.0.0.1:${porta}/api/system/control/status" 2> /dev/null) || corpo=''
    rm -f -- "$cabecalho"
    if [[ $corpo =~ \"provasEmAndamento\"[[:space:]]*:[[:space:]]*([0-9]+) ]]; then
        printf '%s' "${BASH_REMATCH[1]}"
    fi
}

# Guarda só a versão atual e a anterior (e apaga sobras de instalação interrompida).
limpar_versoes() {
    local manter_atual=$1 manter_anterior=${2:-} pasta nome
    for pasta in "$PROGRAMA"/*/ "$PROGRAMA"/.instalando-*/; do
        [[ -d $pasta ]] || continue
        nome=$(basename -- "$pasta")
        if [[ $nome == .instalando-* ]]; then
            rm -rf -- "$pasta"
            continue
        fi
        iclass_versao_valida "$nome" || continue
        [[ $nome == "$manter_atual" || $nome == "$manter_anterior" ]] && continue
        rm -rf -- "$pasta"
        iclass_dizer "Versão $nome apagada de $PROGRAMA (só o programa; os dados ficam)."
    done
}

# Volta para a versão <anterior> com os dados do <backup> feito antes da atualização.
voltar_para() {
    local anterior=$1 backup=$2 nova=$3
    iclass_titulo "Voltando para a versão $anterior"
    systemctl stop "$ICLASS_SERVICO" || true
    iclass_gravar_atomico "$PONTEIRO" 0644 < <(printf '%s\n' "$anterior")
    rm -f -- "$PONTEIRO_ANTERIOR"
    local restaurou=1
    if ! iclass_node "$anterior" backend/scripts/backup-cli.js restaurar "$backup" --sim; then
        restaurou=0
        iclass_aviso "não deu para restaurar o backup $backup com a versão $anterior; os dados ficaram como a versão $nova deixou."
    fi
    iclass_ligar start || true
    if iclass_esperar_saude "$anterior"; then
        if [[ $restaurou == 1 ]]; then
            iclass_dizer "O IClass voltou para a versão $anterior, com os dados de antes da atualização."
            iclass_dizer "O que a versão $nova gravou ficou guardado em $DADOS/quarentena (nada foi apagado)."
        else
            iclass_dizer "O IClass voltou para a versão $anterior, mas com os dados como a versão $nova deixou."
        fi
        iclass_dizer "Para saber por que a versão $nova não ligou: sudo journalctl -u iclass -n 100"
        exit 3
    fi
    iclass_falhar 4 "A versão nova ($nova) não respondeu e a de antes ($anterior) também não. O backup de antes da atualização está em $backup. Veja o motivo com: sudo journalctl -u iclass -n 100, e siga o docs/SERVIDOR.md, \"Se o servidor cair\"."
}

# --- principal ---------------------------------------------------------------------------

ATUAL=$(iclass_ler_versao "$PONTEIRO")
[[ -n $ATUAL ]] || iclass_falhar 'Não achei o IClass instalado neste servidor (falta /opt/iclass/programa/versao-atual.txt). Para a primeira instalação, use o instalar.sh.'
iclass_conferir_pacote "$PACOTE_ARG"
NOVA=$PACOTE_VERSAO
case $(iclass_comparar_versoes "$NOVA" "$ATUAL") in
    0) iclass_dizer "O IClass já está na versão $ATUAL. Nada a fazer."; exit 0 ;;
    -1) iclass_falhar "O pacote é da versão $NOVA, mais antiga que a instalada ($ATUAL). O atualizar.sh só passa para versões mais novas." ;;
esac

# Uma atualização por vez.
exec 9> "$PROGRAMA/.atualizando"
flock -n 9 || iclass_falhar 'Já há uma atualização rodando neste servidor. Espere ela terminar.'

iclass_dizer "Atualizando o IClass de $ATUAL para $NOVA."
if [[ $MESMO_COM_PROVA == 0 ]]; then
    PROVAS=$(provas_em_andamento)
    if [[ -n $PROVAS && $PROVAS -gt 0 ]]; then
        iclass_falhar "Há $PROVAS prova(s) em andamento agora. Atualize quando elas terminarem (a atualização desliga o IClass por alguns minutos). Se precisar mesmo agora, rode de novo com --mesmo-com-prova. Nada mudou."
    fi
    if [[ -z $PROVAS ]] && systemctl is-active --quiet "$ICLASS_SERVICO"; then
        iclass_aviso 'não deu para saber se há prova em andamento (a rota de controle do IClass não respondeu). Seguindo.'
    fi
fi

iclass_titulo "Instalando a versão $NOVA"
iclass_extrair_pacote
iclass_dizer "Versão $NOVA em $PROGRAMA/$NOVA."

iclass_titulo 'Backup antes de atualizar'
systemctl stop "$ICLASS_SERVICO"
if [[ ! -d $DADOS/backups ]]; then
    iclass_pasta "$DADOS/backups" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
fi
if ! SAIDA_BACKUP=$(iclass_node "$ATUAL" backend/scripts/backup-cli.js criar --dados --destino "$DADOS/backups" 2>&1); then
    printf '%s\n' "$SAIDA_BACKUP"
    iclass_ligar start || true
    iclass_falhar "O backup antes de atualizar falhou, então nada foi atualizado: o IClass continua na versão $ATUAL (ligado de novo)."
fi
printf '%s\n' "$SAIDA_BACKUP"
BACKUP=''
while IFS= read -r LINHA; do
    if [[ $LINHA =~ ^Backup\ criado:\ (.+)\ \([^\)]*\)\.$ ]]; then
        BACKUP=${BASH_REMATCH[1]}
    fi
done <<< "$SAIDA_BACKUP"
if [[ -z $BACKUP || ! -f $BACKUP ]]; then
    iclass_ligar start || true
    iclass_falhar "Não achei o arquivo do backup antes de atualizar, então nada foi atualizado: o IClass continua na versão $ATUAL (ligado de novo)."
fi
iclass_gravar_atomico "$REGISTRO_ATUALIZACAO" 0644 < <(printf 'de=%s\npara=%s\nbackup=%s\nem=%s\n' "$ATUAL" "$NOVA" "$BACKUP" "$(iclass_agora_utc)")

iclass_titulo "Trocando para a versão $NOVA"
iclass_gravar_atomico "$PONTEIRO_ANTERIOR" 0644 < <(printf '%s\n' "$ATUAL")
iclass_gravar_atomico "$PONTEIRO" 0644 < <(printf '%s\n' "$NOVA")
if [[ -d $PROGRAMA/$NOVA/scripts/servidor ]]; then
    iclass_instalar_scripts "$PROGRAMA/$NOVA/scripts/servidor"
    if [[ $SCRIPTS_MUDARAM == 1 ]]; then iclass_dizer 'Scripts do servidor atualizados.'; fi
    if [[ $UNIDADES_MUDARAM == 1 ]]; then
        iclass_dizer 'Unidades do systemd atualizadas.'
        systemctl daemon-reload
    fi
fi
iclass_ligar start
iclass_dizer "Esperando o IClass $NOVA responder..."
if ! iclass_esperar_saude "$NOVA"; then
    iclass_aviso "a versão $NOVA não respondeu."
    voltar_para "$ATUAL" "$BACKUP" "$NOVA"
fi

limpar_versoes "$NOVA" "$ATUAL"
iclass_titulo 'Pronto'
iclass_dizer "O IClass está na versão $NOVA."
iclass_dizer "O backup de antes da atualização ficou em $BACKUP."
