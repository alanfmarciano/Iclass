#!/usr/bin/env bash
# Liga o backup do IClass no Google Drive, com a cifra do rclone (fase 4, trilha N, N8a).
#
#   sudo /opt/iclass/scripts/configurar-drive.sh                  primeira vez neste servidor
#   sudo /opt/iclass/scripts/configurar-drive.sh --senha-anotada  servidor novo, para restaurar
#                                                                  os backups que já estão no Drive
#   sudo /opt/iclass/scripts/configurar-drive.sh --religar        refaz só a autorização do Google
#                                                                  (a senha da cifra não muda)
#   sudo /opt/iclass/scripts/configurar-drive.sh --religar --novo-cliente
#                                                                  idem, pedindo de novo o ID e a
#                                                                  chave do cliente OAuth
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
# A senha da cifra é sorteada aqui e aparece UMA vez, para você anotar fora da conta Google
# dos backups (papel, e um gerenciador de senhas que não seja o do Google nem o do Chrome
# dessa conta). Sem ela ninguém abre os backups, nem você. Ela nunca é trocada
# por este script: refazer a configuração do zero é apagar o rclone.conf à mão.
# O rclone.conf fica numa pasta do iclass-backup: quem cria e grava nele é o próprio
# iclass-backup (runuser), nunca o root (um link plantado ali levaria a escrita do root para
# um arquivo do sistema).
# Nada fica pela metade: antes de mudar o rclone.conf, o script guarda uma cópia dele, que volta
# se algo falhar ou se o script for interrompido (Ctrl+C, a conexão do SSH que cai) antes do
# fim da ligação. A cifra só é gravada depois que você confirma que anotou a senha; com
# --senha-anotada, a pausa da cópia automática é criada logo no começo (e sai de novo se a
# tentativa falhar e a configuração voltar a ser a de antes). O --senha-anotada recusa uma
# pasta IClass-backup vazia (conta Google ou cliente OAuth errado): sem backups para
# restaurar, o certo é a primeira vez (sem opção).
# Uma instalação, atualização, restauração ou configuração por vez (a trava do atualizar.sh).
# Códigos de saída: 0 deu certo; 1 falhou ou foi interrompido (nada ficou pela metade; a
# mensagem diz o que ficou feito); 2 uso errado.
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

readonly ALFABETO_SENHA=ABCDEFGHJKLMNPQRSTUVWXYZ23456789
readonly TAMANHO_SENHA=30

uso() {
    cat << 'FIM'
Uso: sudo /opt/iclass/scripts/configurar-drive.sh [--senha-anotada | --religar [--novo-cliente]]
  (sem opção)       primeira vez: liga com o Google e cria a senha da cifra
  --senha-anotada   servidor novo: liga com o Google e usa a senha que você anotou
  --religar         refaz só a autorização do Google (por exemplo, depois de "invalid_grant")
  --novo-cliente    com --religar: pede de novo o ID e a chave do cliente OAuth (por
                    exemplo, depois de "invalid_client" ou de gerar uma chave nova)
  --ajuda           mostra esta ajuda
FIM
}

MODO=novo
NOVO_CLIENTE=0
ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --senha-anotada) MODO=anotada; shift ;;
        --religar) MODO=religar; shift ;;
        --novo-cliente) NOVO_CLIENTE=1; shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) uso; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n\n' "$1" >&2; uso >&2; exit 2 ;;
    esac
done

if [[ $NOVO_CLIENTE == 1 && $MODO != religar ]]; then
    printf '%s\n' '--novo-cliente só vale junto com --religar.' >&2
    exit 2
fi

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
    if ! iclass_rclone_serve; then
        local versao
        versao=$(iclass_versao_rclone)
        iclass_falhar "O rclone deste servidor (${versao:-desconhecido}) é antigo demais para o Google Drive (precisa do ${ICLASS_RCLONE_MINIMO%.0} ou mais novo). Rode o instalador de novo, que instala um rclone novo também no Ubuntu 22.04: sudo /opt/iclass/scripts/instalar.sh --pacote <pacote>"
    fi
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

# Dono iclass-backup e 0600, pelo cuidado do comum.sh (sem seguir link).
acertar_dono() {
    iclass_arquivo_do_usuario "$RCLONE_CONF" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO_BACKUP" 0600
}

# Acrescenta ao rclone.conf o que vem na entrada, como o iclass-backup (o dono). O texto vai
# por um cano, nunca pela linha de comando (que aparece na lista de processos).
acrescentar_na_configuracao() {
    iclass_como "$ICLASS_USUARIO_BACKUP" tee -a -- "$RCLONE_CONF" > /dev/null \
        || iclass_falhar 'Não deu para gravar a configuração do rclone. Nada mais foi feito.'
}

apagar_secao() {
    if tem_secao "$1"; then
        iclass_rclone_sem_segredos config delete "$1" > /dev/null
    fi
}

ligar_google() {
    local id=$1 segredo=$2
    apagar_secao "$ICLASS_REMOTO_DRIVE"
    if [[ -n $DRIVE_TESTE ]]; then
        mkdir -p -- "$DRIVE_TESTE"
        iclass_rclone_sem_segredos config create "$ICLASS_REMOTO_DRIVE" alias "remote=$DRIVE_TESTE" > /dev/null
        acertar_dono
        return 0
    fi
    iclass_dizer ''
    iclass_dizer 'Agora o rclone mostra um link que começa com http://127.0.0.1:53682/auth.'
    iclass_dizer 'Copie o link, abra no navegador do SEU computador (o túnel do SSH precisa estar aberto),'
    iclass_dizer 'entre na conta Google onde quer guardar os backups e clique em Permitir.'
    iclass_dizer 'Se o Google avisar que o app não foi verificado, clique em Avançado e continue (o app é o seu).'
    iclass_dizer ''
    # O ID e a chave secreta vão direto para o arquivo (printf é comando interno do bash e o
    # texto vai por um cano), e não pela linha de comando do rclone, que aparece na lista de
    # processos do servidor. O rclone então só pede a autorização (config_refresh_token) e
    # grava o token na mesma ligação.
    printf '\n[%s]\ntype = drive\nclient_id = %s\nclient_secret = %s\nscope = drive.file\n' \
        "$ICLASS_REMOTO_DRIVE" "$id" "$segredo" | acrescentar_na_configuracao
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
    obscurecida=$(printf '%s\n' "$senha" | iclass_rclone_sem_segredos obscure -)
    [[ -n $obscurecida ]] || iclass_falhar 'Não deu para preparar a senha da cifra no rclone.'
    apagar_secao "$ICLASS_REMOTO_CRIPTO"
    # Gravado no arquivo por um cano (printf é comando interno do bash): a senha não aparece
    # na lista de processos do servidor.
    printf '\n[%s]\ntype = crypt\nremote = %s:%s\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = %s\n' \
        "$ICLASS_REMOTO_CRIPTO" "$ICLASS_REMOTO_DRIVE" "$ICLASS_PASTA_NO_DRIVE" "$obscurecida" | acrescentar_na_configuracao
    acertar_dono
}

# A pasta IClass-backup do Drive tem os backups, e a cifra com esta senha abre: senão, recusa
# (a configuração volta a ser a de antes). Pasta vazia é conta Google ou cliente OAuth errado:
# com ela, a pausa ficaria esperando uma restauração que nunca vem.
conferir_senha_com_o_drive() {
    local cru cifrado
    if ! cru=$(iclass_rclone lsf -R --files-only --max-depth 2 "$ICLASS_REMOTO_DRIVE:$ICLASS_PASTA_NO_DRIVE" 2> /dev/null); then
        iclass_falhar 'Não deu para ler a pasta IClass-backup do Google Drive (conexão?). Nada mudou: rode de novo.'
    fi
    if [[ -z $cru ]]; then
        iclass_falhar 'Não achei backups do IClass nesta conta Google: a pasta IClass-backup está vazia. Confira se entrou na mesma conta Google de antes e se usou o mesmo cliente OAuth (o mesmo ID, do mesmo projeto; com outro, o Google esconde os backups: veja docs/SERVIDOR.md, "Se o Google esconder os backups"). Nada mudou. Se não há mesmo backups para restaurar (começo do zero), rode sem opção: sudo /opt/iclass/scripts/configurar-drive.sh'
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
    iclass_dizer 'NÃO guarde na conta Google dos backups: nem no Drive, nem no e-mail, nem no'
    iclass_dizer 'gerenciador de senhas do Google ou do Chrome ligado a essa conta.'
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
    iclass_falhar 'A senha não foi confirmada, então o backup no Drive NÃO foi ligado (uma senha que ninguém anotou não serve). Rode de novo: sai uma senha nova.'
}

# --- nada pela metade --------------------------------------------------------------------

# A cópia do rclone.conf de antes desta execução, feita e devolvida pelo iclass-backup (a
# pasta é dele).
COPIA_CONF=$RCLONE_CONF.antes
COPIA_GUARDADA=0
# 1 quando a pausa da cópia foi criada por esta execução (--senha-anotada): sai de novo se a
# configuração voltar a ser a de antes.
PAUSA_CRIADA=0
# 1 quando a parte que importa terminou (a cifra confirmada, a senha anotada conferida, a
# autorização refeita): daí em diante, uma falha ou interrupção não desfaz a configuração.
CONCLUIDO=0

guardar_configuracao() {
    # shellcheck disable=SC2016 # o $1 e o $2 são do bash de dentro
    iclass_como "$ICLASS_USUARIO_BACKUP" bash -c 'set -e; umask 0077; rm -f -- "$2"; cp -- "$1" "$2"' iclass-copia-conf "$RCLONE_CONF" "$COPIA_CONF" \
        || iclass_falhar 'Não deu para guardar uma cópia da configuração do rclone antes de mudar. Nada mudou.'
    COPIA_GUARDADA=1
}

ao_sair() {
    local codigo=$?
    trap - EXIT
    trap '' INT TERM HUP
    local interrompido=0
    if [[ $codigo == 129 || $codigo == 130 || $codigo == 143 ]]; then
        interrompido=1
        codigo=1
        printf '\nInterrompido.\n' >&2
    fi
    if [[ $COPIA_GUARDADA == 1 && $CONCLUIDO == 0 && $codigo != 0 ]]; then
        if iclass_como "$ICLASS_USUARIO_BACKUP" mv -f -- "$COPIA_CONF" "$RCLONE_CONF"; then
            printf 'A configuração do backup no Google Drive ficou como estava antes desta tentativa (nada pela metade).\n' >&2
            # Sem a cifra nova, a pausa que esta tentativa criou não protege nada: sai.
            if [[ $PAUSA_CRIADA == 1 ]]; then
                iclass_como "$ICLASS_USUARIO_BACKUP" rm -f -- "$PAUSA_DRIVE" || true
            fi
        else
            printf 'ERRO: não deu para pôr de volta a configuração do rclone de antes; ela ficou em %s.\n' "$COPIA_CONF" >&2
        fi
    elif [[ $COPIA_GUARDADA == 1 ]]; then
        iclass_como "$ICLASS_USUARIO_BACKUP" rm -f -- "$COPIA_CONF" || true
        if [[ $interrompido == 1 ]]; then
            printf 'A ligação com o Google Drive e a cifra ficaram feitas.\n' >&2
            if [[ $MODO == anotada ]]; then
                printf 'A cópia automática para o Drive está parada até você restaurar: sudo /opt/iclass/scripts/restaurar-do-drive.sh --ultimo\n' >&2
            else
                printf 'A cópia para o Drive roda sozinha no próximo horário (ou agora: sudo /opt/iclass/scripts/backup-drive.sh).\n' >&2
            fi
        fi
    fi
    exit "$codigo"
}

# --- principal ---------------------------------------------------------------------------

conferir_rclone
# Uma por vez, com o instalar.sh, o atualizar.sh e o restaurar-do-drive.sh.
iclass_travar
# /etc/iclass/rclone: a pasta-mãe é do root.
iclass_pasta "$RCLONE_DIR" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO_BACKUP" 0700
# O arquivo nasce vazio e fechado (0600), criado pelo iclass-backup, antes de receber
# qualquer segredo. Um link no lugar é recusado (acertar_dono).
acertar_dono
if [[ ! -e $RCLONE_CONF ]]; then
    # shellcheck disable=SC2016 # o $1 é do bash de dentro
    iclass_como "$ICLASS_USUARIO_BACKUP" bash -c 'umask 0077 && set -o noclobber && : > "$1"' iclass-conf "$RCLONE_CONF" \
        || iclass_falhar 'Não deu para criar a configuração do rclone (/etc/iclass/rclone/rclone.conf).'
fi
acertar_dono

case $MODO in
    novo|anotada)
        if tem_secao "$ICLASS_REMOTO_CRIPTO"; then
            iclass_falhar 'O backup no Google Drive já está configurado neste servidor, com uma senha da cifra. Para refazer só a autorização do Google, use --religar. (Trocar a senha deixaria os backups antigos ilegíveis; por isso este script nunca troca.)'
        fi
        ;;
    religar)
        tem_secao "$ICLASS_REMOTO_CRIPTO" || iclass_falhar 'O backup no Google Drive ainda não foi configurado aqui: rode sem opção (primeira vez) ou com --senha-anotada (servidor novo).'
        ;;
esac

# Daqui em diante, uma falha ou interrupção põe de volta o rclone.conf de antes.
guardar_configuracao
trap ao_sair EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

if [[ $MODO == anotada ]]; then
    # Servidor novo: a cópia automática fica parada até a restauração, desde já (antes de
    # qualquer passo que possa ser interrompido). Sem isso, os backups do IClass vazio deste
    # servidor iriam para o Drive e passariam a ser "os mais recentes". Gravada pelo
    # iclass-backup (a pasta é dele; o setgid dela põe o arquivo no grupo iclass).
    if [[ ! -e $PAUSA_DRIVE && ! -L $PAUSA_DRIVE ]]; then PAUSA_CRIADA=1; fi
    iclass_gravar_como "$ICLASS_USUARIO_BACKUP" "$PAUSA_DRIVE" 0640 < <(printf 'Cópia para o Drive pausada até restaurar (configurar-drive.sh --senha-anotada, %s).\n' "$(iclass_agora_utc)")
fi

case $MODO in
    novo|anotada)
        perguntar_cliente
        ;;
    religar)
        CLIENTE_ID=$(valor_da_secao "$ICLASS_REMOTO_DRIVE" client_id)
        CLIENTE_SEGREDO=$(valor_da_secao "$ICLASS_REMOTO_DRIVE" client_secret)
        if [[ $NOVO_CLIENTE == 1 ]] || [[ -z $DRIVE_TESTE && ( -z $CLIENTE_ID || -z $CLIENTE_SEGREDO ) ]]; then
            perguntar_cliente
        fi
        ;;
esac

iclass_titulo 'Ligando com o Google Drive'
ligar_google "$CLIENTE_ID" "$CLIENTE_SEGREDO"
unset CLIENTE_SEGREDO
iclass_rclone_sem_segredos mkdir "$ICLASS_REMOTO_DRIVE:$ICLASS_PASTA_NO_DRIVE" \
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
        # A cifra só vai para o rclone.conf depois que você confirma que anotou: uma senha que
        # ninguém anotou nunca cifra backup nenhum.
        mostrar_senha_uma_vez "$SENHA"
        iclass_dizer 'Senha confirmada.'
        criar_cifra "$SENHA"
        unset SENHA
        CONCLUIDO=1
        # Começo do zero: uma pausa que tenha sobrado de um --senha-anotada não vale mais.
        iclass_como "$ICLASS_USUARIO_BACKUP" rm -f -- "$PAUSA_DRIVE" || true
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
        CONCLUIDO=1
        ;;
    religar)
        CONCLUIDO=1
        iclass_dizer 'A senha da cifra continua a mesma.'
        ;;
esac

if ! iclass_rclone_sem_segredos mkdir "$ICLASS_REMOTO_CRIPTO:backups"; then
    iclass_falhar 'A configuração ficou feita, mas não deu para gravar no Google Drive agora (conexão?). A cópia automática tenta de novo no próximo horário; para tentar já: sudo /opt/iclass/scripts/backup-drive.sh'
fi

if [[ $MODO == anotada ]]; then
    iclass_titulo 'Pronto'
    iclass_dizer 'A cópia automática para o Drive fica parada até você restaurar. Agora rode:'
    iclass_dizer '  sudo /opt/iclass/scripts/restaurar-do-drive.sh --ultimo'
    iclass_dizer '(Se for restaurar de outro jeito, pela tela Sistema ou pelo pendrive, tire a pausa depois com: sudo /opt/iclass/scripts/backup-drive.sh --retomar)'
    exit 0
fi
if [[ -f $PAUSA_DRIVE || -L $PAUSA_DRIVE ]]; then
    # --religar num servidor novo que ainda espera a restauração: a ligação foi refeita, mas a
    # cópia continua pausada (nada de "primeira cópia").
    iclass_titulo 'Pronto'
    iclass_dizer 'A ligação com o Google Drive foi refeita.'
    iclass_avisar_pausa
    exit 0
fi

iclass_titulo 'Primeira cópia'
SCRIPT_COPIA=$SCRIPTS_INSTALADOS/backup-drive.sh
[[ -x $SCRIPT_COPIA ]] || SCRIPT_COPIA=$AQUI/backup-drive.sh
# Sem a trava deste script (descritor 9): o backup-drive.sh roda como o iclass-backup
# (comum.sh, iclass_travar).
if "$SCRIPT_COPIA" 9>&-; then
    iclass_titulo 'Pronto'
    iclass_dizer 'O backup no Google Drive está ligado: a cópia roda sozinha duas vezes por dia.'
else
    iclass_aviso 'a primeira cópia falhou; a mensagem está acima. A configuração ficou feita: a cópia tenta de novo sozinha no próximo horário.'
fi
