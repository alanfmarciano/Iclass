#!/usr/bin/env bash
# Liga o backup do IClass no Google Drive, com a cifra do rclone (fase 4, trilha N, N8a).
#
#   sudo /opt/iclass/scripts/configurar-drive.sh                  primeira vez neste servidor
#   sudo /opt/iclass/scripts/configurar-drive.sh --senha-anotada  servidor novo, para restaurar
#                                                                  os backups que já estão no Drive
#   sudo /opt/iclass/scripts/configurar-drive.sh --religar        refaz só a autorização do Google
#                                                                  (a senha da cifra não muda)
#
# Antes, crie o cliente OAuth do Google (tipo "App para computador", escopo drive.file) e
# entre no servidor com o túnel do SSH (passo a passo no docs/SERVIDOR.md):
#   ssh -L 53682:127.0.0.1:53682 usuario@servidor
# O rclone mostra um link http://127.0.0.1:53682/auth?...: você abre no navegador do seu
# computador, entra na conta Google e autoriza; o túnel leva a resposta até o servidor.
#
# Duas ligações no rclone (configuração em /etc/iclass/rclone/rclone.conf, só do usuário
# iclass-backup):
#   iclass-drive   o Google Drive, com o cliente OAuth próprio e o escopo drive.file (o
#                  rclone só enxerga o que ele mesmo criou no Drive: a pasta IClass-backup);
#   iclass-cripto  a cifra (crypt) sobre iclass-drive:IClass-backup. Todo arquivo sai do
#                  servidor já cifrado, com o nome cifrado também.
# A senha da cifra é sorteada aqui e aparece UMA vez, para você anotar fora do Drive (papel
# e gerenciador de senhas). Sem ela ninguém abre os backups, nem você. Ela nunca é trocada
# por este script: refazer a configuração do zero é apagar o rclone.conf à mão.
# Códigos de saída: 0 deu certo; 1 falhou (nada ficou pela metade); 2 uso errado.
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

readonly ALFABETO_SENHA=ABCDEFGHJKLMNPQRSTUVWXYZ23456789
readonly TAMANHO_SENHA=30
readonly RCLONE_MINIMO=1.56

uso() {
    cat << 'FIM'
Uso: sudo /opt/iclass/scripts/configurar-drive.sh [--senha-anotada | --religar]
  (sem opção)       primeira vez: liga com o Google e cria a senha da cifra
  --senha-anotada   servidor novo: liga com o Google e usa a senha que você anotou
  --religar         refaz só a autorização do Google (por exemplo, depois de "invalid_grant")
  --ajuda           mostra esta ajuda
FIM
}

MODO=novo
ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --senha-anotada) MODO=anotada; shift ;;
        --religar) MODO=religar; shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) uso; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n\n' "$1" >&2; uso >&2; exit 2 ;;
    esac
done

iclass_preparar "${ARGUMENTOS[@]}"
iclass_exigir_falsos chown runuser

# Na simulação, ICLASS_DRIVE_TESTE_PASTA troca o Google Drive por uma pasta (remoto alias
# do rclone, sem OAuth), para testar a cifra com o rclone de verdade.
DRIVE_TESTE=''
if [[ $SIMULAR == 1 ]]; then
    DRIVE_TESTE=${ICLASS_DRIVE_TESTE_PASTA:-}
fi

# --- conferências ------------------------------------------------------------------------

conferir_rclone() {
    command -v rclone > /dev/null || iclass_falhar 'O rclone não está instalado. Rode o instalador de novo: sudo /opt/iclass/scripts/instalar.sh --pacote <pacote>'
    local linha versao
    # Saída inteira numa variável (um "| head" no meio cortaria o rclone com SIGPIPE).
    linha=$(rclone version 2> /dev/null) || linha=''
    linha=${linha%%$'\n'*}
    versao=''
    if [[ $linha =~ v([0-9]+\.[0-9]+(\.[0-9]+)?) ]]; then versao=${BASH_REMATCH[1]}; fi
    if [[ -z $versao || $(iclass_comparar_versoes "$(normalizar_versao "$versao")" "$(normalizar_versao "$RCLONE_MINIMO")") == -1 ]]; then
        iclass_falhar "O rclone deste servidor (${versao:-desconhecido}) é antigo demais para o Google Drive (precisa do $RCLONE_MINIMO ou mais novo). Use o Ubuntu 24.04, que já traz um rclone novo (docs/SERVIDOR.md)."
    fi
}

normalizar_versao() {
    local v=$1
    [[ $v =~ ^[0-9]+\.[0-9]+$ ]] && v=$v.0
    printf '%s' "$v"
}

tem_secao() {
    [[ -f $RCLONE_CONF ]] && grep -q "^\[$1\]" "$RCLONE_CONF"
}

# Valor de uma chave dentro de uma seção do rclone.conf (sem mostrar nada).
valor_da_secao() {
    local secao=$1 chave=$2 linha dentro=0
    [[ -f $RCLONE_CONF ]] || return 0
    while IFS= read -r linha || [[ -n $linha ]]; do
        if [[ $linha =~ ^\[(.*)\]$ ]]; then
            if [[ ${BASH_REMATCH[1]} == "$secao" ]]; then dentro=1; else dentro=0; fi
            continue
        fi
        if [[ $dentro == 1 && $linha =~ ^${chave}[[:space:]]*=[[:space:]]*(.*)$ ]]; then
            printf '%s' "${BASH_REMATCH[1]}"
            return 0
        fi
    done < "$RCLONE_CONF"
}

# --- senha da cifra ----------------------------------------------------------------------

gerar_senha() {
    local bruto
    bruto=$(head -c 4096 /dev/urandom | LC_ALL=C tr -dc "$ALFABETO_SENHA")
    (( ${#bruto} >= TAMANHO_SENHA )) || iclass_falhar 'Não deu para sortear a senha (falta aleatoriedade no sistema).'
    printf '%s' "${bruto:0:TAMANHO_SENHA}"
}

# XXXXX-XXXXX-... (grupos de 5, para anotar sem errar).
senha_em_grupos() {
    local senha=$1 i grupos=''
    for (( i = 0; i < ${#senha}; i += 5 )); do
        grupos+=${grupos:+-}${senha:i:5}
    done
    printf '%s' "$grupos"
}

# Do jeito que a pessoa digitou (minúsculas, espaços, hífens) para a forma da senha.
normalizar_senha() {
    local senha=${1^^}
    senha=${senha//[^A-Z0-9]/}
    printf '%s' "$senha"
}

senha_valida() {
    [[ $1 =~ ^[${ALFABETO_SENHA}]{${TAMANHO_SENHA}}$ ]]
}

# --- ligações do rclone -----------------------------------------------------------------

acertar_dono() {
    if [[ -f $RCLONE_CONF ]]; then
        chown "$ICLASS_USUARIO_BACKUP:$ICLASS_USUARIO_BACKUP" "$RCLONE_CONF"
        chmod 0600 "$RCLONE_CONF"
    fi
}

apagar_secao() {
    if tem_secao "$1"; then
        iclass_rclone config delete "$1" > /dev/null
    fi
}

ligar_google() {
    local id=$1 segredo=$2
    apagar_secao "$ICLASS_REMOTO_DRIVE"
    if [[ -n $DRIVE_TESTE ]]; then
        mkdir -p -- "$DRIVE_TESTE"
        iclass_rclone config create "$ICLASS_REMOTO_DRIVE" alias "remote=$DRIVE_TESTE" > /dev/null
        acertar_dono
        return 0
    fi
    iclass_dizer ''
    iclass_dizer 'Agora o rclone mostra um link que começa com http://127.0.0.1:53682/auth.'
    iclass_dizer 'Copie o link, abra no navegador do SEU computador (o túnel do SSH precisa estar aberto),'
    iclass_dizer 'entre na conta Google onde quer guardar os backups e clique em Permitir.'
    iclass_dizer 'Se o Google avisar que o app não foi verificado, clique em Avançado e continue (o app é o seu).'
    iclass_dizer ''
    # O ID e a chave secreta vão direto para o arquivo (comando interno do bash), e não pela
    # linha de comando do rclone, que aparece na lista de processos do servidor. O rclone
    # então só pede a autorização (config_refresh_token) e grava o token na mesma ligação.
    printf '\n[%s]\ntype = drive\nclient_id = %s\nclient_secret = %s\nscope = drive.file\n' \
        "$ICLASS_REMOTO_DRIVE" "$id" "$segredo" >> "$RCLONE_CONF"
    acertar_dono
    # A saída do rclone passa por um filtro: o segredo do cliente e o token não aparecem.
    if ! iclass_rclone config update "$ICLASS_REMOTO_DRIVE" config_refresh_token=true 2>&1 | iclass_sem_segredos; then
        apagar_secao "$ICLASS_REMOTO_DRIVE" || true
        acertar_dono
        iclass_falhar 'A autorização do Google não terminou. Confira o túnel do SSH (ssh -L 53682:127.0.0.1:53682 ...), o ID e a chave do cliente, e rode de novo.'
    fi
    acertar_dono
}

criar_cifra() {
    local senha=$1 obscurecida
    obscurecida=$(printf '%s\n' "$senha" | iclass_rclone obscure -)
    [[ -n $obscurecida ]] || iclass_falhar 'Não deu para preparar a senha da cifra no rclone.'
    apagar_secao "$ICLASS_REMOTO_CRIPTO"
    # Gravado direto no arquivo (comando interno do bash): a senha não aparece na lista de
    # processos do servidor.
    printf '\n[%s]\ntype = crypt\nremote = %s:%s\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = %s\n' \
        "$ICLASS_REMOTO_CRIPTO" "$ICLASS_REMOTO_DRIVE" "$ICLASS_PASTA_NO_DRIVE" "$obscurecida" >> "$RCLONE_CONF"
    acertar_dono
}

# O Drive já tem arquivos do IClass, mas a cifra com esta senha não lê nenhum: senha errada.
conferir_senha_com_o_drive() {
    local cru cifrado
    cru=$(iclass_rclone lsf -R --files-only --max-depth 2 "$ICLASS_REMOTO_DRIVE:$ICLASS_PASTA_NO_DRIVE" 2> /dev/null) || cru=''
    if [[ -z $cru ]]; then
        iclass_aviso 'o Google Drive ainda não tem backups do IClass nesta conta. Confira se entrou na mesma conta Google de antes.'
        return 0
    fi
    cifrado=$(iclass_rclone lsf --dirs-only "$ICLASS_REMOTO_CRIPTO:" 2> /dev/null) || cifrado=''
    # Com a senha errada, os nomes não decifram e a lista vem vazia (ou, por acaso, com um
    # nome embaralhado): o que vale é achar a pasta backups do IClass.
    if ! grep -qx 'backups/' <<< "$cifrado"; then
        apagar_secao "$ICLASS_REMOTO_CRIPTO"
        iclass_falhar 'A senha não abre os backups que estão no Google Drive. Confira o que você anotou (cada grupo tem 5 letras ou números) e rode de novo.'
    fi
    iclass_dizer 'A senha confere: os backups do Google Drive abrem com ela.'
}

perguntar_cliente() {
    iclass_dizer 'Cole os dados do cliente OAuth que você criou no Google Cloud (docs/SERVIDOR.md, passo 7).'
    CLIENTE_ID=''
    CLIENTE_SEGREDO=''
    read -r -p 'ID do cliente (termina em .apps.googleusercontent.com): ' CLIENTE_ID || iclass_falhar 'Sem resposta. Nada mudou.'
    CLIENTE_ID=${CLIENTE_ID//[[:space:]]/}
    [[ $CLIENTE_ID =~ ^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$ ]] \
        || iclass_falhar 'Esse não é um ID de cliente do Google (ele termina em .apps.googleusercontent.com). Nada mudou.'
    read -r -s -p 'Chave secreta do cliente (não aparece enquanto você cola): ' CLIENTE_SEGREDO || iclass_falhar 'Sem resposta. Nada mudou.'
    printf '\n'
    CLIENTE_SEGREDO=${CLIENTE_SEGREDO//[[:space:]]/}
    [[ $CLIENTE_SEGREDO =~ ^[A-Za-z0-9_-]{10,}$ ]] || iclass_falhar 'A chave secreta parece incompleta. Copie de novo do Google Cloud. Nada mudou.'
}

mostrar_senha_uma_vez() {
    local senha=$1 grupos ultimo resposta tentativa
    grupos=$(senha_em_grupos "$senha")
    ultimo=${grupos##*-}
    iclass_dizer ''
    iclass_dizer '=================== SENHA DA CIFRA DOS BACKUPS ==================='
    iclass_dizer ''
    iclass_dizer "        $grupos"
    iclass_dizer ''
    iclass_dizer 'Anote AGORA esta senha em papel e no seu gerenciador de senhas.'
    iclass_dizer 'NÃO guarde no Google Drive nem no e-mail da mesma conta.'
    iclass_dizer 'Ela não aparece de novo, e sem ela ninguém abre os backups (nem você).'
    iclass_dizer '================================================================='
    for tentativa in 1 2 3; do
        resposta=''
        read -r -p 'Para conferir que anotou, digite o ÚLTIMO grupo (5 letras/números): ' resposta || break
        if [[ $(normalizar_senha "$resposta") == "$ultimo" ]]; then
            return 0
        fi
        iclass_dizer "Não confere (tentativa $tentativa de 3). Olhe o que você anotou."
    done
    apagar_secao "$ICLASS_REMOTO_CRIPTO"
    iclass_falhar 'A senha não foi confirmada, então o backup no Drive NÃO foi ligado (uma senha que ninguém anotou não serve). Rode de novo: sai uma senha nova.'
}

# --- principal ---------------------------------------------------------------------------

conferir_rclone
mkdir -p -- "$RCLONE_DIR"
chown "$ICLASS_USUARIO_BACKUP:$ICLASS_USUARIO_BACKUP" "$RCLONE_DIR"
chmod 0700 "$RCLONE_DIR"
# O arquivo nasce vazio e fechado (0600) antes de receber qualquer segredo.
if [[ ! -f $RCLONE_CONF ]]; then
    (umask 0077 && : > "$RCLONE_CONF")
fi
acertar_dono

case $MODO in
    novo|anotada)
        if tem_secao "$ICLASS_REMOTO_CRIPTO"; then
            iclass_falhar 'O backup no Google Drive já está configurado neste servidor, com uma senha da cifra. Para refazer só a autorização do Google, use --religar. (Trocar a senha deixaria os backups antigos ilegíveis; por isso este script nunca troca.)'
        fi
        perguntar_cliente
        ;;
    religar)
        tem_secao "$ICLASS_REMOTO_CRIPTO" || iclass_falhar 'O backup no Google Drive ainda não foi configurado aqui: rode sem opção (primeira vez) ou com --senha-anotada (servidor novo).'
        CLIENTE_ID=$(valor_da_secao "$ICLASS_REMOTO_DRIVE" client_id)
        CLIENTE_SEGREDO=$(valor_da_secao "$ICLASS_REMOTO_DRIVE" client_secret)
        if [[ -z $DRIVE_TESTE && ( -z $CLIENTE_ID || -z $CLIENTE_SEGREDO ) ]]; then
            perguntar_cliente
        fi
        ;;
esac

iclass_titulo 'Ligando com o Google Drive'
ligar_google "$CLIENTE_ID" "$CLIENTE_SEGREDO"
unset CLIENTE_SEGREDO
iclass_rclone mkdir "$ICLASS_REMOTO_DRIVE:$ICLASS_PASTA_NO_DRIVE" \
    || iclass_falhar 'Não deu para criar a pasta IClass-backup no Google Drive. Confira a conexão do servidor e rode de novo.'
iclass_dizer 'Ligado. No seu Google Drive aparece a pasta IClass-backup (com nomes embaralhados dentro: é a cifra).'

case $MODO in
    novo)
        # Uma senha nova na mesma pasta de backups cifrados com outra senha misturaria duas
        # cifras: os antigos ficariam ilegíveis para este servidor e a limpeza não os veria.
        JA_TEM=$(iclass_rclone lsf -R --files-only --max-depth 3 "$ICLASS_REMOTO_DRIVE:$ICLASS_PASTA_NO_DRIVE" 2> /dev/null) || JA_TEM=''
        if [[ -n $JA_TEM ]]; then
            iclass_falhar 'A pasta IClass-backup deste Google Drive já tem backups cifrados (de outro servidor ou de uma configuração anterior). Se você tem a senha anotada, rode: sudo /opt/iclass/scripts/configurar-drive.sh --senha-anotada. Para começar do zero, renomeie antes a pasta IClass-backup no Google Drive (por exemplo, IClass-backup-antigo: ela continua guardada) e rode de novo.'
        fi
        iclass_titulo 'Senha da cifra'
        SENHA=$(gerar_senha)
        criar_cifra "$SENHA"
        mostrar_senha_uma_vez "$SENHA"
        unset SENHA
        iclass_dizer 'Senha confirmada.'
        ;;
    anotada)
        iclass_titulo 'Senha da cifra (a que você anotou)'
        SENHA=''
        read -r -s -p 'Digite a senha da cifra (com ou sem os hífens): ' SENHA || iclass_falhar 'Sem resposta. Nada mudou.'
        printf '\n'
        SENHA=$(normalizar_senha "$SENHA")
        senha_valida "$SENHA" || iclass_falhar "A senha tem $TAMANHO_SENHA letras e números (sem 0, 1, I e O), em grupos de 5. Confira o que você anotou e rode de novo."
        criar_cifra "$SENHA"
        unset SENHA
        conferir_senha_com_o_drive
        ;;
    religar)
        iclass_dizer 'A senha da cifra continua a mesma.'
        ;;
esac

iclass_rclone mkdir "$ICLASS_REMOTO_CRIPTO:backups" \
    || iclass_falhar 'Não deu para gravar no Google Drive. Confira a conexão do servidor e rode de novo.'

if [[ $MODO == anotada ]]; then
    # Servidor novo: a cópia automática fica parada até a restauração. Sem isso, os backups
    # do IClass vazio deste servidor iriam para o Drive e passariam a ser "os mais recentes".
    iclass_gravar_atomico "$PAUSA_DRIVE" 0640 < <(printf 'Cópia para o Drive pausada até restaurar (configurar-drive.sh --senha-anotada, %s).\n' "$(iclass_agora_utc)")
    chown "$ICLASS_USUARIO_BACKUP:$ICLASS_USUARIO" "$PAUSA_DRIVE"
    iclass_titulo 'Pronto'
    iclass_dizer 'A cópia automática para o Drive fica parada até você restaurar. Agora rode:'
    iclass_dizer '  sudo /opt/iclass/scripts/restaurar-do-drive.sh --ultimo'
    exit 0
fi

iclass_titulo 'Primeira cópia'
SCRIPT_COPIA=$SCRIPTS_INSTALADOS/backup-drive.sh
[[ -x $SCRIPT_COPIA ]] || SCRIPT_COPIA=$AQUI/backup-drive.sh
if "$SCRIPT_COPIA"; then
    iclass_titulo 'Pronto'
    iclass_dizer 'O backup no Google Drive está ligado: a cópia roda sozinha duas vezes por dia.'
else
    iclass_aviso 'a primeira cópia falhou; a mensagem está acima. A configuração ficou feita: a cópia tenta de novo sozinha no próximo horário.'
fi
