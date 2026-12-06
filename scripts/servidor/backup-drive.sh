#!/usr/bin/env bash
# Cópia cifrada dos backups do IClass para o Google Drive (fase 4, trilha N, N8a). Quem chama
# é o iclass-backup-drive.timer, duas vezes por dia (como o usuário iclass-backup). Para
# rodar agora: sudo /opt/iclass/scripts/backup-drive.sh
#
# Manda para o remoto cifrado iclass-cripto (configurar-drive.sh), só copiando:
#   backups/            os ZIP de /var/lib/iclass/dados/backups e o .sha256 de cada um (o
#                       backup automático diário do IClass e os de antes de atualizar). Um
#                       ZIP que já está no Drive nunca é trocado (--immutable): se o daqui
#                       mudou, a cópia falha e avisa, em vez de estragar a cópia boa;
#   arquivos/uploads/   os arquivos enviados ao IClass (ficam fora do backup automático);
#   arquivos/entregas/  os trabalhos dos alunos (também fora de todo backup ZIP);
#   substituidos/<data>/ a versão de antes de um arquivo de uploads ou entregas que mudou.
# Nunca apaga nada deste servidor. No Drive, apaga só o que passou de
# ICLASS_DRIVE_GUARDAR_DIAS (iclass.env; padrão 90, 0 = guardar para sempre) em backups/ e
# substituidos/, e só quando o Drive tem pelo menos 3 backups mais novos que isso. arquivos/
# nunca é apagado no Drive.
#
# Situação da última cópia em /var/lib/iclass/backup-drive/estado.json (a tela Sistema do
# IClass lê; formato no LEIAME.md). Códigos de saída: 0 copiou (ou não está configurado,
# ou está pausado até a restauração: o estado diz qual); 1 a cópia falhou.
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

readonly MINIMO_RECENTES=3

ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) printf 'Uso: sudo /opt/iclass/scripts/backup-drive.sh (copia agora os backups para o Google Drive)\n'; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n' "$1" >&2; exit 2 ;;
    esac
done

# Como root, roda de novo como iclass-backup (o dono da configuração do rclone).
if [[ $SIMULAR != 1 && ${ICLASS_SIMULAR:-0} != 1 && $EUID -eq 0 ]]; then
    exec runuser -u "$ICLASS_USUARIO_BACKUP" -- "$0" "${ARGUMENTOS[@]}"
fi

ICLASS_PERMITE_USUARIO_BACKUP=1
iclass_preparar "${ARGUMENTOS[@]}"
iclass_exigir_falsos runuser
iclass_ler_env

INICIO=$SECONDS
TENTATIVA_EM=$(iclass_agora_utc)
ETAPA=configuracao
MENSAGEM_FALHA=''
TERMINOU=0
ULTIMO_LOCAL=''
NO_DRIVE=''
GUARDAR_DIAS=$(iclass_valor ICLASS_DRIVE_GUARDAR_DIAS 90)
if [[ ! $GUARDAR_DIAS =~ ^[0-9]+$ ]]; then
    iclass_aviso "ICLASS_DRIVE_GUARDAR_DIAS inválido (\"$GUARDAR_DIAS\"): vale 90."
    GUARDAR_DIAS=90
fi
LOG=$(mktemp)

gravar_estado() {
    local situacao=$1 mensagem=$2 sucesso_em=null etapa=null ultimo=null quantos=null
    if [[ -f $DRIVE_DIR/ultimo-sucesso.txt ]]; then
        sucesso_em=$(iclass_json_texto "$(tr -d '[:space:]' < "$DRIVE_DIR/ultimo-sucesso.txt")")
    fi
    if [[ $situacao == falhou ]]; then etapa=$(iclass_json_texto "$ETAPA"); fi
    if [[ -n $ULTIMO_LOCAL ]]; then ultimo=$(iclass_json_texto "$ULTIMO_LOCAL"); fi
    if [[ -n $NO_DRIVE ]]; then quantos=$NO_DRIVE; fi
    iclass_gravar_atomico "$ESTADO_DRIVE" 0640 < <(printf '{\n  "formato": 1,\n  "situacao": %s,\n  "mensagem": %s,\n  "ultimaTentativaEm": %s,\n  "ultimoSucessoEm": %s,\n  "etapa": %s,\n  "ultimoBackupLocal": %s,\n  "backupsNoDrive": %s,\n  "guardarDias": %s,\n  "duracaoSegundos": %s\n}\n' \
        "$(iclass_json_texto "$situacao")" "$(iclass_json_texto "$mensagem")" "$(iclass_json_texto "$TENTATIVA_EM")" \
        "$sucesso_em" "$etapa" "$ultimo" "$quantos" "$GUARDAR_DIAS" "$((SECONDS - INICIO))")
}

# A mensagem do rclone que interessa, em português simples quando é um caso conhecido.
explicar_erro() {
    local linha
    linha=$(grep -E 'ERROR|Failed|error' "$LOG" | tail -n 1) || linha=''
    [[ -n $linha ]] || linha=$(tail -n 1 "$LOG" 2> /dev/null) || linha=''
    case $linha in
        *invalid_grant*|*"token expired"*|*"Token has been expired"*|*unauthorized_client*)
            printf '%s' 'O Google recusou o acesso (a autorização venceu ou foi retirada). Refaça a ligação: sudo /opt/iclass/scripts/configurar-drive.sh --religar' ;;
        *storageQuotaExceeded*|*quotaExceeded*|*"storage quota"*)
            printf '%s' 'O Google Drive está sem espaço. Libere espaço na conta (ou diminua ICLASS_DRIVE_GUARDAR_DIAS no /etc/iclass/iclass.env).' ;;
        *"immutable file modified"*)
            printf '%s' 'Um backup deste servidor mudou depois de já estar no Drive (arquivo danificado?). A cópia boa do Drive foi mantida; confira o disco do servidor.' ;;
        *"no such host"*|*"dial tcp"*|*timeout*|*"connection refused"*|*"network is unreachable"*)
            printf '%s' 'Sem conexão com o Google Drive. A cópia tenta de novo no próximo horário.' ;;
        *)
            linha=${linha:0:300}
            if [[ $linha =~ [Tt]oken|[Ss]ecret|[Pp]assword ]]; then linha='(detalhe omitido)'; fi
            printf 'A cópia para o Google Drive falhou: %s' "${linha:-erro sem mensagem}" ;;
    esac
}

ao_sair() {
    local codigo=$?
    if [[ $TERMINOU == 0 ]]; then
        if [[ -z $MENSAGEM_FALHA ]]; then MENSAGEM_FALHA=$(explicar_erro); fi
        gravar_estado falhou "$MENSAGEM_FALHA" || true
        printf 'ERRO: %s\n' "$MENSAGEM_FALHA" >&2
        [[ $codigo -ne 0 ]] || codigo=1
    fi
    rm -f -- "$LOG"
    exit "$codigo"
}
trap ao_sair EXIT

# rclone com a saída de erro guardada para a mensagem do estado (e repetida no journal,
# sem token nem segredo).
rodar_rclone() {
    if ! iclass_rclone "$@" 2>> "$LOG"; then
        iclass_sem_segredos < "$LOG" >&2
        return 1
    fi
}

# --- principal ---------------------------------------------------------------------------

mkdir -p -- "$DRIVE_DIR"
exec 8> "$DRIVE_DIR/.trava"
if ! flock -n 8; then
    iclass_dizer 'Outra cópia para o Drive já está rodando; esta não faz nada.'
    TERMINOU=1
    exit 0
fi

if [[ -f $PAUSA_DRIVE ]]; then
    gravar_estado pausado 'A cópia para o Google Drive está pausada até a restauração terminar (restaurar-do-drive.sh).'
    iclass_dizer 'Cópia pausada até a restauração (restaurar-do-drive.sh tira a pausa).'
    TERMINOU=1
    exit 0
fi
if ! iclass_drive_configurado; then
    gravar_estado nao-configurado 'O backup no Google Drive ainda não foi ligado. Rode: sudo /opt/iclass/scripts/configurar-drive.sh'
    iclass_dizer 'O backup no Google Drive ainda não foi ligado (configurar-drive.sh).'
    TERMINOU=1
    exit 0
fi

# O backup mais novo deste servidor (para o estado e para avisar se o IClass parou de fazer).
for ARQUIVO in "$DADOS"/backups/*.zip; do
    [[ -f $ARQUIVO ]] || continue
    NOME=$(basename -- "$ARQUIVO")
    CARIMBO=$(iclass_carimbo_backup "$NOME")
    [[ -n $CARIMBO ]] || continue
    if [[ -z $ULTIMO_LOCAL || $CARIMBO > $(iclass_carimbo_backup "$ULTIMO_LOCAL") ]]; then ULTIMO_LOCAL=$NOME; fi
done

declare -a FILTRO_IDADE=()
if (( GUARDAR_DIAS > 0 )); then
    # Só o que ainda está dentro do prazo: o que já saiu do Drive pela idade não volta.
    FILTRO_IDADE=(--max-age "${GUARDAR_DIAS}d")
fi
declare -a OPCOES=(--log-level ERROR --retries 3 --low-level-retries 10 --transfers 2 --checkers 4)

ETAPA=backups
if [[ -d $DADOS/backups ]]; then
    rodar_rclone copy "${OPCOES[@]}" --immutable "${FILTRO_IDADE[@]}" \
        --include '*.zip' --include '*.zip.sha256' "$DADOS/backups" "$ICLASS_REMOTO_CRIPTO:backups"
fi

ETAPA=arquivos
SUBSTITUIDOS="$ICLASS_REMOTO_CRIPTO:substituidos/$(date -u +%Y-%m-%dT%H-%M-%SZ)"
for PASTA in uploads entregas; do
    [[ -d $DADOS/$PASTA ]] || continue
    rodar_rclone copy "${OPCOES[@]}" --exclude '.recebendo/**' \
        --backup-dir "$SUBSTITUIDOS/$PASTA" "$DADOS/$PASTA" "$ICLASS_REMOTO_CRIPTO:arquivos/$PASTA"
done

ETAPA=retencao
LISTA=$(iclass_rclone lsf --files-only --include '*.zip' "$ICLASS_REMOTO_CRIPTO:backups" 2>> "$LOG") || LISTA=''
NO_DRIVE=$(grep -c . <<< "$LISTA" || true)
if (( GUARDAR_DIAS > 0 )); then
    RECENTES=$(iclass_rclone lsf --files-only --include '*.zip' --max-age "${GUARDAR_DIAS}d" "$ICLASS_REMOTO_CRIPTO:backups" 2>> "$LOG") || RECENTES=''
    if (( $(grep -c . <<< "$RECENTES" || true) >= MINIMO_RECENTES )); then
        rodar_rclone delete --log-level ERROR --min-age "${GUARDAR_DIAS}d" "$ICLASS_REMOTO_CRIPTO:backups"
        PASTAS=$(iclass_rclone lsf --dirs-only "$ICLASS_REMOTO_CRIPTO:" 2>> "$LOG") || PASTAS=''
        if grep -qx 'substituidos/' <<< "$PASTAS"; then
            rodar_rclone delete --log-level ERROR --min-age "${GUARDAR_DIAS}d" --rmdirs "$ICLASS_REMOTO_CRIPTO:substituidos"
        fi
        LISTA=$(iclass_rclone lsf --files-only --include '*.zip' "$ICLASS_REMOTO_CRIPTO:backups" 2>> "$LOG") || LISTA=''
        NO_DRIVE=$(grep -c . <<< "$LISTA" || true)
    else
        iclass_aviso "o Drive tem menos de $MINIMO_RECENTES backups dos últimos $GUARDAR_DIAS dias: nada antigo foi apagado de lá."
    fi
fi

iclass_agora_utc > "$DRIVE_DIR/ultimo-sucesso.txt.tmp"
mv -f -- "$DRIVE_DIR/ultimo-sucesso.txt.tmp" "$DRIVE_DIR/ultimo-sucesso.txt"
MENSAGEM="Cópia feita: $NO_DRIVE backup(s) no Google Drive."
if [[ -z $ULTIMO_LOCAL ]]; then
    MENSAGEM="$MENSAGEM Atenção: o IClass ainda não fez nenhum backup neste servidor."
else
    # O IClass faz o backup automático todo dia; mais de 2 dias sem um novo é sinal de
    # problema (IClass desligado ou backup falhando).
    CARIMBO=$(iclass_carimbo_backup "$ULTIMO_LOCAL")
    ISO="${CARIMBO:0:10}T${CARIMBO:11:2}:${CARIMBO:14:2}:${CARIMBO:17:2}Z"
    if EPOCA=$(date -u -d "$ISO" +%s 2> /dev/null) && (( $(date -u +%s) - EPOCA > 2 * 24 * 3600 )); then
        MENSAGEM="$MENSAGEM Atenção: o backup mais novo do IClass é de $(iclass_data_do_carimbo "$CARIMBO"); confira se o IClass está ligado e se o backup automático está funcionando (tela Sistema)."
    fi
fi
gravar_estado ok "$MENSAGEM"
TERMINOU=1
iclass_dizer "$MENSAGEM"
