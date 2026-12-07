#!/usr/bin/env bash
# Cópia cifrada dos backups do IClass para o Google Drive (fase 4, trilha N, N8a). Quem chama
# é o iclass-backup-drive.timer, duas vezes por dia (como o usuário iclass-backup). Para
# rodar agora: sudo /opt/iclass/scripts/backup-drive.sh
#
# Pausa: num servidor novo, o configurar-drive.sh --senha-anotada pausa a cópia até os dados
# de antes voltarem (senão os backups do IClass vazio iriam para o Drive como "os mais
# recentes"). O restaurar-do-drive.sh tira a pausa sozinho. Quem restaurou de outro jeito
# (tela Sistema, pendrive, backup do Windows) tira com:
#   sudo /opt/iclass/scripts/backup-drive.sh --retomar [--sim]
# que pede RETOMAR digitado (--sim não pergunta) e copia na hora. Enquanto pausada, cada
# cópia sai com o código 3 e diz isso no journal e no estado.json: a pausa nunca fica
# esquecida em silêncio.
#
# Manda para o remoto cifrado iclass-cripto (configurar-drive.sh), só copiando:
#   backups/            os ZIP de /var/lib/iclass/app/dados/backups e o .sha256 de cada um (o
#                       backup automático diário do IClass e os de antes de atualizar). Um
#                       ZIP que já está no Drive nunca é trocado (--immutable): se o daqui
#                       mudou, a cópia falha e avisa, em vez de estragar a cópia boa;
#   arquivos/uploads/   os arquivos enviados ao IClass (ficam fora do backup automático);
#   arquivos/entregas/  os trabalhos dos alunos (também fora de todo backup ZIP);
#   substituidos/<data>/ a versão de antes de um arquivo de uploads ou entregas que mudou
#                       (<data> é a hora da cópia em que ela foi substituída).
# Nunca apaga nada deste servidor. No Drive, apaga só o que passou de
# ICLASS_DRIVE_GUARDAR_DIAS (iclass.env; padrão 90, 0 = guardar para sempre): em backups/,
# pela data do backup; em substituidos/, pela data em que a versão foi substituída (o nome
# da pasta), nunca pela data do arquivo. E só quando o Drive tem pelo menos 3 backups mais
# novos que o prazo. arquivos/ nunca é apagado no Drive.
#
# A pasta de dados é do IClass (que fica na internet). Um IClass invadido poderia trocar
# dados/uploads por um link para outra pasta do servidor (a do rclone.conf, por exemplo) e
# fazer o iclass-backup mandar o que está lá para o Drive. Por isso: uma pasta de origem que
# é um link (ou que passa por um link) não é copiada (a cópia falha e diz qual); o rclone
# nunca segue os links de dentro dela (sem --copy-links), não sai do disco dela
# (--one-file-system) e nunca manda um arquivo chamado rclone.conf*.
#
# Uma cópia por vez: a trava /var/lib/iclass/backup-drive/.trava (0600, só o iclass-backup
# abre; o grupo iclass lê a pasta, e com o arquivo legível o IClass invadido seguraria a
# trava e pararia as cópias). Quem pega a trava anota nela a hora em que começou. Com a trava
# ocupada, a cópia não faz nada; se a outra já passou de TRAVA_LIMITE_HORAS (ela ficou presa:
# sem conexão, parada no meio), isso vira falha no estado.json, com o jeito de destravar, e
# nunca fica em silêncio.
#
# Situação da última cópia em /var/lib/iclass/backup-drive/estado.json (a tela Sistema do
# IClass lê; formato no LEIAME.md). Códigos de saída: 0 copiou (ou não está configurado: o
# estado diz; ou outra cópia começou há pouco e ainda está rodando); 1 a cópia falhou (ou o
# --retomar foi cancelado, ou a outra cópia está presa); 2 uso errado; 3 pausada (nada foi
# copiado; a mensagem diz como tirar a pausa).
set -euo pipefail
# Sem a trava do instalar/atualizar/restaurar (descritor 9) de quem chamou (o
# configurar-drive.sh roda com ela): comum.sh, iclass_travar.
exec 9>&-

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

readonly MINIMO_RECENTES=3
# Mais que isto com a trava ocupada é cópia presa (o iclass-backup-drive.service já para a
# dele em 6 h; uma rodada à mão não tem limite).
readonly TRAVA_LIMITE_HORAS=8

RETOMAR=0
SEM_PERGUNTA=0
ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --retomar) RETOMAR=1; shift ;;
        --sim) SEM_PERGUNTA=1; shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help)
            printf '%s\n' 'Uso: sudo /opt/iclass/scripts/backup-drive.sh [--retomar [--sim]]' \
                '  (sem opção)  copia agora os backups para o Google Drive' \
                '  --retomar    tira a pausa do servidor novo (depois de restaurar os dados pela tela' \
                '               Sistema, pelo pendrive ou pelo backup do Windows) e copia agora' \
                '  --sim        com --retomar, não pergunta'
            exit 0 ;;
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
        *invalid_client*)
            printf '%s' 'O Google recusou o cliente OAuth do backup (o ID ou a chave secreta do cliente não valem mais: a chave foi trocada ou o cliente foi apagado no Google Cloud). Confira o cliente (docs/SERVIDOR.md, passo 7) e refaça a ligação com ele: sudo /opt/iclass/scripts/configurar-drive.sh --religar --novo-cliente' ;;
        *invalid_grant*|*"token expired"*|*"Token has been expired"*|*unauthorized_client*)
            printf '%s' 'O Google recusou o acesso (a autorização venceu ou foi retirada). Refaça a ligação: sudo /opt/iclass/scripts/configurar-drive.sh --religar' ;;
        *storageQuotaExceeded*|*quotaExceeded*|*"storage quota"*)
            printf '%s' 'O Google Drive está sem espaço. Libere espaço na conta (ou diminua ICLASS_DRIVE_GUARDAR_DIAS no /etc/iclass/iclass.env).' ;;
        *"immutable file modified"*)
            printf '%s' 'Um backup deste servidor mudou depois de já estar no Drive (arquivo danificado?). A cópia boa do Drive foi mantida; confira o disco do servidor.' ;;
        *"no such host"*|*"dial tcp"*|*timeout*|*"connection refused"*|*"network is unreachable"*)
            printf '%s' 'Sem conexão com o Google Drive. A cópia tenta de novo no próximo horário.' ;;
        *)
            # A linha passa pelo filtro de segredos (o token e a chave saem, o resto fica).
            linha=$(iclass_sem_segredos <<< "$linha")
            linha=${linha:0:300}
            printf 'A cópia para o Google Drive falhou: %s. Veja o resto com: sudo journalctl -u iclass-backup-drive -n 50' "${linha:-erro sem mensagem}" ;;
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
TRAVA=$DRIVE_DIR/.trava
[[ ! -L $TRAVA ]] || { MENSAGEM_FALHA="A trava da cópia ($TRAVA) é um link (atalho), o que o IClass nunca cria. Veja docs/SERVIDOR.md, \"Se o servidor foi invadido\"."; ETAPA=trava; exit 1; }
# Aberta sem apagar o que tem (a hora de quem está com ela) e 0600 também quando veio de uma
# versão antiga.
MASCARA=$(umask)
umask 0077
exec 8<> "$TRAVA"
umask "$MASCARA"
chmod 0600 -- "$TRAVA" 2> /dev/null || iclass_aviso "não deu para deixar a trava $TRAVA só para o iclass-backup (0600)."
if ! flock -n 8; then
    DESDE=''
    read -r DESDE < "$TRAVA" || true
    if [[ $DESDE =~ ^[0-9]{9,11}$ ]] && (( $(date -u +%s) - DESDE > TRAVA_LIMITE_HORAS * 3600 )); then
        ETAPA=trava
        MENSAGEM_FALHA="A cópia para o Google Drive não rodou: outra cópia começou em $(date -u -d "@$DESDE" '+%d/%m/%Y %H:%M UTC') e não terminou (mais de $TRAVA_LIMITE_HORAS horas). Ela está presa (sem conexão com o Google, ou parada no meio) e segura a vez das outras. Fora do horário de aula, pare a cópia presa com: sudo systemctl stop iclass-backup-drive.service e sudo pkill -u iclass-backup (ou reinicie o servidor: sudo reboot). Depois copie de novo: sudo /opt/iclass/scripts/backup-drive.sh"
        exit 1
    fi
    if [[ $DESDE =~ ^[0-9]{9,11}$ ]]; then
        iclass_dizer "Outra cópia para o Drive já está rodando (começou em $(date -u -d "@$DESDE" '+%d/%m/%Y %H:%M UTC')); esta não faz nada."
    else
        iclass_dizer 'Outra cópia para o Drive já está rodando; esta não faz nada.'
    fi
    TERMINOU=1
    exit 0
fi
# A hora em que esta cópia começou, para quem achar a trava ocupada.
date -u +%s > "$TRAVA" || { MENSAGEM_FALHA="Não deu para gravar em $TRAVA (disco cheio?)."; ETAPA=trava; exit 1; }

if ! iclass_drive_configurado; then
    gravar_estado nao-configurado 'O backup no Google Drive ainda não foi ligado. Rode: sudo /opt/iclass/scripts/configurar-drive.sh'
    iclass_dizer 'O backup no Google Drive ainda não foi ligado (configurar-drive.sh).'
    TERMINOU=1
    exit 0
fi

# O backup mais novo deste servidor (para o estado e para avisar se o IClass parou de fazer):
# só nome de backup do IClass, arquivo de verdade e sem data no futuro (comum.sh). O nome vai
# para a tela e para o estado.json.
iclass_backup_mais_novo "$DADOS/backups"
ULTIMO_LOCAL=$BACKUP_MAIS_NOVO

if [[ -f $PAUSA_DRIVE || -L $PAUSA_DRIVE ]]; then
    DESDE=$(iclass_pausa_desde)
    if [[ $RETOMAR != 1 ]]; then
        MENSAGEM_FALHA="A cópia para o Google Drive está pausada desde $DESDE (servidor novo, configurar-drive.sh --senha-anotada): nada deste servidor vai para o Drive. O restaurar-do-drive.sh tira a pausa sozinho. Se você já pôs os dados de antes neste servidor de outro jeito (tela Sistema, pendrive ou backup do Windows), tire a pausa com: sudo /opt/iclass/scripts/backup-drive.sh --retomar"
        gravar_estado pausado "$MENSAGEM_FALHA"
        printf 'ATENÇÃO: %s\n' "$MENSAGEM_FALHA" >&2
        TERMINOU=1
        exit 3
    fi
    iclass_dizer "A cópia para o Google Drive está pausada desde $DESDE."
    iclass_dizer 'Tire a pausa só depois de pôr neste servidor os dados de antes (pela tela Sistema, pelo pendrive ou pelo backup do Windows). Sem eles, os backups do IClass vazio deste servidor iriam para o Drive como "os mais recentes".'
    if [[ -n $ULTIMO_LOCAL ]]; then
        iclass_dizer "O backup mais novo deste servidor é de $(iclass_data_do_carimbo "$(iclass_carimbo_backup "$ULTIMO_LOCAL")") ($ULTIMO_LOCAL)."
    else
        iclass_dizer 'Este servidor ainda não tem nenhum backup do IClass.'
    fi
    if [[ $SEM_PERGUNTA != 1 ]]; then
        RESPOSTA=''
        read -r -p 'Para tirar a pausa e copiar agora, digite RETOMAR e Enter (qualquer outra coisa cancela): ' RESPOSTA || RESPOSTA=''
        if [[ ${RESPOSTA^^} != RETOMAR ]]; then
            iclass_dizer 'Cancelado. A cópia continua pausada.'
            TERMINOU=1
            exit 1
        fi
    fi
    # A pasta é do iclass-backup, que é quem roda isto (o root roda de novo como ele).
    rm -f -- "$PAUSA_DRIVE"
    iclass_dizer 'Pausa tirada. Copiando agora...'
elif [[ $RETOMAR == 1 ]]; then
    iclass_dizer 'A cópia para o Google Drive não estava pausada. Copiando agora...'
fi

declare -a FILTRO_IDADE=()
if (( GUARDAR_DIAS > 0 )); then
    # Só o que ainda está dentro do prazo: o que já saiu do Drive pela idade não volta.
    FILTRO_IDADE=(--max-age "${GUARDAR_DIAS}d")
fi
# Sem --copy-links/--links: um link de dentro da pasta é pulado, nunca seguido. Nada sai do
# disco da pasta de dados, e nada chamado rclone.conf* vai para o Drive (a configuração do
# rclone, com o acesso ao Drive e a senha da cifra, nunca vai junto com os backups).
declare -a OPCOES=(--log-level ERROR --retries 3 --low-level-retries 10 --transfers 2 --checkers 4 --one-file-system)
declare -a RECUSADAS=()

# A pasta de origem existe e é ela mesma (nenhum link no caminho)? Devolve 1 quando ela não
# existe (nada a copiar); 2 quando é (ou passa por) um link: anotada em RECUSADAS. Com a
# própria pasta de dados trocada por um link, nada dela é copiado.
origem_segura() {
    local pasta=$1
    if [[ ${#RECUSADAS[@]} -gt 0 && ${RECUSADAS[0]} == "$DADOS" ]]; then return 1; fi
    if [[ -L $DADOS ]] || { [[ -e $DADOS ]] && ! iclass_caminho_sem_link "$DADOS"; }; then
        RECUSADAS=("$DADOS")
        return 2
    fi
    if [[ ! -e $pasta && ! -L $pasta ]]; then return 1; fi
    if [[ ! -d $pasta ]] || ! iclass_caminho_sem_link "$pasta"; then
        RECUSADAS+=("$pasta")
        return 2
    fi
    return 0
}

ETAPA=backups
if origem_segura "$DADOS/backups"; then
    rodar_rclone copy "${OPCOES[@]}" --immutable "${FILTRO_IDADE[@]}" \
        --filter '- rclone.conf*' --filter '+ *.zip' --filter '+ *.zip.sha256' --filter '- **' \
        "$DADOS/backups" "$ICLASS_REMOTO_CRIPTO:backups"
fi

ETAPA=arquivos
SUBSTITUIDOS="$ICLASS_REMOTO_CRIPTO:substituidos/$(date -u +%Y-%m-%dT%H-%M-%SZ)"
for PASTA in uploads entregas; do
    origem_segura "$DADOS/$PASTA" || continue
    rodar_rclone copy "${OPCOES[@]}" --filter '- .recebendo/**' --filter '- rclone.conf*' \
        --backup-dir "$SUBSTITUIDOS/$PASTA" "$DADOS/$PASTA" "$ICLASS_REMOTO_CRIPTO:arquivos/$PASTA"
done

ETAPA=retencao
LISTA=$(iclass_rclone lsf --files-only --include '*.zip' "$ICLASS_REMOTO_CRIPTO:backups" 2>> "$LOG") || LISTA=''
NO_DRIVE=$(grep -c . <<< "$LISTA" || true)
if (( GUARDAR_DIAS > 0 )); then
    RECENTES=$(iclass_rclone lsf --files-only --include '*.zip' --max-age "${GUARDAR_DIAS}d" "$ICLASS_REMOTO_CRIPTO:backups" 2>> "$LOG") || RECENTES=''
    if (( $(grep -c . <<< "$RECENTES" || true) >= MINIMO_RECENTES )); then
        # backups/: pela data do arquivo (a hora em que o IClass fez o backup).
        rodar_rclone delete --log-level ERROR --min-age "${GUARDAR_DIAS}d" "$ICLASS_REMOTO_CRIPTO:backups"
        # substituidos/<data>/: pela <data> do nome, a hora da cópia em que a versão foi
        # substituída. A data do arquivo não serve: o --backup-dir guarda a data original, e
        # a versão de antes de um arquivo antigo sairia do Drive na mesma hora em que entrou.
        PASTAS=$(iclass_rclone lsf --dirs-only "$ICLASS_REMOTO_CRIPTO:" 2>> "$LOG") || PASTAS=''
        if grep -qx 'substituidos/' <<< "$PASTAS"; then
            LIMITE=$(date -u -d "-${GUARDAR_DIAS} days" +%Y-%m-%dT%H-%M-%SZ)
            DATAS=$(iclass_rclone lsf --dirs-only "$ICLASS_REMOTO_CRIPTO:substituidos" 2>> "$LOG") || DATAS=''
            while IFS= read -r DATA; do
                DATA=${DATA%/}
                [[ $DATA =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}Z$ ]] || continue
                if [[ $DATA < "$LIMITE" ]]; then
                    rodar_rclone purge --log-level ERROR "$ICLASS_REMOTO_CRIPTO:substituidos/$DATA"
                fi
            done <<< "$DATAS"
        fi
        LISTA=$(iclass_rclone lsf --files-only --include '*.zip' "$ICLASS_REMOTO_CRIPTO:backups" 2>> "$LOG") || LISTA=''
        NO_DRIVE=$(grep -c . <<< "$LISTA" || true)
    else
        iclass_aviso "o Drive tem menos de $MINIMO_RECENTES backups dos últimos $GUARDAR_DIAS dias: nada antigo foi apagado de lá."
    fi
fi

if [[ ${#RECUSADAS[@]} -gt 0 ]]; then
    ETAPA=arquivos
    MENSAGEM_FALHA="Por segurança, não foi para o Google Drive: ${RECUSADAS[*]}. Devia ser uma pasta do IClass, mas é (ou passa por) um link para outro lugar do servidor, o que o IClass nunca faz sozinho. O que não passa por link foi copiado. Veja docs/SERVIDOR.md, \"Se o servidor foi invadido\"."
    exit 1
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
