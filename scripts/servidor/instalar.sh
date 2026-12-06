#!/usr/bin/env bash
# Instala o IClass num servidor Ubuntu alugado (fase 4, trilha N, N8a).
#
#   sudo bash instalar.sh --pacote IClass-<versão>-linux-x64.zip [--dominio iclass.escola.com.br]
#        [--email voce@escola.com.br] [--fuso America/Sao_Paulo] [--porta-ssh 22]
#
# Pode rodar de novo quantas vezes quiser: o que já está certo fica como está (usuários,
# pastas, configuração que você mudou, firewall). Para trocar de versão use o atualizar.sh,
# que faz o backup antes e volta sozinho se a versão nova não responder.
#
# O que ele faz (passo a passo no docs/SERVIDOR.md, detalhes no LEIAME.md desta pasta):
#  1. confere o sistema (Ubuntu 22.04 ou 24.04, 64 bits) e o pacote (nome e .sha256);
#  2. instala do Ubuntu: ufw, unattended-upgrades, unzip, curl, rclone e o Caddy (do Ubuntu
#     no 24.04; do repositório oficial do Caddy no 22.04, que não tem o Caddy);
#  3. acerta o fuso do servidor (o da escola);
#  4. cria os usuários de sistema iclass (roda o IClass) e iclass-backup (cópia para o
#     Google Drive), sem senha e sem shell;
#  5. cria as pastas com dono e permissão certos: /opt/iclass (programa, só leitura para o
#     IClass), /var/lib/iclass/{dados,conteudo,cursos-arquivados} (dados, só do IClass),
#     /var/lib/iclass/backup-drive e /etc/iclass (configuração);
#  6. instala o pacote em /opt/iclass/programa/<versão> e grava o versao-atual.txt;
#  7. grava /etc/iclass/iclass.env (do iclass.env.modelo; nunca por cima do que existe),
#     o Caddyfile (HTTPS automático, repasse para 127.0.0.1:3000), as unidades do systemd e
#     as atualizações automáticas de segurança;
#  8. firewall (ufw): só SSH (22), 80 e 443;
#  9. liga o IClass, o Caddy e a cópia para o Drive, e espera o IClass responder.
# Códigos de saída: 0 deu certo; 1 falhou (a mensagem diz o que fazer); 2 uso errado.
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

readonly MARCA_CADDYFILE='# IClass: gerado pelo instalar.sh'
readonly FUSO_PADRAO=America/Sao_Paulo
readonly CADDY_CHAVE_URL=https://dl.cloudsmith.io/public/caddy/stable/gpg.key
readonly CADDY_REPOSITORIO='https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main'

uso() {
    cat << 'FIM'
Uso: sudo bash instalar.sh --pacote IClass-<versão>-linux-x64.zip [opções]
  --pacote <arquivo>    o pacote do IClass para Linux (o .sha256 precisa estar ao lado)
  --dominio <nome>      o endereço do IClass na internet (ex.: iclass.escola.com.br)
  --email <e-mail>      para os avisos do certificado HTTPS (Let's Encrypt)
  --fuso <fuso>         fuso da escola (padrão: America/Sao_Paulo)
  --porta-ssh <número>  porta do SSH, se não for a 22 (a da sessão atual já entra sozinha)
  --ajuda               mostra esta ajuda
Sem --dominio e --email, o instalador pergunta (ou usa os da instalação anterior).
FIM
}

PACOTE_ARG=''
DOMINIO=''
EMAIL=''
FUSO=''
declare -a PORTAS_SSH=()

ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --pacote) PACOTE_ARG=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --pacote=*) PACOTE_ARG=${1#*=}; shift ;;
        --dominio) DOMINIO=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --dominio=*) DOMINIO=${1#*=}; shift ;;
        --email) EMAIL=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --email=*) EMAIL=${1#*=}; shift ;;
        --fuso) FUSO=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --fuso=*) FUSO=${1#*=}; shift ;;
        --porta-ssh) PORTAS_SSH+=("$(iclass_valor_da_opcao "$1" "${2:-}")"); shift 2 ;;
        --porta-ssh=*) PORTAS_SSH+=("${1#*=}"); shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) uso; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n\n' "$1" >&2; uso >&2; exit 2 ;;
    esac
done

iclass_preparar "${ARGUMENTOS[@]}"
iclass_exigir_falsos apt-get systemctl ufw caddy useradd groupadd usermod getent chown timedatectl runuser curl

# --- 1. sistema e pacote -----------------------------------------------------------------

conferir_sistema() {
    local arquivo=$RAIZ/etc/os-release id='' versao='' linha
    [[ -f $arquivo ]] || iclass_falhar 'Não achei /etc/os-release: este servidor não parece ser Ubuntu. Use Ubuntu 24.04 (ou 22.04).'
    while IFS= read -r linha || [[ -n $linha ]]; do
        case $linha in
            ID=*) id=${linha#ID=} ;;
            VERSION_ID=*) versao=${linha#VERSION_ID=} ;;
        esac
    done < "$arquivo"
    id=${id//\"/}
    versao=${versao//\"/}
    if [[ $id != ubuntu || ( $versao != 22.04 && $versao != 24.04 ) ]]; then
        iclass_falhar "Este servidor é ${id:-?} ${versao:-?}. O IClass instala no Ubuntu 24.04 (recomendado) ou 22.04: escolha um deles no provedor e rode de novo."
    fi
    UBUNTU_VERSAO=$versao
    local arquitetura
    arquitetura=$(uname -m)
    [[ $arquitetura == x86_64 ]] || iclass_falhar "Este servidor é $arquitetura; o pacote do IClass é para x86_64 (Intel/AMD 64 bits). Escolha um servidor x86_64 no provedor."
}

# --- 2. domínio, e-mail e fuso -----------------------------------------------------------

dominio_valido() {
    [[ $1 =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]
}

email_valido() {
    [[ $1 =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]
}

fuso_valido() {
    [[ $1 =~ ^[A-Za-z_]+(/[A-Za-z0-9_+-]+)*$ ]] || return 1
    # Fora da simulação, o fuso precisa existir neste Ubuntu.
    [[ $SIMULAR == 1 || -f /usr/share/zoneinfo/$1 ]]
}

# perguntar <variável> <pergunta>
perguntar() {
    local resposta=''
    if ! read -r -p "$2" resposta; then
        iclass_falhar 2 'Sem resposta para a pergunta. Rode de novo com --dominio e --email.'
    fi
    printf -v "$1" '%s' "$resposta"
}

decidir_endereco() {
    local anterior_url anterior_email anterior_fuso
    iclass_ler_env
    anterior_url=$(iclass_valor ICLASS_URL_PUBLICA)
    anterior_email=$(iclass_valor ICLASS_EMAIL_AVISOS)
    anterior_fuso=$(iclass_valor TZ)
    DOMINIO_ANTERIOR=${anterior_url#https://}
    if [[ -z $DOMINIO ]]; then
        if [[ -n $DOMINIO_ANTERIOR ]]; then DOMINIO=$DOMINIO_ANTERIOR
        else perguntar DOMINIO 'Endereço do IClass na internet (ex.: iclass.escola.com.br): '
        fi
    fi
    DOMINIO=${DOMINIO,,}
    DOMINIO=${DOMINIO#https://}
    DOMINIO=${DOMINIO#http://}
    DOMINIO=${DOMINIO%/}
    dominio_valido "$DOMINIO" || iclass_falhar 2 "\"$DOMINIO\" não é um endereço válido. Use só o nome, como iclass.escola.com.br (sem https:// e sem barra)."
    if [[ -z $EMAIL ]]; then
        if [[ -n $anterior_email ]]; then EMAIL=$anterior_email
        else perguntar EMAIL 'Seu e-mail (para os avisos do certificado HTTPS): '
        fi
    fi
    email_valido "$EMAIL" || iclass_falhar 2 "\"$EMAIL\" não parece um e-mail. Rode de novo com --email voce@exemplo.com.br."
    if [[ -z $FUSO ]]; then FUSO=${anterior_fuso:-$FUSO_PADRAO}; fi
    fuso_valido "$FUSO" || iclass_falhar 2 "Fuso desconhecido: $FUSO. Use, por exemplo, America/Sao_Paulo ou America/Manaus."
}

# --- 3. pacotes do sistema ---------------------------------------------------------------

apt_instalar() {
    DEBIAN_FRONTEND=noninteractive apt-get -y -q -o DPkg::Lock::Timeout=600 install --no-install-recommends "$@"
}

# Caddy do Ubuntu quando a versão tem (24.04: atualizações de segurança pelo próprio Ubuntu,
# sem chave nem repositório de fora); senão, o repositório oficial do Caddy (22.04). A
# justificativa está no LEIAME.md. ICLASS_CADDY_ORIGEM=ubuntu|oficial força uma das duas.
instalar_pacotes() {
    iclass_titulo 'Programas do sistema'
    CADDY_ORIGEM=${ICLASS_CADDY_ORIGEM:-}
    if [[ -z $CADDY_ORIGEM ]]; then
        if [[ $UBUNTU_VERSAO == 22.04 ]]; then CADDY_ORIGEM=oficial; else CADDY_ORIGEM=ubuntu; fi
    fi
    [[ $CADDY_ORIGEM == ubuntu || $CADDY_ORIGEM == oficial ]] || iclass_falhar 2 'ICLASS_CADDY_ORIGEM precisa ser ubuntu ou oficial.'
    DEBIAN_FRONTEND=noninteractive apt-get -q -o DPkg::Lock::Timeout=600 update
    apt_instalar ca-certificates curl gnupg unzip ufw unattended-upgrades rclone
    if [[ $CADDY_ORIGEM == oficial ]]; then
        iclass_exigir_falsos gpg
        local chave=$RAIZ/usr/share/keyrings/caddy-stable-archive-keyring.gpg
        local lista=$RAIZ/etc/apt/sources.list.d/caddy-stable.list
        if [[ ! -s $chave ]]; then
            mkdir -p -- "$(dirname -- "$chave")"
            curl -fsSL "$CADDY_CHAVE_URL" | gpg --dearmor --yes -o "$chave"
            chmod 0644 "$chave"
        fi
        if iclass_gravar_se_mudou "$lista" 0644 "deb [signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg] $CADDY_REPOSITORIO"$'\n'; then
            DEBIAN_FRONTEND=noninteractive apt-get -q -o DPkg::Lock::Timeout=600 update
        fi
    fi
    apt_instalar caddy
    iclass_dizer "Caddy: do repositório $([[ $CADDY_ORIGEM == ubuntu ]] && printf 'do Ubuntu' || printf 'oficial do Caddy')."
}

configurar_atualizacoes() {
    local origens=''
    if [[ $CADDY_ORIGEM == oficial ]]; then
        origens='Unattended-Upgrade::Origins-Pattern { "site=dl.cloudsmith.io"; };'$'\n'
    fi
    iclass_gravar_se_mudou "$APT_CONF_DIR/20auto-upgrades" 0644 \
'APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
' || true
    iclass_gravar_se_mudou "$APT_CONF_DIR/52iclass-atualizacoes" 0644 \
"// IClass (instalar.sh): atualizações automáticas de segurança do Ubuntu, todo dia.
// Quando uma atualização pede reinício (núcleo do sistema), o servidor reinicia sozinho às
// 03:30 e o IClass volta sozinho (systemd).
${origens}Unattended-Upgrade::Automatic-Reboot \"true\";
Unattended-Upgrade::Automatic-Reboot-Time \"03:30\";
" || true
}

# --- 4. usuários e pastas ----------------------------------------------------------------

criar_usuarios() {
    iclass_titulo 'Usuários de sistema'
    if ! getent group "$ICLASS_USUARIO" > /dev/null; then
        groupadd --system "$ICLASS_USUARIO"
    fi
    if getent passwd "$ICLASS_USUARIO" > /dev/null; then
        iclass_dizer "Usuário $ICLASS_USUARIO: já existe."
    else
        useradd --system --gid "$ICLASS_USUARIO" --home-dir /var/lib/iclass --no-create-home \
            --shell /usr/sbin/nologin --comment 'IClass' "$ICLASS_USUARIO"
        iclass_dizer "Usuário $ICLASS_USUARIO: criado (sem senha e sem shell)."
    fi
    if getent passwd "$ICLASS_USUARIO_BACKUP" > /dev/null; then
        iclass_dizer "Usuário $ICLASS_USUARIO_BACKUP: já existe."
    else
        useradd --system --user-group --home-dir /var/lib/iclass/backup-drive --no-create-home \
            --shell /usr/sbin/nologin --comment 'IClass: copia para o Google Drive' "$ICLASS_USUARIO_BACKUP"
        iclass_dizer "Usuário $ICLASS_USUARIO_BACKUP: criado (sem senha e sem shell)."
    fi
    # Lê os backups do IClass (grupo iclass), sem escrever nas pastas dele.
    usermod -a -G "$ICLASS_USUARIO" "$ICLASS_USUARIO_BACKUP"
}

criar_pastas() {
    iclass_titulo 'Pastas'
    iclass_pasta "$OPT_ICLASS" root root 0755
    iclass_pasta "$PROGRAMA" root root 0755
    iclass_pasta "$SCRIPTS_INSTALADOS" root root 0755
    iclass_pasta "$VARLIB" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
    iclass_pasta "$DADOS" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
    iclass_pasta "$CONTEUDO" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
    iclass_pasta "$ARQUIVADOS" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
    # setgid: o que o iclass-backup grava aqui (estado.json, conferencia.json) fica no grupo
    # iclass, e o IClass consegue ler a situação da cópia.
    iclass_pasta "$DRIVE_DIR" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO" 2750
    iclass_pasta "$DRIVE_DIR/cache" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO_BACKUP" 0700
    iclass_pasta "$ETC_ICLASS" root "$ICLASS_USUARIO" 0750
    iclass_pasta "$RCLONE_DIR" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO_BACKUP" 0700
    if [[ -f $RCLONE_CONF ]]; then
        chown "$ICLASS_USUARIO_BACKUP:$ICLASS_USUARIO_BACKUP" "$RCLONE_CONF"
        chmod 0600 "$RCLONE_CONF"
    fi
    iclass_dizer 'Programa em /opt/iclass (só leitura para o IClass); dados em /var/lib/iclass; configuração em /etc/iclass.'
}

# --- 5. programa --------------------------------------------------------------------------

instalar_programa() {
    iclass_titulo "IClass $PACOTE_VERSAO"
    local atual
    atual=$(iclass_ler_versao "$PONTEIRO")
    if [[ -n $atual && -x $PROGRAMA/$atual/node/node ]]; then
        iclass_dizer "A versão $atual já está instalada em $PROGRAMA/$atual."
        return 0
    fi
    iclass_extrair_pacote
    iclass_gravar_atomico "$PONTEIRO" 0644 < <(printf '%s\n' "$PACOTE_VERSAO")
    iclass_dizer "Instalado em $PROGRAMA/$PACOTE_VERSAO."
    ICLASS_MUDOU=1
}

# --- 6. configuração ---------------------------------------------------------------------

# Troca (ou acrescenta) uma linha CHAVE=valor no iclass.env, sem mexer no resto.
trocar_no_env() {
    local chave=$1 valor=$2 linha achou=0 novo=''
    while IFS= read -r linha || [[ -n $linha ]]; do
        if [[ $linha =~ ^[[:space:]]*${chave}= ]]; then
            novo+="$chave=$valor"$'\n'
            achou=1
        else
            novo+="$linha"$'\n'
        fi
    done < "$ENV_FILE"
    if [[ $achou == 0 ]]; then novo+="$chave=$valor"$'\n'; fi
    iclass_gravar_atomico "$ENV_FILE" 0640 < <(printf '%s' "$novo")
}

configurar_env() {
    iclass_titulo 'Configuração do IClass (/etc/iclass/iclass.env)'
    local mudou=1 modelo
    if [[ ! -f $ENV_FILE ]]; then
        modelo=$(cat -- "$AQUI/iclass.env.modelo")
        modelo=${modelo//@DOMINIO@/$DOMINIO}
        modelo=${modelo//@EMAIL@/$EMAIL}
        modelo=${modelo//@FUSO@/$FUSO}
        iclass_gravar_atomico "$ENV_FILE" 0640 < <(printf '%s\n' "$modelo")
        iclass_dizer 'Criada a partir do modelo.'
        mudou=0
    else
        iclass_ler_env
        if [[ $(iclass_valor ICLASS_URL_PUBLICA) != "https://$DOMINIO" ]]; then trocar_no_env ICLASS_URL_PUBLICA "https://$DOMINIO"; mudou=0; fi
        if [[ $(iclass_valor ICLASS_EMAIL_AVISOS) != "$EMAIL" ]]; then trocar_no_env ICLASS_EMAIL_AVISOS "$EMAIL"; mudou=0; fi
        if [[ $(iclass_valor TZ) != "$FUSO" ]]; then trocar_no_env TZ "$FUSO"; mudou=0; fi
        if [[ $mudou == 0 ]]; then iclass_dizer 'Atualizada (endereço, e-mail ou fuso); o resto ficou como estava.'
        else iclass_dizer 'Já existia: ficou como estava.'
        fi
    fi
    chown "root:$ICLASS_USUARIO" "$ENV_FILE"
    chmod 0640 "$ENV_FILE"
    iclass_ler_env
    if [[ -n $(iclass_valor TEST_MODE) ]]; then
        iclass_falhar "O $ENV_FILE tem TEST_MODE: no servidor o IClass não liga com ele. Apague essa linha e rode de novo."
    fi
    if [[ $mudou == 0 ]]; then ICLASS_MUDOU=1; fi
}

configurar_caddy() {
    iclass_titulo 'Caddy (HTTPS)'
    local caddyfile=$CADDY_DIR/Caddyfile conteudo porta
    porta=$(iclass_valor PORT 3000)
    conteudo=$(cat -- "$AQUI/Caddyfile.modelo")
    conteudo=${conteudo//@DOMINIO@/$DOMINIO}
    conteudo=${conteudo//@EMAIL@/$EMAIL}
    conteudo=${conteudo//@PORTA@/$porta}
    mkdir -p -- "$CADDY_DIR"
    # O Caddyfile de exemplo que vem com o Caddy (ou um seu) fica guardado uma vez.
    if [[ -f $caddyfile ]] && ! grep -qF "$MARCA_CADDYFILE" "$caddyfile" && [[ ! -e $caddyfile.antes-do-iclass ]]; then
        cp -p -- "$caddyfile" "$caddyfile.antes-do-iclass"
        iclass_dizer "O Caddyfile que já existia foi guardado em /etc/caddy/Caddyfile.antes-do-iclass."
    fi
    CADDY_MUDOU=0
    if iclass_gravar_se_mudou "$caddyfile" 0644 "$conteudo"$'\n'; then CADDY_MUDOU=1; fi
    caddy validate --config "$caddyfile" --adapter caddyfile > /dev/null \
        || iclass_falhar "O Caddyfile gerado não passou na conferência do Caddy (caddy validate). Nada mudou no site."
    iclass_dizer "https://$DOMINIO -> 127.0.0.1:$porta"
}

# --- 7. firewall --------------------------------------------------------------------------

configurar_firewall() {
    iclass_titulo 'Firewall (ufw)'
    local porta_sessao='' porta regra
    # A porta da sessão SSH de agora entra sempre: ligar o firewall nunca derruba você.
    if [[ -n ${SSH_CONNECTION:-} ]]; then
        read -r _ _ _ porta_sessao <<< "$SSH_CONNECTION"
    fi
    local -a portas=(22)
    if [[ $porta_sessao =~ ^[0-9]+$ ]]; then portas+=("$porta_sessao"); fi
    for porta in "${PORTAS_SSH[@]}"; do
        if [[ ! $porta =~ ^[0-9]+$ ]] || (( porta < 1 || porta > 65535 )); then
            iclass_falhar 2 "Porta SSH inválida: $porta."
        fi
        portas+=("$porta")
    done
    local -a esperadas=()
    mapfile -t portas < <(printf '%s\n' "${portas[@]}" | sort -un)
    ufw default deny incoming > /dev/null
    ufw default allow outgoing > /dev/null
    for porta in "${portas[@]}"; do
        ufw allow "$porta/tcp" > /dev/null
        esperadas+=("ufw allow $porta/tcp")
    done
    ufw allow 80/tcp > /dev/null
    ufw allow 443/tcp > /dev/null
    ufw allow 443/udp > /dev/null
    esperadas+=('ufw allow 80/tcp' 'ufw allow 443/tcp' 'ufw allow 443/udp')
    local situacao
    situacao=$(ufw status) || situacao=''
    if [[ $situacao =~ (^|$'\n')Status:\ active ]]; then
        iclass_dizer 'Firewall já estava ligado.'
    else
        ufw --force enable > /dev/null
        iclass_dizer 'Firewall ligado.'
    fi
    iclass_dizer "Abertas: SSH (${portas[*]}), 80 e 443. O resto fica fechado (inclusive a porta $(iclass_valor PORT 3000) do IClass)."
    local -a extras=()
    while IFS= read -r regra; do
        [[ $regra == ufw\ * ]] || continue
        local conhecida=0 esperada
        for esperada in "${esperadas[@]}"; do
            if [[ $regra == "$esperada" ]]; then conhecida=1; break; fi
        done
        if [[ $conhecida == 0 ]]; then extras+=("$regra"); fi
    done < <(ufw show added)
    if [[ ${#extras[@]} -gt 0 ]]; then
        iclass_aviso "o firewall tem regras que não são do IClass: ${extras[*]}. Se não souber de onde vieram, apague cada uma com: sudo ${extras[0]/ufw /ufw delete }"
    fi
}

# --- 8. serviços --------------------------------------------------------------------------

ligar_servicos() {
    iclass_titulo 'Ligando'
    systemctl daemon-reload
    systemctl enable "$ICLASS_SERVICO" caddy.service "$ICLASS_TIMER_DRIVE" > /dev/null
    if [[ $CADDY_MUDOU == 1 ]]; then systemctl reload-or-restart caddy.service
    else systemctl start caddy.service
    fi
    if [[ $ICLASS_MUDOU == 1 ]] && systemctl is-active --quiet "$ICLASS_SERVICO"; then
        iclass_ligar restart
    else
        iclass_ligar start
    fi
    systemctl start "$ICLASS_TIMER_DRIVE"
    local versao
    versao=$(iclass_ler_versao "$PONTEIRO")
    iclass_dizer "Esperando o IClass $versao responder..."
    if ! iclass_esperar_saude "$versao"; then
        iclass_falhar "A instalação terminou, mas o IClass não respondeu. Veja o motivo com: sudo journalctl -u iclass -n 60 (e o docs/SERVIDOR.md, \"Se o servidor cair\")."
    fi
    iclass_dizer "O IClass $versao está no ar."
}

conferir_dns() {
    local enderecos
    enderecos=$(getent ahostsv4 "$DOMINIO" 2> /dev/null | awk '{print $1}' | sort -u | tr '\n' ' ') || enderecos=''
    if [[ -z ${enderecos// /} ]]; then
        iclass_aviso "o endereço $DOMINIO ainda não aponta para nenhum servidor. Crie o registro A do domínio com o IP deste servidor (docs/SERVIDOR.md, passo 3): o Caddy tenta o certificado de novo sozinho."
    else
        iclass_dizer "O endereço $DOMINIO aponta para: ${enderecos% }. Confira se é o IP deste servidor."
    fi
}

# --- principal ----------------------------------------------------------------------------

conferir_sistema
iclass_conferir_pacote "$PACOTE_ARG"
VERSAO_ATUAL=$(iclass_ler_versao "$PONTEIRO")
if [[ -n $VERSAO_ATUAL && $VERSAO_ATUAL != "$PACOTE_VERSAO" ]]; then
    iclass_falhar "O IClass $VERSAO_ATUAL já está instalado aqui. Para passar para a $PACOTE_VERSAO, use: sudo /opt/iclass/scripts/atualizar.sh --pacote $PACOTE (ele faz o backup antes e volta sozinho se der errado)."
fi
decidir_endereco
iclass_dizer "Instalando o IClass $PACOTE_VERSAO em https://$DOMINIO (fuso $FUSO)."

instalar_pacotes
configurar_atualizacoes
timedatectl set-timezone "$FUSO"
criar_usuarios
criar_pastas
ICLASS_MUDOU=0
iclass_instalar_scripts "$AQUI"
if [[ $SCRIPTS_MUDARAM == 1 || $UNIDADES_MUDARAM == 1 ]]; then ICLASS_MUDOU=1; fi
instalar_programa
configurar_env
configurar_caddy
configurar_firewall
conferir_dns
ligar_servicos

iclass_titulo 'Pronto'
iclass_dizer "Endereço: https://$DOMINIO"
iclass_dizer 'Próximos passos (docs/SERVIDOR.md):'
iclass_dizer "  1. Abra https://$DOMINIO e faça o primeiro acesso."
if iclass_drive_configurado; then
    iclass_dizer '  2. O backup no Google Drive já está configurado.'
else
    iclass_dizer '  2. Ligue o backup no Google Drive: sudo /opt/iclass/scripts/configurar-drive.sh'
fi
