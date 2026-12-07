# shellcheck shell=bash
# shellcheck disable=SC2034 # os nomes e caminhos daqui são usados pelos scripts que carregam este arquivo
# Funções comuns dos scripts do servidor do IClass (fase 4, trilha N, N8a). Os outros
# scripts desta pasta carregam este arquivo com "source"; ele não roda sozinho.
#
# Modo de simulação (para os testes): --simular na linha de comando ou ICLASS_SIMULAR=1.
# Nele:
#   - ICLASS_RAIZ é a raiz de teste: todo caminho do servidor (/opt/iclass, /var/lib/iclass,
#     /etc/iclass, /etc/caddy, /etc/systemd/system, /etc/apt) fica debaixo dela;
#   - ICLASS_SIM_BIN é a pasta dos comandos falsos (systemctl, apt-get, ufw, caddy, useradd,
#     groupadd, usermod, getent, chown, timedatectl, runuser, curl...), que precisa vir antes
#     no PATH. O script confere que cada comando que mexe no sistema é o falso e recusa rodar
#     se não for: a simulação nunca toca o sistema de verdade;
#   - não precisa ser root.
# Fora da simulação, os scripts só rodam como root (sudo).

# Nomes fixos da instalação (os mesmos das unidades do systemd e do LEIAME.md).
readonly ICLASS_USUARIO=iclass
readonly ICLASS_USUARIO_BACKUP=iclass-backup
readonly ICLASS_SERVICO=iclass.service
readonly ICLASS_SERVICO_DRIVE=iclass-backup-drive.service
readonly ICLASS_TIMER_DRIVE=iclass-backup-drive.timer
readonly ICLASS_REMOTO_DRIVE=iclass-drive
readonly ICLASS_REMOTO_CRIPTO=iclass-cripto
readonly ICLASS_PASTA_NO_DRIVE=IClass-backup
readonly ICLASS_PADRAO_VERSAO='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'
readonly ICLASS_PATH_PADRAO=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# O rclone mais antigo que ainda funciona com o Google Drive de hoje (o do Ubuntu 22.04, 1.53,
# não serve; o do 24.04, 1.60, serve).
readonly ICLASS_RCLONE_MINIMO=1.56.0
# O que vai desta pasta para /opt/iclass/scripts (as unidades do systemd chamam de lá) e as
# unidades que vão para /etc/systemd/system.
readonly -a ICLASS_ARQUIVOS_SCRIPTS=(comum.sh instalar.sh atualizar.sh configurar-drive.sh backup-drive.sh restaurar-do-drive.sh copia-fora-da-nuvem.sh iclass-iniciar.sh)
readonly -a ICLASS_ARQUIVOS_MODELOS=(iclass.service iclass-backup-drive.service iclass-backup-drive.timer Caddyfile.modelo iclass.env.modelo LEIAME.md)
readonly -a ICLASS_UNIDADES=(iclass.service iclass-backup-drive.service iclass-backup-drive.timer)

SIMULAR=${SIMULAR:-0}
# Erro dentro de $(...) também para o script.
shopt -s inherit_errexit

iclass_dizer() {
    printf '%s\n' "$*"
}

iclass_aviso() {
    printf 'Aviso: %s\n' "$*"
}

iclass_titulo() {
    printf '\n== %s\n' "$*"
}

# Mensagem de erro em português simples, dizendo o que fazer, e sai. ICLASS_MENSAGEM_DADA
# avisa o "trap" de saída do script que a mensagem já foi dada.
iclass_falhar() {
    local codigo=1
    if [[ $# -gt 1 && $1 =~ ^[0-9]+$ ]]; then
        codigo=$1
        shift
    fi
    printf 'ERRO: %s\n' "$*" >&2
    ICLASS_MENSAGEM_DADA=1
    exit "$codigo"
}

# Decide simulação ou servidor de verdade e define os caminhos. Chamado por todo script
# logo depois de ler as opções.
iclass_preparar() {
    if [[ ${ICLASS_SIMULAR:-0} == 1 ]]; then
        SIMULAR=1
    fi
    if [[ $SIMULAR == 1 ]]; then
        [[ -n ${ICLASS_RAIZ:-} ]] || iclass_falhar 2 'Simulação sem ICLASS_RAIZ (a pasta que faz o papel da raiz do servidor).'
        [[ -d $ICLASS_RAIZ ]] || iclass_falhar 2 "Simulação: a pasta ICLASS_RAIZ não existe ($ICLASS_RAIZ)."
        RAIZ=$(cd -- "$ICLASS_RAIZ" && pwd -P)
        [[ $RAIZ != / ]] || iclass_falhar 2 'Simulação com ICLASS_RAIZ=/ não é simulação: use uma pasta de teste.'
        [[ -n ${ICLASS_SIM_BIN:-} && -d $ICLASS_SIM_BIN ]] || iclass_falhar 2 'Simulação sem ICLASS_SIM_BIN (a pasta dos comandos falsos).'
        ICLASS_SIM_BIN=$(cd -- "$ICLASS_SIM_BIN" && pwd -P)
        # Os scripts que este chama (configurar-drive.sh chama o backup-drive.sh) também
        # ficam na simulação.
        export ICLASS_SIMULAR=1 ICLASS_RAIZ=$RAIZ ICLASS_SIM_BIN
    else
        RAIZ=''
        # O backup-drive.sh também roda como iclass-backup (o systemd o chama assim).
        if [[ $EUID -ne 0 ]] && ! [[ ${ICLASS_PERMITE_USUARIO_BACKUP:-0} == 1 && $(id -un) == "$ICLASS_USUARIO_BACKUP" ]]; then
            iclass_falhar 2 "Este comando precisa do administrador do servidor. Rode de novo com sudo na frente: sudo $0 $*"
        fi
    fi
    OPT_ICLASS=$RAIZ/opt/iclass
    PROGRAMA=$OPT_ICLASS/programa
    SCRIPTS_INSTALADOS=$OPT_ICLASS/scripts
    # /var/lib/iclass é do root. As três pastas de dados ficam juntas em app/, a única pasta
    # em que o IClass escreve (ReadWritePaths do iclass.service): o "Restaurar backup" da
    # tela Sistema troca uma pasta de dados por outra criando a pasta de preparo AO LADO dela
    # (backend/utils/backup.js, swapFolder) e renomeando, o que só funciona com a pasta-mãe
    # gravável e no mesmo ponto de montagem. A situação da cópia para o Drive (backup-drive)
    # fica fora de app/: o IClass só lê.
    VARLIB=$RAIZ/var/lib/iclass
    APP_DIR=$VARLIB/app
    DADOS=$APP_DIR/dados
    CONTEUDO=$APP_DIR/conteudo
    ARQUIVADOS=$APP_DIR/cursos-arquivados
    DRIVE_DIR=$VARLIB/backup-drive
    ETC_ICLASS=$RAIZ/etc/iclass
    ENV_FILE=$ETC_ICLASS/iclass.env
    RCLONE_DIR=$ETC_ICLASS/rclone
    RCLONE_CONF=$RCLONE_DIR/rclone.conf
    SYSTEMD_DIR=$RAIZ/etc/systemd/system
    CADDY_DIR=$RAIZ/etc/caddy
    APT_CONF_DIR=$RAIZ/etc/apt/apt.conf.d
    PONTEIRO=$PROGRAMA/versao-atual.txt
    PONTEIRO_ANTERIOR=$PROGRAMA/versao-anterior.txt
    REGISTRO_ATUALIZACAO=$PROGRAMA/ultima-atualizacao.txt
    ESTADO_DRIVE=$DRIVE_DIR/estado.json
    PAUSA_DRIVE=$DRIVE_DIR/pausado
    # Trava do instalar.sh, do atualizar.sh e do restaurar-do-drive.sh (um por vez), numa
    # pasta só do root em /run (some quando o servidor reinicia). Não em /run/lock: lá qualquer
    # usuário cria arquivos, e um deles poderia pegar a trava primeiro e impedir toda
    # atualização e restauração.
    TRAVA_DIR=$RAIZ/run/iclass-admin
    TRAVA_ATUALIZACAO=$TRAVA_DIR/atualizar.lock
    # O que o atualizar.sh e o restaurar-do-drive.sh mostram fica também aqui (só do root): se
    # a conexão do SSH cair no meio, eles continuam, e o resultado fica guardado.
    REGISTROS_DIR=$RAIZ/var/log/iclass
    LOGROTATE_DIR=$RAIZ/etc/logrotate.d
}

# Na simulação, cada comando listado precisa ser o falso de ICLASS_SIM_BIN.
iclass_exigir_falsos() {
    [[ $SIMULAR == 1 ]] || return 0
    local comando caminho
    for comando in "$@"; do
        caminho=$(command -v -- "$comando" || true)
        if [[ $caminho != "$ICLASS_SIM_BIN"/* ]]; then
            iclass_falhar 2 "Simulação sem o comando falso \"$comando\" em ICLASS_SIM_BIN (achei: ${caminho:-nada}). Nada foi feito."
        fi
    done
}

# --- configuração (/etc/iclass/iclass.env) ---------------------------------------------

# Lê o iclass.env para ICLASS_ENV (sem executar nada do arquivo): linhas CHAVE=valor,
# comentários (#) e linhas vazias ignorados, aspas em volta do valor tiradas.
iclass_ler_env() {
    declare -gA ICLASS_ENV=()
    local arquivo=$ENV_FILE linha chave valor
    [[ -r $arquivo ]] || return 0
    while IFS= read -r linha || [[ -n $linha ]]; do
        linha=${linha%$'\r'}
        [[ $linha =~ ^[[:space:]]*(#|$) ]] && continue
        if [[ $linha =~ ^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
            chave=${BASH_REMATCH[1]}
            valor=${BASH_REMATCH[2]}
            if [[ $valor =~ ^\"(.*)\"$ || $valor =~ ^\'(.*)\'$ ]]; then
                valor=${BASH_REMATCH[1]}
            fi
            ICLASS_ENV[$chave]=$valor
        fi
    done < "$arquivo"
}

# Valor de uma chave do iclass.env, ou o padrão.
iclass_valor() {
    local chave=$1 padrao=${2:-}
    if [[ -v "ICLASS_ENV[$chave]" && -n ${ICLASS_ENV[$chave]} ]]; then
        printf '%s' "${ICLASS_ENV[$chave]}"
    else
        printf '%s' "$padrao"
    fi
}

# --- versões ---------------------------------------------------------------------------

iclass_versao_valida() {
    [[ $1 =~ $ICLASS_PADRAO_VERSAO ]]
}

# Conteúdo de um arquivo de versão (versao-atual.txt), sem espaços; vazio se não houver.
iclass_ler_versao() {
    local arquivo=$1 valor=''
    if [[ -f $arquivo ]]; then
        valor=$(tr -d '[:space:]' < "$arquivo")
    fi
    if [[ -n $valor ]] && iclass_versao_valida "$valor"; then
        printf '%s' "$valor"
    fi
}

# SemVer: imprime -1, 0 ou 1. A versão de teste (3.2.0-teste) vem antes da 3.2.0.
iclass_comparar_versoes() {
    local a=$1 b=$2 base_a base_b pre_a='' pre_b='' i
    base_a=${a%%-*}
    base_b=${b%%-*}
    [[ $a == *-* ]] && pre_a=${a#*-}
    [[ $b == *-* ]] && pre_b=${b#*-}
    local -a pa pb
    IFS=. read -r -a pa <<< "$base_a"
    IFS=. read -r -a pb <<< "$base_b"
    for i in 0 1 2; do
        if (( 10#${pa[i]} < 10#${pb[i]} )); then printf '%s' -1; return 0; fi
        if (( 10#${pa[i]} > 10#${pb[i]} )); then printf '%s' 1; return 0; fi
    done
    if [[ $pre_a == "$pre_b" ]]; then printf '%s' 0; return 0; fi
    if [[ -z $pre_a ]]; then printf '%s' 1; return 0; fi
    if [[ -z $pre_b ]]; then printf '%s' -1; return 0; fi
    if [[ $pre_a < $pre_b ]]; then printf '%s' -1; else printf '%s' 1; fi
}

# --- arquivos --------------------------------------------------------------------------

# Grava o que vem na entrada em <destino> de uma vez (arquivo provisório renomeado no fim),
# com o modo pedido. Falha alta (sai do script) se não conseguir gravar: estas funções são
# chamadas também dentro de "if", onde o set -e não vale.
iclass_gravar_atomico() {
    local destino=$1 modo=$2 provisorio
    mkdir -p -- "$(dirname -- "$destino")" || iclass_falhar "Não deu para criar a pasta de $destino."
    provisorio=$(mktemp "$destino.XXXXXX") || iclass_falhar "Não deu para gravar $destino (disco cheio ou sem permissão?)."
    if ! cat > "$provisorio" || ! chmod "$modo" "$provisorio" || ! mv -f -- "$provisorio" "$destino"; then
        rm -f -- "$provisorio"
        iclass_falhar "Não deu para gravar $destino (disco cheio ou sem permissão?)."
    fi
}

# Grava o texto só se ele mudou. Devolve 0 quando gravou, 1 quando já estava igual.
iclass_gravar_se_mudou() {
    local destino=$1 modo=$2 conteudo=$3
    if [[ -f $destino ]] && [[ "$(cat -- "$destino"; printf x)" == "${conteudo}x" ]]; then
        chmod "$modo" "$destino" || iclass_falhar "Não deu para acertar a permissão de $destino."
        return 1
    fi
    iclass_gravar_atomico "$destino" "$modo" < <(printf '%s' "$conteudo")
    return 0
}

# Copia o arquivo só se ele mudou. Devolve 0 quando copiou, 1 quando já estava igual.
iclass_copiar_se_mudou() {
    local origem=$1 destino=$2 modo=$3
    [[ -f $origem ]] || iclass_falhar "Falta o arquivo $origem."
    if [[ -f $destino ]] && cmp -s -- "$origem" "$destino"; then
        chmod "$modo" "$destino" || iclass_falhar "Não deu para acertar a permissão de $destino."
        return 1
    fi
    iclass_gravar_atomico "$destino" "$modo" < "$origem"
    return 0
}

# Regra destes scripts, que rodam como root: o root nunca segue um link simbólico numa pasta
# que outro usuário controla. O iclass (o IClass, que fica na internet) controla
# /var/lib/iclass/app e tudo dentro; o iclass-backup controla /var/lib/iclass/backup-drive e
# /etc/iclass/rclone. Nessas pastas, o dono pode trocar uma pasta ou um arquivo por um link
# para /etc/shadow a qualquer hora: um chown, chmod ou ">" do root nesse caminho mudaria o
# arquivo do sistema. Por isso:
#   - iclass_pasta só serve para pasta cuja pasta-mãe é do root (só o root troca o que tem
#     nela), e mesmo assim recusa um link e usa chown -h;
#   - dentro das pastas dos usuários, quem cria, muda o modo e grava é o próprio dono
#     (runuser): um link que ele plantou só leva aonde ele já escreve. O root só faz chown -h
#     (que nunca segue link), e só quando o dono está errado.

# Roda um comando como <usuário>, a partir da pasta /, sem shell de login. Sem o descritor 9
# (a trava do iclass_travar): ver lá.
iclass_como() {
    local usuario=$1
    shift
    (cd / && runuser -u "$usuario" -- "$@") 9>&-
}

# Pasta numa pasta-mãe do root: cria se faltar e acerta dono, grupo e modo (sem mexer no que
# está dentro). Um link no lugar é recusado, nunca seguido.
iclass_pasta() {
    local caminho=$1 dono=$2 grupo=$3 modo=$4
    [[ ! -L $caminho ]] || iclass_falhar "$caminho é um link (atalho) para outro lugar, e devia ser uma pasta. Por segurança nada foi mudado nele. Veja docs/SERVIDOR.md, \"Se o servidor foi invadido\"."
    mkdir -p -- "$caminho"
    [[ -d $caminho && ! -L $caminho ]] || iclass_falhar "$caminho devia ser uma pasta. Nada foi mudado nele."
    chown -h -- "$dono:$grupo" "$caminho"
    chmod -- "$modo" "$caminho"
}

# Pasta dentro de uma pasta de <dono> (que ele pode trocar por um link a qualquer hora):
# criada e com o modo acertado pelo próprio dono. Se ela existe com outro dono ou grupo
# (criada à mão como root, por exemplo), o root acerta com chown -h, que nunca segue link.
iclass_pasta_do_usuario() {
    local caminho=$1 dono=$2 grupo=$3 modo=$4 atual
    [[ ! -L $caminho ]] || iclass_falhar "$caminho é um link (atalho) para outro lugar, e devia ser uma pasta. Por segurança nada foi mudado nele. Veja docs/SERVIDOR.md, \"Se o servidor foi invadido\"."
    if [[ ! -e $caminho ]]; then
        iclass_como "$dono" mkdir -p -- "$caminho" || iclass_falhar "Não deu para criar a pasta $caminho (como o usuário $dono)."
    fi
    [[ -d $caminho && ! -L $caminho ]] || iclass_falhar "$caminho devia ser uma pasta. Nada foi mudado nele."
    atual=$(stat -c '%U:%G' -- "$caminho")
    if [[ $atual != "$dono:$grupo" ]]; then
        chown -h -- "$dono:$grupo" "$caminho"
    fi
    iclass_como "$dono" chmod -- "$modo" "$caminho" || iclass_falhar "Não deu para acertar a permissão de $caminho."
}

# Arquivo dentro de uma pasta de <dono>, quando existe: o mesmo cuidado da pasta. Um link,
# ou um arquivo com mais de um nome (link "duro" para outro arquivo), é recusado.
iclass_arquivo_do_usuario() {
    local caminho=$1 dono=$2 grupo=$3 modo=$4 atual
    [[ ! -L $caminho ]] || iclass_falhar "$caminho é um link (atalho) para outro lugar, e devia ser um arquivo. Por segurança nada foi mudado nele. Veja docs/SERVIDOR.md, \"Se o servidor foi invadido\"."
    [[ -e $caminho ]] || return 0
    [[ -f $caminho ]] || iclass_falhar "$caminho devia ser um arquivo. Nada foi mudado nele."
    [[ $(stat -c %h -- "$caminho") == 1 ]] || iclass_falhar "$caminho tem outro nome no disco (link duro). Por segurança nada foi mudado nele."
    atual=$(stat -c '%U:%G' -- "$caminho")
    if [[ $atual != "$dono:$grupo" ]]; then
        chown -h -- "$dono:$grupo" "$caminho"
    fi
    iclass_como "$dono" chmod -- "$modo" "$caminho" || iclass_falhar "Não deu para acertar a permissão de $caminho."
}

# Grava o que vem na entrada em <destino> como <usuário> (arquivo provisório renomeado no
# fim), numa pasta desse usuário.
iclass_gravar_como() {
    local usuario=$1 destino=$2 modo=$3
    # shellcheck disable=SC2016 # o $1 e o $2 são do bash de dentro
    iclass_como "$usuario" bash -c 'set -eu; t=$(mktemp "$1.XXXXXX"); if cat > "$t" && chmod "$2" "$t" && mv -f -- "$t" "$1"; then exit 0; fi; rm -f -- "$t"; exit 1' iclass-gravar "$destino" "$modo" \
        || iclass_falhar "Não deu para gravar $destino (disco cheio ou sem permissão?)."
}

# Uma operação por vez: instalar.sh, atualizar.sh e restaurar-do-drive.sh pegam a mesma
# trava (/run/iclass-admin/atualizar.lock, numa pasta 0700 do root que some quando o servidor
# reinicia). Aberta para acrescentar (nunca apaga o conteúdo de nada), e um link no lugar
# dela é recusado.
# A trava fica no descritor 9, e ninguém além do root pode pegar ela:
#   - o arquivo é 0600 (também o que sobrou de uma versão antiga, com outro modo). Um processo
#     de outro usuário que visse o descritor 9 de um filho do script em /proc/<pid>/fd/9 não
#     consegue reabrir o arquivo (o /proc confere o modo do arquivo de novo);
#   - os filhos que rodam como outro usuário (iclass_como, iclass_node, iclass_rclone, a leitura
#     do token do IClass, o backup-drive.sh chamado pelo configurar-drive.sh) nascem sem o
#     descritor 9 (9>&-). Com ele aberto, um passo rodado como o iclass (o usuário do IClass, que
#     fica na internet) seguraria a trava enquanto vivesse, e um processo dele que ficasse para
#     trás impediria toda atualização e restauração até o servidor reiniciar.
iclass_travar() {
    local mascara
    iclass_pasta "$TRAVA_DIR" root root 0700
    [[ ! -L $TRAVA_ATUALIZACAO ]] || iclass_falhar "A trava $TRAVA_ATUALIZACAO é um link (atalho). Apague com: sudo rm $TRAVA_ATUALIZACAO e rode de novo."
    mascara=$(umask)
    umask 0077
    exec 9>> "$TRAVA_ATUALIZACAO"
    umask "$mascara"
    chmod 0600 -- "$TRAVA_ATUALIZACAO" || iclass_falhar "Não deu para acertar a permissão da trava $TRAVA_ATUALIZACAO."
    flock -n 9 || iclass_falhar 'Já há uma instalação, atualização ou restauração do IClass rodando neste servidor. Espere ela terminar e rode de novo.'
}

# --- sinais (Ctrl+C, a conexão do SSH que cai) -------------------------------------------
#
# Para o atualizar.sh e o restaurar-do-drive.sh, que desligam o IClass no meio:
#   - HUP (a conexão do SSH caiu, a janela fechou) não para nada: o script continua até o fim,
#     e o que ele mostra fica também em /var/log/iclass (iclass_registrar_saida);
#   - INT (Ctrl+C) e TERM param o script com o código 130 ou 143, e o "trap" de saída dele vê
#     um código diferente de zero e faz a volta certa para a fase em que parou. Um passo do
#     IClass (iclass_node) roda numa sessão à parte e nunca é cortado no meio: o script para
#     logo depois dele;
#   - num trecho crítico (iclass_adiar_sinais ... iclass_atender_sinais), INT e TERM esperam o
#     trecho terminar.
ICLASS_SINAL=0
iclass_sinais() {
    trap '' HUP
    trap 'iclass_sinal 130' INT
    trap 'iclass_sinal 143' TERM
}

iclass_sinal() {
    if [[ ${ICLASS_ADIANDO_SINAIS:-0} == 1 ]]; then
        ICLASS_SINAL=$1
        return 0
    fi
    exit "$1"
}

iclass_adiar_sinais() {
    ICLASS_ADIANDO_SINAIS=1
}

iclass_atender_sinais() {
    ICLASS_ADIANDO_SINAIS=0
    if [[ $ICLASS_SINAL != 0 ]]; then
        exit "$ICLASS_SINAL"
    fi
}

# Sem sinal nenhum daqui em diante (a volta de uma atualização, o "trap" de saída).
iclass_ignorar_sinais() {
    trap '' HUP INT TERM
}

# O código de saída veio de um Ctrl+C, de um TERM ou da conexão que caiu?
iclass_foi_interrompido() {
    [[ $1 == 129 || $1 == 130 || $1 == 143 ]]
}

# O que o script mostra (as duas saídas) vai também para /var/log/iclass/<nome>.log, pasta só
# do root. Pela cópia (tee), a saída do script é um cano que nunca falha: com a janela do SSH
# fechada, escrever na tela daria erro e pararia o script no meio. Chamar depois de
# iclass_sinais (o tee herda o HUP ignorado; INT e TERM ele ignora também).
iclass_registrar_saida() {
    local nome=$1 arquivo
    iclass_pasta "$REGISTROS_DIR" root root 0750
    arquivo=$REGISTROS_DIR/$nome.log
    [[ ! -L $arquivo ]] || iclass_falhar "O registro $arquivo é um link (atalho). Apague com: sudo rm $arquivo e rode de novo."
    printf '\n=== %s: %s\n' "$(iclass_agora_utc)" "$nome" >> "$arquivo"
    exec 2> >(trap '' INT TERM HUP; exec tee -p -a -- "$arquivo" >&2 9>&-)
    exec > >(trap '' INT TERM HUP; exec tee -p -a -- "$arquivo" 9>&-)
}

# Valor de uma opção da linha de comando (--opcao valor): recusa a opção sem valor.
iclass_valor_da_opcao() {
    local opcao=$1 valor=${2:-}
    if [[ -z $valor || $valor == --* ]]; then
        iclass_falhar 2 "A opção $opcao precisa de um valor."
    fi
    printf '%s' "$valor"
}

# Texto em JSON (com as aspas), sem caracteres de controle.
iclass_json_texto() {
    local texto=$1
    texto=${texto//\\/\\\\}
    texto=${texto//\"/\\\"}
    texto=${texto//$'\n'/ }
    texto=${texto//$'\r'/ }
    texto=${texto//$'\t'/ }
    texto=$(printf '%s' "$texto" | LC_ALL=C tr -d '\000-\037')
    printf '"%s"' "$texto"
}

iclass_agora_utc() {
    date -u +%Y-%m-%dT%H:%M:%SZ
}

# --- pacote do IClass (IClass-<versão>-linux-x64.zip) ----------------------------------

# Confere o nome e o .sha256 ao lado. Define PACOTE (caminho absoluto) e PACOTE_VERSAO.
iclass_conferir_pacote() {
    local zip=$1 nome esperado='' resto atual
    [[ -n $zip ]] || iclass_falhar 'Informe o pacote: --pacote IClass-<versão>-linux-x64.zip'
    [[ -f $zip ]] || iclass_falhar "Pacote não encontrado: $zip. Confira o caminho do arquivo .zip que você copiou para o servidor."
    PACOTE=$(cd -- "$(dirname -- "$zip")" && pwd -P)/$(basename -- "$zip")
    nome=$(basename -- "$zip")
    if [[ ! $nome =~ ^IClass-([0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?)-linux-x64\.zip$ ]]; then
        iclass_falhar "O pacote do servidor se chama IClass-<versão>-linux-x64.zip (este é $nome). Use o pacote para Linux, não o do Windows."
    fi
    PACOTE_VERSAO=${BASH_REMATCH[1]}
    [[ -f $PACOTE.sha256 ]] || iclass_falhar "Falta o arquivo $nome.sha256 ao lado do pacote. Copie os dois arquivos para o servidor."
    { read -r esperado resto || [[ -n $esperado ]]; } < "$PACOTE.sha256"
    : "${resto:=}"
    esperado=${esperado,,}
    [[ $esperado =~ ^[0-9a-f]{64}$ ]] || iclass_falhar "O arquivo $nome.sha256 não tem uma soma SHA-256 válida."
    atual=$(sha256sum -- "$PACOTE")
    atual=${atual%% *}
    if [[ $atual != "$esperado" ]]; then
        iclass_falhar "O pacote $nome não confere com o $nome.sha256: o arquivo veio incompleto ou alterado. Copie de novo e rode outra vez."
    fi
}

# Extrai o pacote conferido para $PROGRAMA/<versão> (por uma pasta provisória renomeada no
# fim) e confere o que tem dentro. Recusa pacote sem o modo servidor.
iclass_extrair_pacote() {
    local versao=$PACOTE_VERSAO final provisorio
    final=$PROGRAMA/$versao
    provisorio=$PROGRAMA/.instalando-$versao
    rm -rf -- "$provisorio"
    mkdir -p -- "$provisorio"
    if ! unzip -q -o "$PACOTE" -d "$provisorio" > /dev/null; then
        rm -rf -- "$provisorio"
        iclass_falhar 'Não deu para abrir o pacote (ZIP danificado). Copie de novo e rode outra vez.'
    fi
    local problema=''
    if [[ ! -f $provisorio/release-manifest.json ]]; then
        problema='o pacote não tem o release-manifest.json'
    elif ! grep -Eq "\"versao\"[[:space:]]*:[[:space:]]*\"${versao//./\\.}\"" "$provisorio/release-manifest.json"; then
        problema="a versão de dentro do pacote não é a $versao do nome do arquivo"
    elif ! grep -Eq '"plataforma"[[:space:]]*:[[:space:]]*"linux-x64"' "$provisorio/release-manifest.json"; then
        problema='o pacote não é para Linux (linux-x64)'
    elif [[ ! -x $provisorio/node/node ]]; then
        problema='falta o Node do pacote (node/node)'
    elif [[ ! -f $provisorio/backend/supervisor.js || ! -f $provisorio/backend/scripts/backup-cli.js ]]; then
        problema='faltam arquivos do IClass (backend)'
    elif [[ ! -f $provisorio/backend/utils/serverMode.js ]] || ! grep -q 'serverMode' "$provisorio/backend/server.js"; then
        problema="a versão $versao não tem o modo servidor (sem ele, o IClass na internet fica sem as proteções de acesso). Use um pacote do IClass com o modo servidor"
    fi
    if [[ -n $problema ]]; then
        rm -rf -- "$provisorio"
        iclass_falhar "Pacote recusado: $problema. Nada foi instalado."
    fi
    if ! "$provisorio/node/node" --version > /dev/null 2>&1; then
        rm -rf -- "$provisorio"
        iclass_falhar 'O Node que vem no pacote não roda neste servidor (o servidor precisa ser Linux 64 bits, x86_64). Nada foi instalado.'
    fi
    # As pastas de dados também no iclass-pastas.json da versão (o mesmo arquivo que o
    # launcher do Windows grava; backend/runtimePaths.js): quem rodar um script do IClass à
    # mão, sem o iclass.env, ainda acha os dados certos.
    printf '{\n  "dados": %s,\n  "conteudo": %s,\n  "cursosArquivados": %s\n}\n' \
        "$(iclass_json_texto "$DADOS")" "$(iclass_json_texto "$CONTEUDO")" "$(iclass_json_texto "$ARQUIVADOS")" \
        > "$provisorio/iclass-pastas.json"
    chown -R root:root "$provisorio"
    chmod -R u+rwX,go+rX,go-w "$provisorio"
    rm -rf -- "$final"
    mv -T -- "$provisorio" "$final"
}

# Lê a lista de arquivos que uma pasta de scripts do servidor diz ter, pelo comum.sh DELA
# (num bash à parte: uma versão nova pode acrescentar ou renomear um script sem quebrar o
# atualizar.sh de uma versão antiga). Define LISTA_SCRIPTS, LISTA_MODELOS e LISTA_UNIDADES.
# Devolve 1, com o motivo em LISTA_PROBLEMA, quando falta o comum.sh, quando ele não diz a
# lista ou quando falta algum arquivo dela.
iclass_ler_lista_da_pasta() {
    local pasta=$1 saida linha tipo nome
    LISTA_SCRIPTS=()
    LISTA_MODELOS=()
    LISTA_UNIDADES=()
    LISTA_PROBLEMA=''
    if [[ ! -f $pasta/comum.sh || -L $pasta/comum.sh ]]; then
        LISTA_PROBLEMA='falta o comum.sh'
        return 1
    fi
    # shellcheck disable=SC2016 # o $1 e as listas são do bash de dentro
    if ! saida=$(env -i "PATH=$ICLASS_PATH_PADRAO" bash -c 'set -euo pipefail; source "$1"; printf "script %s\n" "${ICLASS_ARQUIVOS_SCRIPTS[@]}"; printf "modelo %s\n" "${ICLASS_ARQUIVOS_MODELOS[@]}"; printf "unidade %s\n" "${ICLASS_UNIDADES[@]}"' iclass-lista "$pasta/comum.sh" 2> /dev/null); then
        LISTA_PROBLEMA='o comum.sh não diz a lista de arquivos'
        return 1
    fi
    while IFS= read -r linha; do
        tipo=${linha%% *}
        nome=${linha#* }
        if [[ ! $nome =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
            LISTA_PROBLEMA="nome de arquivo inválido na lista ($nome)"
            return 1
        fi
        if [[ ! -f $pasta/$nome || -L $pasta/$nome ]]; then
            LISTA_PROBLEMA="falta $nome"
            return 1
        fi
        case $tipo in
            script) LISTA_SCRIPTS+=("$nome") ;;
            modelo) LISTA_MODELOS+=("$nome") ;;
            unidade)
                [[ $nome == *.service || $nome == *.timer ]] || { LISTA_PROBLEMA="unidade inválida na lista ($nome)"; return 1; }
                LISTA_UNIDADES+=("$nome") ;;
        esac
    done <<< "$saida"
    if [[ ${#LISTA_SCRIPTS[@]} -eq 0 ]]; then
        LISTA_PROBLEMA='o comum.sh não diz a lista de arquivos'
        return 1
    fi
}

# Copia os scripts e modelos de <origem> (a pasta scripts/servidor) para /opt/iclass/scripts
# e as unidades para /etc/systemd/system. Define SCRIPTS_MUDARAM e UNIDADES_MUDARAM (1 quando
# algo mudou). É o caminho do instalar.sh (a lista é a do comum.sh que está rodando, que veio
# na mesma pasta); o atualizar.sh prepara a pasta nova antes de desligar o IClass.
iclass_instalar_scripts() {
    local origem=$1 arquivo
    SCRIPTS_MUDARAM=0
    UNIDADES_MUDARAM=0
    for arquivo in "${ICLASS_ARQUIVOS_SCRIPTS[@]}" "${ICLASS_ARQUIVOS_MODELOS[@]}"; do
        [[ -f $origem/$arquivo ]] || iclass_falhar "Falta $arquivo em $origem. Copie a pasta inteira dos scripts do servidor."
    done
    if [[ $origem != "$SCRIPTS_INSTALADOS" ]]; then
        mkdir -p -- "$SCRIPTS_INSTALADOS"
        for arquivo in "${ICLASS_ARQUIVOS_SCRIPTS[@]}"; do
            if iclass_copiar_se_mudou "$origem/$arquivo" "$SCRIPTS_INSTALADOS/$arquivo" 0755; then SCRIPTS_MUDARAM=1; fi
        done
        for arquivo in "${ICLASS_ARQUIVOS_MODELOS[@]}"; do
            if iclass_copiar_se_mudou "$origem/$arquivo" "$SCRIPTS_INSTALADOS/$arquivo" 0644; then SCRIPTS_MUDARAM=1; fi
        done
        chown -R root:root "$SCRIPTS_INSTALADOS"
    fi
    for arquivo in "${ICLASS_UNIDADES[@]}"; do
        if iclass_copiar_se_mudou "$origem/$arquivo" "$SYSTEMD_DIR/$arquivo" 0644; then UNIDADES_MUDARAM=1; fi
    done
}

# --- IClass ----------------------------------------------------------------------------

# O HOME do IClass: uma pasta que não existe e que ele não consegue criar. Com o HOME numa
# pasta em que ele escreve, um arquivo plantado lá (~/.node_modules) seria carregado pelo Node
# em toda partida: quem invadisse o IClass uma vez ficaria dentro para sempre (o mesmo vale
# na unidade iclass.service, Environment=HOME).
readonly ICLASS_HOME=/nonexistent

# Roda um script do IClass (Node do pacote da versão pedida) como o usuário iclass, com a
# configuração do iclass.env e as pastas de dados desta instalação. Nunca com TEST_MODE.
# Numa sessão à parte (setsid): um Ctrl+C ou a conexão do SSH que cai não cortam o passo no
# meio (o Node volta os sinais ao padrão quando liga); o script para logo depois dele.
#   iclass_node <versão> <script relativo à pasta da versão> [argumentos...]
iclass_node() {
    local versao=$1 script=$2 pasta chave
    shift 2
    declare -p ICLASS_ENV > /dev/null 2>&1 || iclass_ler_env
    pasta=$PROGRAMA/$versao
    [[ -x $pasta/node/node ]] || iclass_falhar "A versão $versao não está instalada em $pasta."
    local -a ambiente=("PATH=$ICLASS_PATH_PADRAO" "HOME=$ICLASS_HOME" 'LANG=C.UTF-8')
    for chave in "${!ICLASS_ENV[@]}"; do
        case $chave in
            TEST_MODE|PATH|HOME|ICLASS_DATA_DIR|ICLASS_CONTENT_DIR|ICLASS_ARCHIVE_DIR) ;;
            *) ambiente+=("$chave=${ICLASS_ENV[$chave]}") ;;
        esac
    done
    ambiente+=("ICLASS_DATA_DIR=$DADOS" "ICLASS_CONTENT_DIR=$CONTEUDO" "ICLASS_ARCHIVE_DIR=$ARQUIVADOS")
    if [[ $SIMULAR == 1 ]]; then
        ambiente+=("ICLASS_SIM_LOG=${ICLASS_SIM_LOG:-}" "ICLASS_SIM_ESTADO=${ICLASS_SIM_ESTADO:-}")
    fi
    (cd -- "$pasta" && setsid -w runuser -u "$ICLASS_USUARIO" -- env -i "${ambiente[@]}" "$pasta/node/node" "$pasta/$script" "$@") 9>&-
}

# iclass_ligar start|restart: liga (ou religa) o IClass. Antes, limpa a contagem de quedas
# do systemd: depois de 5 quedas seguidas em 10 min (StartLimitBurst da unidade), ele
# recusaria ligar até um reset-failed.
iclass_ligar() {
    local acao=$1
    systemctl reset-failed "$ICLASS_SERVICO" > /dev/null 2>&1 || true
    systemctl "$acao" "$ICLASS_SERVICO"
}

# O /api/health do IClass respondeu "ok" (e, se pedida, com esta versão)?
iclass_saude_ok() {
    local corpo=$1 esperada=${2:-}
    [[ $corpo =~ \"status\"[[:space:]]*:[[:space:]]*\"ok\" ]] || return 1
    [[ -z $esperada ]] && return 0
    [[ $corpo =~ \"version\"[[:space:]]*:[[:space:]]*\"([^\"]*)\" ]] || return 1
    [[ ${BASH_REMATCH[1]} == "$esperada" ]]
}

# Espera o IClass responder no /api/health (na porta do iclass.env, só no próprio servidor).
# Enquanto ele atualiza os dados (fases backup-atualizacao e migrando), espera mais.
# Devolve 0 quando respondeu ok, 1 quando passou do tempo.
iclass_esperar_saude() {
    local esperada=${1:-} porta corpo limite inicio fase='' fase_anterior=''
    porta=$(iclass_valor PORT 3000)
    local limite_normal=${ICLASS_SAUDE_LIMITE:-180}
    local limite_dados=${ICLASS_SAUDE_LIMITE_DADOS:-900}
    local intervalo=${ICLASS_SAUDE_INTERVALO:-2}
    limite=$limite_normal
    inicio=$SECONDS
    while :; do
        corpo=$(curl -sS --max-time 5 "http://127.0.0.1:${porta}/api/health" 2> /dev/null) || corpo=''
        if iclass_saude_ok "$corpo" "$esperada"; then
            return 0
        fi
        fase=''
        if [[ $corpo =~ \"phase\"[[:space:]]*:[[:space:]]*\"([a-z-]+)\" ]]; then
            fase=${BASH_REMATCH[1]}
        fi
        if [[ $fase == backup-atualizacao || $fase == migrando ]]; then
            limite=$limite_dados
        fi
        if [[ -n $fase && $fase != "$fase_anterior" ]]; then
            case $fase in
                backup-atualizacao) iclass_dizer '  O IClass está fazendo o backup antes de atualizar os dados...' ;;
                migrando) iclass_dizer '  O IClass está atualizando os dados para esta versão (pode demorar alguns minutos)...' ;;
                *) iclass_dizer "  O IClass está iniciando ($fase)..." ;;
            esac
            fase_anterior=$fase
        fi
        if (( SECONDS - inicio >= limite )); then
            return 1
        fi
        # O systemd desistiu (o IClass saiu com o código de configuração ou de banco
        # danificado): não adianta esperar mais.
        if systemctl is-failed --quiet "$ICLASS_SERVICO"; then
            return 1
        fi
        sleep "$intervalo"
    done
}

# Quantas provas estão em andamento agora, pela rota de controle do IClass (só no próprio
# servidor, com o token que ele grava ao ligar em dados/runtime/control.token). Vazio quando
# não deu para saber. A pasta de dados é do IClass (que fica na internet): o token é lido como
# o usuário iclass, e um link no lugar dele é recusado, para nunca levar o root a ler outro
# arquivo e mandar o conteúdo para o processo do IClass; e só vai no cabeçalho com a forma do
# token (64 algarismos hexadecimais). O cabeçalho vai por um arquivo (curl -H @arquivo),
# nunca na linha de comando.
iclass_provas_em_andamento() {
    local token_arquivo=$DADOS/runtime/control.token token='' cabecalho corpo porta
    [[ -f $token_arquivo && ! -L $token_arquivo ]] || return 0
    token=$(runuser -u "$ICLASS_USUARIO" -- cat -- "$token_arquivo" 2> /dev/null 9>&-) || return 0
    token=${token//[[:space:]]/}
    [[ $token =~ ^[0-9a-f]{64}$ ]] || return 0
    porta=$(iclass_valor PORT 3000)
    cabecalho=$(mktemp)
    chmod 0600 "$cabecalho"
    printf 'x-iclass-control: %s\n' "$token" > "$cabecalho"
    corpo=$(curl -sS --max-time 5 -H "@$cabecalho" "http://127.0.0.1:${porta}/api/system/control/status" 2> /dev/null) || corpo=''
    rm -f -- "$cabecalho"
    if [[ $corpo =~ \"provasEmAndamento\"[[:space:]]*:[[:space:]]*([0-9]+) ]]; then
        printf '%s' "${BASH_REMATCH[1]}"
    fi
}

# Copia de <origem> para <destino> só os arquivos que faltam: nunca troca um que existe (nem
# um link, mesmo quebrado). Roda como o usuário iclass (restaurar-do-drive.sh chama por
# runuser), porque <destino> fica na pasta de dados do IClass: um link que alguém plantou ali
# só leva aonde o próprio iclass já escreve. Uma cópia que falha (disco cheio, pasta que é um
# link quebrado) não para as outras. Imprime "<copiados> <falhas>".
iclass_copiar_o_que_falta() {
    local origem=$1 destino=$2 arquivo relativo alvo novos=0 falhas=0
    if ! mkdir -p -- "$destino"; then
        printf '0 1\n'
        return 0
    fi
    while IFS= read -r -d '' arquivo; do
        relativo=${arquivo#"$origem"/}
        alvo=$destino/$relativo
        if [[ -e $alvo || -L $alvo ]]; then
            continue
        fi
        if mkdir -p -- "${alvo%/*}" && cp --preserve=timestamps -- "$arquivo" "$alvo"; then
            novos=$((novos + 1))
        else
            falhas=$((falhas + 1))
        fi
    done < <(find "$origem" -type f -print0)
    printf '%s %s\n' "$novos" "$falhas"
}

# --- rclone (backup no Google Drive) ---------------------------------------------------

# Versão do rclone deste servidor (1.60.1), ou vazio quando não há rclone.
iclass_versao_rclone() {
    local linha='' versao=''
    command -v rclone > /dev/null || return 0
    # Saída inteira numa variável (um "| head" no meio cortaria o rclone com SIGPIPE).
    linha=$(rclone version 2> /dev/null) || linha=''
    linha=${linha%%$'\n'*}
    if [[ $linha =~ v([0-9]+\.[0-9]+(\.[0-9]+)?) ]]; then
        versao=${BASH_REMATCH[1]}
        [[ $versao =~ ^[0-9]+\.[0-9]+$ ]] && versao=$versao.0
    fi
    printf '%s' "$versao"
}

# O rclone deste servidor serve para o Google Drive (ICLASS_RCLONE_MINIMO ou mais novo)?
iclass_rclone_serve() {
    local versao
    versao=$(iclass_versao_rclone)
    [[ -n $versao && $(iclass_comparar_versoes "$versao" "$ICLASS_RCLONE_MINIMO") != -1 ]]
}

# rclone com a configuração do IClass, sempre como o usuário iclass-backup (dono da
# configuração: o token do Google, renovado pelo próprio rclone, continua legível por ele).
# Sem o descritor 9 (a trava do iclass_travar). O 8 (a trava da cópia para o Drive, no
# backup-drive.sh) vai junto de propósito: se o script parar no meio e o rclone continuar, a
# próxima cópia espera por ele em vez de copiar ao mesmo tempo.
iclass_rclone() {
    local -a comando=(rclone --config "$RCLONE_CONF" "$@")
    if [[ $SIMULAR == 1 || $EUID -eq 0 ]]; then
        runuser -u "$ICLASS_USUARIO_BACKUP" -- env "HOME=$DRIVE_DIR" "XDG_CACHE_HOME=$DRIVE_DIR/cache" "${comando[@]}" 9>&-
    else
        HOME=$DRIVE_DIR XDG_CACHE_HOME=$DRIVE_DIR/cache "${comando[@]}" 9>&-
    fi
}

# Filtro para a saída do rclone que vai para a tela ou para o journal: esconde o valor de
# token, segredo do cliente e senha em todos os jeitos que o rclone mostra:
#   - as linhas da configuração, "chave = valor" (rclone 1.60) ou "- chave: valor" e
#     "chave: valor" (outras versões);
#   - os pares "access_token": "..." e refresh_token=... de uma mensagem de erro;
#   - o pedido 'rclone authorize "drive" "<base64>"' do modo sem navegador, cujo base64 leva
#     o ID e a chave do cliente (aqui a autorização vai pelo túnel do SSH);
#   - e, onde quer que apareçam, os formatos conhecidos do Google: base64 de JSON ou JWT
#     (eyJ..., com todas as partes do JWT), chave de cliente (GOCSPX-...), token de acesso
#     (ya29....) e de renovação (1//...).
iclass_sem_segredos() {
    sed -u -E \
        -e 's/^([[:space:]]*(-[[:space:]]*)?"?(client_secret|token|password|password2)"?[[:space:]]*[:=]).*/\1 (guardado, não mostrado)/' \
        -e 's/("(access_token|refresh_token|client_secret|id_token)"[[:space:]]*:[[:space:]]*")[^"]*/\1(omitido)/g' \
        -e 's/\b((access_token|refresh_token|client_secret|id_token)=)[^&"[:space:]]+/\1(omitido)/g' \
        -e 's/(rclone[[:space:]]+authorize[[:space:]]+"?[A-Za-z0-9_-]+"?)[[:space:]].*/\1 (omitido: a autorização vai pelo túnel do SSH, docs\/SERVIDOR.md, passo 8)/' \
        -e 's/eyJ[A-Za-z0-9+\/_=-]{16,}(\.[A-Za-z0-9+\/_=-]*)*/(omitido)/g' \
        -e 's/GOCSPX-[A-Za-z0-9_-]+/(omitido)/g' \
        -e 's/ya29\.[A-Za-z0-9._-]+/(omitido)/g' \
        -e 's/\b1\/\/[A-Za-z0-9._-]{8,}/(omitido)/g'
}

# iclass_rclone com a saída de erro passando pelo filtro de segredos (a saída normal fica
# como está, para quem lê a lista). Devolve o código do rclone.
iclass_rclone_sem_segredos() {
    local codigo=0
    { iclass_rclone "$@" 2>&1 1>&3 3>&- | iclass_sem_segredos >&2; } 3>&1 || codigo=$?
    return "$codigo"
}

# O caminho é ele mesmo, sem nenhum link no meio (o que o rclone vai ler é o que o caminho
# diz, e não outra pasta para onde um link aponta)?
iclass_caminho_sem_link() {
    local caminho=$1 real
    real=$(realpath -e -- "$caminho" 2> /dev/null) || return 1
    [[ $real == "$caminho" ]]
}

# Desde quando a cópia para o Drive está pausada (data da pausa, em UTC); vazio sem pausa.
iclass_pausa_desde() {
    local epoca
    epoca=$(stat -c %Y -- "$PAUSA_DRIVE" 2> /dev/null) || return 0
    date -u -d "@$epoca" '+%d/%m/%Y %H:%M UTC'
}

# Aviso de que a cópia para o Drive está pausada (servidor novo esperando a restauração), com
# o jeito de tirar a pausa. Nada quando não está.
iclass_avisar_pausa() {
    [[ -f $PAUSA_DRIVE || -L $PAUSA_DRIVE ]] || return 0
    iclass_aviso "a cópia automática para o Google Drive está PAUSADA desde $(iclass_pausa_desde): nada deste servidor vai para o Drive. Ela volta sozinha quando o restaurar-do-drive.sh termina. Se você já pôs os dados de antes neste servidor de outro jeito (tela Sistema, pendrive ou backup do Windows), tire a pausa: sudo /opt/iclass/scripts/backup-drive.sh --retomar"
}

# A configuração do rclone tem o remoto cifrado do IClass?
iclass_drive_configurado() {
    [[ -f $RCLONE_CONF ]] && grep -q "^\[$ICLASS_REMOTO_CRIPTO\]" "$RCLONE_CONF"
}

# Carimbo do nome de um backup do IClass (<origem>[_<variante>]_<carimbo>.zip), para
# ordenar do mais antigo para o mais novo; vazio se o nome não for de backup.
iclass_carimbo_backup() {
    local nome=$1
    if [[ $nome =~ _([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{3}Z)\.zip$ ]]; then
        printf '%s' "${BASH_REMATCH[1]}"
    fi
}

# --- nomes que vêm de fora ---------------------------------------------------------------
#
# Os nomes da pasta dos backups (que é do IClass, que fica na internet) e os da pasta do Drive
# (que quem tem a senha da cifra pode encher) não são de confiança. Um nome assim nunca vai
# para um comando como opção e nunca vai cru para a tela: um caractere de controle no meio
# (ESC, ou o CSI de 8 bits) vira um comando do terminal de quem lê (apaga a linha, muda o
# título da janela, finge outra mensagem).

# Nome de backup que pode ir para um comando ou para a tela: só letras, números, ponto, hífen e
# sublinhado (nada que comece com "-"), terminado em .zip, com o carimbo do IClass.
readonly ICLASS_PADRAO_NOME_BACKUP='^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$'

iclass_nome_de_backup() {
    [[ $1 =~ $ICLASS_PADRAO_NOME_BACKUP && -n $(iclass_carimbo_backup "$1") ]]
}

# Um texto de fora para a tela: tudo o que não é letra sem acento, número, espaço, ponto,
# hífen ou sublinhado vira "?" (byte a byte: nada de caractere de controle, nem de sequência do
# terminal); no máximo <limite> caracteres (padrão 120), com "..." quando corta.
iclass_para_mostrar() {
    local texto=$1 limite=${2:-120}
    texto=$(printf '%s' "$texto" | LC_ALL=C tr -c 'A-Za-z0-9 ._-' '?'; printf x)
    texto=${texto%x}
    if (( ${#texto} > limite )); then
        texto="${texto:0:limite}..."
    fi
    printf '%s' "$texto"
}

# Vários nomes de fora para a tela, entre aspas e separados por vírgula (no máximo <limite>
# caracteres no total, padrão 300).
iclass_nomes_para_mostrar() {
    local limite=${1:-300} nome lista=''
    shift
    for nome in "$@"; do
        lista+=${lista:+, }\"$(iclass_para_mostrar "$nome" 80)\"
    done
    if (( ${#lista} > limite )); then
        lista="${lista:0:limite}..."
    fi
    printf '%s' "$lista"
}

# O backup mais novo de <pasta>, pelo carimbo do nome (nunca pela data do arquivo no disco),
# entre os nomes de backup do IClass que são arquivos de verdade (nada de link) e com o
# carimbo até amanhã (um backup "do futuro" foi plantado por alguém, ou o relógio está errado).
# Define BACKUP_MAIS_NOVO (vazio quando não há nenhum) e FORA_DO_PADRAO (os .zip que ficaram de
# fora, com o nome como está: para mostrar, iclass_nomes_para_mostrar).
iclass_backup_mais_novo() {
    local pasta=$1 caminho nome carimbo limite
    BACKUP_MAIS_NOVO=''
    FORA_DO_PADRAO=()
    limite=$(date -u -d '+1 day' +%Y-%m-%dT%H-%M-%S-999Z)
    for caminho in "$pasta"/*.zip; do
        [[ -e $caminho || -L $caminho ]] || continue
        nome=${caminho##*/}
        if ! iclass_nome_de_backup "$nome" || [[ -L $caminho || ! -f $caminho ]]; then
            FORA_DO_PADRAO+=("$nome")
            continue
        fi
        carimbo=$(iclass_carimbo_backup "$nome")
        if [[ ! $carimbo < $limite ]]; then
            FORA_DO_PADRAO+=("$nome")
            continue
        fi
        if [[ -z $BACKUP_MAIS_NOVO || $carimbo > $(iclass_carimbo_backup "$BACKUP_MAIS_NOVO") ]]; then
            BACKUP_MAIS_NOVO=$nome
        fi
    done
}

# Data legível de um carimbo (2026-12-06T21-30-00-000Z -> 06/12/2026 21:30 UTC).
iclass_data_do_carimbo() {
    local c=$1
    if [[ $c =~ ^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2})-([0-9]{2}) ]]; then
        printf '%s/%s/%s %s:%s UTC' "${BASH_REMATCH[3]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[1]}" "${BASH_REMATCH[4]}" "${BASH_REMATCH[5]}"
    fi
}
