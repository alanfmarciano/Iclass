#!/usr/bin/env bash
# Instala o IClass num servidor Ubuntu alugado (fase 4, trilha N, N8a).
#
#   sudo bash instalar.sh --pacote IClass-<versão>-linux-x64.zip [--dominio iclass.escola.com.br]
#        [--email voce@escola.com.br] [--fuso America/Sao_Paulo] [--porta-ssh 22] [--forcar]
#
# Pode rodar de novo quantas vezes quiser: o que já está certo fica como está (usuários,
# pastas, configuração que você mudou, firewall). Para trocar de versão use o atualizar.sh,
# que faz o backup antes e volta sozinho se a versão nova não responder.
#
# O que ele faz (passo a passo no docs/SERVIDOR.md, detalhes no LEIAME.md desta pasta):
#  1. confere o sistema (Ubuntu 22.04 ou 24.04, 64 bits) e o pacote (nome e .sha256);
#  2. instala do Ubuntu: ufw, unattended-upgrades, unzip, curl, rclone e o Caddy (do Ubuntu
#     no 24.04, componente universe; do repositório oficial do Caddy no 22.04, que não tem o
#     Caddy, com a chave conferida pela impressão digital). No 22.04, o rclone vem do Ubuntu
#     24.04 (o do 22.04 é antigo demais para o Google Drive): só ele, com a mesma assinatura
#     do Ubuntu (LEIAME.md);
#  3. acerta o fuso do servidor (o da escola);
#  4. cria os usuários de sistema iclass (roda o IClass) e iclass-backup (cópia para o
#     Google Drive), sem senha e sem shell;
#  5. cria as pastas com dono e permissão certos: /opt/iclass (programa, só leitura para o
#     IClass), /var/lib/iclass/app/{dados,conteudo,cursos-arquivados} (dados, só do IClass),
#     /var/lib/iclass/backup-drive e /etc/iclass (configuração). Nas pastas dos usuários
#     iclass e iclass-backup, quem cria e acerta o modo é o próprio usuário (comum.sh);
#  6. instala o pacote em /opt/iclass/programa/<versão> e grava o versao-atual.txt;
#  7. grava /etc/iclass/iclass.env (do iclass.env.modelo; nunca por cima do que existe),
#     o Caddyfile (HTTPS automático, repasse para 127.0.0.1:3000), as unidades do systemd e
#     as atualizações automáticas de segurança;
#  8. firewall (ufw): só SSH (22 e a porta em que o SSH deste servidor escuta, lida com
#     sshd -T), 80 e 443;
#  9. liga o IClass, o Caddy e a cópia para o Drive, e espera o IClass responder.
# Uma instalação, atualização ou restauração por vez (trava em /run/iclass-admin). Se o pacote trouxer
# scripts/servidor/, estes scripts precisam ser os de dentro dele (um instalar.sh de um pacote
# mais antigo gravaria scripts e unidades antigos por cima): --forcar passa por cima.
# Códigos de saída: 0 deu certo; 1 falhou (a mensagem diz o que fazer); 2 uso errado.
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

readonly MARCA_CADDYFILE='# IClass: gerado pelo instalar.sh'
readonly FUSO_PADRAO=America/Sao_Paulo
readonly CADDY_CHAVE_URL=https://dl.cloudsmith.io/public/caddy/stable/gpg.key
# Impressão digital da chave "Caddy Web Server <contact@caddyserver.com>", a que assina o
# repositório oficial do Caddy (a subchave de assinatura dela é a ABA1F9B8875A6661). A chave
# baixada só vale se for esta: um servidor de download trocado não põe outra chave no apt.
readonly CADDY_CHAVE_DIGITAL=65760C51EDEA2017CEA2CA15155B6D79CA56EA34
readonly CADDY_REPOSITORIO='https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main'
# Só no Ubuntu 22.04: de onde vem o rclone (o do Ubuntu 24.04) e a regra do apt que deixa vir
# só ele.
readonly RCLONE_24_FONTES=etc/apt/sources.list.d/iclass-rclone-24-04.sources
readonly RCLONE_24_PRIORIDADE=etc/apt/preferences.d/iclass-rclone-24-04.pref

uso() {
    cat << 'FIM'
Uso: sudo bash instalar.sh --pacote IClass-<versão>-linux-x64.zip [opções]
  --pacote <arquivo>    o pacote do IClass para Linux (o .sha256 precisa estar ao lado)
  --dominio <nome>      o endereço do IClass na internet (ex.: iclass.escola.com.br)
  --email <e-mail>      para os avisos do certificado HTTPS (Let's Encrypt)
  --fuso <fuso>         fuso da escola (padrão: America/Sao_Paulo)
  --porta-ssh <número>  outra porta para o SSH no firewall (a do SSH deste servidor já
                        entra sozinha; use quando o instalador pedir)
  --forcar              instala estes scripts mesmo que não sejam os que vêm no pacote
  --ajuda               mostra esta ajuda
Sem --dominio e --email, o instalador pergunta (ou usa os da instalação anterior).
FIM
}

PACOTE_ARG=''
DOMINIO=''
EMAIL=''
FUSO=''
FORCAR=0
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
        --forcar) FORCAR=1; shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) uso; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n\n' "$1" >&2; uso >&2; exit 2 ;;
    esac
done

iclass_preparar "${ARGUMENTOS[@]}"
iclass_exigir_falsos apt-get systemctl ufw caddy useradd groupadd usermod getent chown timedatectl runuser curl sshd
iclass_travar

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
    if [[ $UBUNTU_VERSAO == 22.04 ]]; then
        iclass_dizer 'Ubuntu 22.04: o Caddy vem do repositório oficial do Caddy (com a chave conferida), e o rclone (que faz o backup no Google Drive) vem do Ubuntu 24.04, porque o do 22.04 é antigo demais para o Google Drive. Para um servidor novo, prefira o Ubuntu 24.04.'
    fi
}

# --- 2. domínio, e-mail e fuso -----------------------------------------------------------

# O nome do site, com as regras do IClass (publicHostProblem de backend/utils/serverMode.js):
# o que passa aqui o IClass aceita em ICLASS_URL_PUBLICA (senão ele recusaria ligar, com a
# saída 2, e o instalador só diria que ele não respondeu).
dominio_valido() {
    [[ $1 =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] && ((${#1} <= 253)) && ! dominio_interno "$1"
}

# Nome que só existe dentro de uma rede (o .local do mDNS, a rede de casa ou da empresa), que
# nunca existe (.invalid) ou que é o próprio servidor (*.localhost): ninguém chega por ele pela
# internet, e o Let's Encrypt não dá certificado.
dominio_interno() {
    [[ $1 =~ \.(local|localdomain|lan|internal|intranet|corp|home\.arpa|invalid|localhost)$ ]]
}

# Só os caracteres de um e-mail comum: o e-mail vai para o Caddyfile e para o iclass.env, e um
# "&", "{", aspas ou "$" ali mudaria o que está escrito (o "&" de um ${a//b/c} vira o texto
# trocado no bash do Ubuntu 24.04).
email_valido() {
    [[ $1 =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,63}$ ]]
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
    if dominio_interno "$DOMINIO"; then
        iclass_falhar 2 "\"$DOMINIO\" é um nome só de dentro de uma rede ou que não existe na internet (terminado em .local, .localdomain, .lan, .internal, .intranet, .corp, .home.arpa, .invalid ou .localhost): os alunos de casa não chegam por ele, e o certificado HTTPS não sai. Use o endereço do site na internet, como iclass.escola.com.br."
    fi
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
    DEBIAN_FRONTEND=noninteractive apt-get -y -q -o DPkg::Lock::Timeout=600 install --no-install-recommends "$@" \
        || iclass_falhar "Não deu para instalar do Ubuntu: $*. Confira a conexão do servidor com a internet (a mensagem do apt está acima) e rode de novo."
}

apt_atualizar_lista() {
    DEBIAN_FRONTEND=noninteractive apt-get -q -o DPkg::Lock::Timeout=600 update \
        || iclass_falhar 'Não deu para atualizar a lista de programas do Ubuntu (apt-get update). Confira a conexão do servidor com a internet (a mensagem do apt está acima) e rode de novo.'
}

# Ubuntu 22.04: o rclone do Ubuntu 24.04 (noble), porque o do 22.04 (1.53) é antigo demais para
# o Google Drive. Vem do arquivo oficial do Ubuntu, conferido pela mesma chave do resto do
# sistema (ubuntu-keyring), e só ele: a regra do apt dá ao rclone do 24.04 a prioridade 600 e
# ao resto do 24.04 a prioridade 100, abaixo da do 22.04 (500), então nenhum outro programa é
# trocado (nem pelo "apt upgrade" nem pelas atualizações automáticas, que só sobem para a
# versão que o apt escolhe). A prioridade 100, e não negativa, é de propósito: numa
# atualização do servidor para o 24.04 (do-release-upgrade), uma prioridade negativa para o
# 24.04 travaria o sistema inteiro; com 100, vale a versão mais nova, como sempre.
# No 24.04 (também depois de atualizar de um 22.04), estes dois arquivos saem.
preparar_rclone_do_24() {
    local fontes=$RAIZ/$RCLONE_24_FONTES prioridade=$RAIZ/$RCLONE_24_PRIORIDADE
    if [[ $UBUNTU_VERSAO != 22.04 ]]; then
        if [[ -e $fontes || -e $prioridade ]]; then
            rm -f -- "$fontes" "$prioridade"
            iclass_dizer 'O rclone do Ubuntu 24.04 vinha de uma regra do tempo do Ubuntu 22.04, que saiu (este servidor já é 24.04).'
        fi
        return 0
    fi
    iclass_gravar_se_mudou "$fontes" 0644 \
'# IClass (instalar.sh, só no Ubuntu 22.04): o rclone do Ubuntu 24.04, porque o do 22.04 é
# antigo demais para o Google Drive. Só o rclone vem daqui: veja
# /etc/apt/preferences.d/iclass-rclone-24-04.pref. Assinado pela mesma chave do Ubuntu.
Types: deb
URIs: http://archive.ubuntu.com/ubuntu
Suites: noble noble-updates noble-security
Components: universe
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
' || true
    iclass_gravar_se_mudou "$prioridade" 0644 \
'Explanation: IClass (instalar.sh, só no Ubuntu 22.04): do Ubuntu 24.04 vem só o rclone.
Package: rclone
Pin: release n=noble
Pin-Priority: 600

Explanation: IClass: o resto do 24.04 fica abaixo do 22.04 (500) e nada mais vem de lá.
Package: *
Pin: release n=noble
Pin-Priority: 100
' || true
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
    if [[ $CADDY_ORIGEM == ubuntu && $UBUNTU_VERSAO == 22.04 ]]; then
        iclass_falhar 2 'O Ubuntu 22.04 não tem o pacote do Caddy: tire o ICLASS_CADDY_ORIGEM=ubuntu (o padrão no 22.04 é o repositório oficial do Caddy).'
    fi
    preparar_rclone_do_24
    apt_atualizar_lista
    apt_instalar ca-certificates curl gnupg unzip ufw unattended-upgrades rclone
    if [[ $CADDY_ORIGEM == oficial ]]; then
        preparar_repositorio_do_caddy
    fi
    apt_instalar caddy
    if [[ $CADDY_ORIGEM == ubuntu ]]; then
        iclass_dizer 'Caddy: do repositório do Ubuntu (componente universe, mantido pela comunidade do Ubuntu; as correções de segurança chegam pelas atualizações automáticas).'
    else
        iclass_dizer 'Caddy: do repositório oficial do Caddy.'
    fi
    conferir_rclone_instalado
}

# Impressões digitais das chaves principais de um arquivo de chave (texto ou binário), uma
# por linha. Num GNUPGHOME provisório: nada entra no chaveiro do root.
digitais_da_chave() {
    local arquivo=$1 casa saida
    casa=$(mktemp -d)
    saida=$(GNUPGHOME=$casa gpg --batch --quiet --show-keys --with-colons -- "$arquivo" 2> /dev/null) || saida=''
    rm -rf -- "$casa"
    awk -F: '$1 == "pub" { principal = 1; next } $1 == "fpr" && principal { print $10 } { principal = 0 }' <<< "$saida"
}

# Repositório oficial do Caddy (Ubuntu 22.04): a chave só entra no apt se a impressão digital
# for a fixada aqui (CADDY_CHAVE_DIGITAL). Uma chave que já estava no lugar também é
# conferida a cada instalação; se não for a esperada, é baixada e conferida de novo.
preparar_repositorio_do_caddy() {
    iclass_exigir_falsos gpg
    local chave=$RAIZ/usr/share/keyrings/caddy-stable-archive-keyring.gpg
    local lista=$RAIZ/etc/apt/sources.list.d/caddy-stable.list
    local baixada digitais casa
    if [[ ! -s $chave || $(digitais_da_chave "$chave") != "$CADDY_CHAVE_DIGITAL" ]]; then
        baixada=$(mktemp)
        if ! curl -fsSL -o "$baixada" "$CADDY_CHAVE_URL"; then
            rm -f -- "$baixada"
            iclass_falhar "Não deu para baixar a chave do repositório do Caddy ($CADDY_CHAVE_URL). Confira a conexão do servidor e rode de novo. (No Ubuntu 24.04 o Caddy vem do próprio Ubuntu, sem essa chave.)"
        fi
        digitais=$(digitais_da_chave "$baixada")
        if [[ $digitais != "$CADDY_CHAVE_DIGITAL" ]]; then
            rm -f -- "$baixada"
            iclass_falhar "A chave baixada do repositório do Caddy não é a esperada (impressão digital ${digitais:-ilegível}; a certa é $CADDY_CHAVE_DIGITAL). Nada foi instalado do repositório do Caddy. Tente de novo mais tarde; se continuar, use um servidor com o Ubuntu 24.04, em que o Caddy vem do próprio Ubuntu."
        fi
        mkdir -p -- "$(dirname -- "$chave")"
        casa=$(mktemp -d)
        if ! GNUPGHOME=$casa gpg --batch --dearmor < "$baixada" | iclass_gravar_atomico "$chave" 0644; then
            rm -rf -- "$casa" "$baixada"
            iclass_falhar 'Não deu para gravar a chave do repositório do Caddy.'
        fi
        rm -rf -- "$casa" "$baixada"
        iclass_dizer "Chave do repositório do Caddy conferida ($CADDY_CHAVE_DIGITAL)."
    fi
    if iclass_gravar_se_mudou "$lista" 0644 "deb [signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg] $CADDY_REPOSITORIO"$'\n'; then
        apt_atualizar_lista
    fi
}

# O rclone que ficou instalado serve para o Google Drive? Sem ele, o backup no Drive não
# funciona: o fim da instalação avisa (RCLONE_SERVE=0) em vez de mandar ligar o backup.
conferir_rclone_instalado() {
    RCLONE_VERSAO=$(iclass_versao_rclone)
    if iclass_rclone_serve; then
        RCLONE_SERVE=1
        iclass_dizer "rclone $RCLONE_VERSAO (o backup no Google Drive)$([[ $UBUNTU_VERSAO == 22.04 ]] && printf ', do Ubuntu 24.04')."
    else
        RCLONE_SERVE=0
        iclass_aviso "o rclone instalado (${RCLONE_VERSAO:-nenhum}) é antigo demais para o Google Drive (precisa do ${ICLASS_RCLONE_MINIMO%.0} ou mais novo)."
    fi
}

configurar_atualizacoes() {
    local origens=''
    if [[ $CADDY_ORIGEM == oficial ]]; then
        origens+='Unattended-Upgrade::Origins-Pattern { "site=dl.cloudsmith.io"; };'$'\n'
    fi
    # No 22.04, as correções de segurança do rclone do 24.04 também entram sozinhas. Só o
    # rclone: as atualizações automáticas só sobem um programa para a versão que o apt
    # escolheu, e o apt só escolhe o 24.04 para o rclone (preparar_rclone_do_24).
    if [[ $UBUNTU_VERSAO == 22.04 ]]; then
        origens+='Unattended-Upgrade::Origins-Pattern { "origin=Ubuntu,archive=noble-security"; };'$'\n'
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
    # O que o atualizar.sh e o restaurar-do-drive.sh mostram (/var/log/iclass) não cresce para
    # sempre: um arquivo por mês, guardado por um ano. copytruncate: um script que esteja
    # rodando continua escrevendo no mesmo arquivo (tee -a).
    iclass_gravar_se_mudou "$LOGROTATE_DIR/iclass" 0644 \
'# IClass (instalar.sh): a saída do atualizar.sh e do restaurar-do-drive.sh.
/var/log/iclass/*.log {
	monthly
	rotate 12
	compress
	delaycompress
	missingok
	notifempty
	copytruncate
}
' || true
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
        useradd --system --gid "$ICLASS_USUARIO" --home-dir "$ICLASS_HOME" --no-create-home \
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

# As pastas de dados do jeito antigo (direto em /var/lib/iclass, de uma instalação de teste
# feita antes do app/) vão para /var/lib/iclass/app, com o IClass desligado. Nada é apagado;
# uma pasta que já existe em app/ não é trocada (o instalador avisa).
mover_pastas_antigas() {
    local nome antiga nova
    for nome in dados conteudo cursos-arquivados; do
        antiga=$VARLIB/$nome
        nova=$APP_DIR/$nome
        [[ -d $antiga && ! -L $antiga ]] || continue
        if [[ -e $nova || -L $nova ]]; then
            iclass_aviso "a pasta $antiga (do jeito antigo) ficou onde estava, porque $nova já existe. O IClass usa a de app/; confira as duas antes de apagar alguma."
            continue
        fi
        if systemctl is-active --quiet "$ICLASS_SERVICO"; then
            systemctl stop "$ICLASS_SERVICO"
        fi
        # rename: a pasta inteira, sem seguir link nenhum (no destino, um link no lugar seria
        # trocado, nunca seguido).
        mv -T -- "$antiga" "$nova"
        iclass_dizer "Pasta $antiga movida para $nova."
        ICLASS_MUDOU=1
    done
}

criar_pastas() {
    iclass_titulo 'Pastas'
    iclass_pasta "$OPT_ICLASS" root root 0755
    iclass_pasta "$PROGRAMA" root root 0755
    iclass_pasta "$SCRIPTS_INSTALADOS" root root 0755
    # /var/lib/iclass é do root: o IClass não renomeia nem troca nada aqui (nem a pasta da
    # cópia para o Drive). O grupo iclass só atravessa (o iclass-backup está nele).
    iclass_pasta "$VARLIB" root "$ICLASS_USUARIO" 0750
    # app/: a única pasta em que o IClass escreve (ReadWritePaths do iclass.service), com as
    # três pastas de dados juntas (o "Restaurar backup" da tela Sistema troca pastas nela).
    iclass_pasta "$APP_DIR" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
    mover_pastas_antigas
    iclass_pasta_do_usuario "$DADOS" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
    iclass_pasta_do_usuario "$CONTEUDO" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
    iclass_pasta_do_usuario "$ARQUIVADOS" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
    # setgid: o que o iclass-backup grava aqui (estado.json, conferencia.json) fica no grupo
    # iclass, e o IClass consegue ler a situação da cópia.
    iclass_pasta "$DRIVE_DIR" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO" 2750
    iclass_pasta_do_usuario "$DRIVE_DIR/cache" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO_BACKUP" 0700
    iclass_pasta "$ETC_ICLASS" root "$ICLASS_USUARIO" 0750
    iclass_pasta "$RCLONE_DIR" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO_BACKUP" 0700
    iclass_arquivo_do_usuario "$RCLONE_CONF" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO_BACKUP" 0600
    iclass_dizer 'Programa em /opt/iclass (só leitura para o IClass); dados em /var/lib/iclass/app; configuração em /etc/iclass.'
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

# Os scripts que estão rodando são os que vêm dentro do pacote? A partir do N8b o pacote leva
# scripts/servidor/; um instalar.sh de outro pacote (um mais antigo, por exemplo) gravaria os
# scripts e as unidades dele por cima dos que vêm com esta versão. Rodando de
# /opt/iclass/scripts, nada é copiado por cima (só as unidades, que são as de lá).
conferir_scripts_do_pacote() {
    [[ $AQUI != "$SCRIPTS_INSTALADOS" ]] || return 0
    local nome
    local -a no_pacote=() diferentes=()
    mapfile -t no_pacote < <(unzip -Z1 "$PACOTE" 2> /dev/null | sed -n 's#^scripts/servidor/\([^/][^/]*\)$#\1#p')
    [[ ${#no_pacote[@]} -gt 0 ]] || return 0
    for nome in "${no_pacote[@]}"; do
        if [[ ! -f $AQUI/$nome ]] || ! unzip -p "$PACOTE" "scripts/servidor/$nome" | cmp -s - "$AQUI/$nome"; then
            diferentes+=("$nome")
        fi
    done
    for nome in "${ICLASS_ARQUIVOS_SCRIPTS[@]}" "${ICLASS_ARQUIVOS_MODELOS[@]}"; do
        if ! printf '%s\n' "${no_pacote[@]}" | grep -qxF -- "$nome"; then diferentes+=("$nome"); fi
    done
    [[ ${#diferentes[@]} -gt 0 ]] || return 0
    if [[ $FORCAR == 1 ]]; then
        iclass_aviso "estes scripts não são os do pacote $PACOTE_VERSAO (diferem: ${diferentes[*]}); instalando assim mesmo (--forcar)."
        return 0
    fi
    iclass_falhar "Estes scripts ($AQUI) não são os que vêm dentro do pacote $PACOTE_VERSAO (diferem: ${diferentes[*]}). Instalados, eles gravariam scripts e unidades de outra versão por cima. Use o instalar.sh de dentro deste pacote (docs/SERVIDOR.md, passo 4) ou, se tiver certeza, rode de novo com --forcar. Nada foi mudado."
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
        modelo=${modelo//@DOMINIO@/"$DOMINIO"}
        modelo=${modelo//@EMAIL@/"$EMAIL"}
        modelo=${modelo//@FUSO@/"$FUSO"}
        iclass_gravar_atomico "$ENV_FILE" 0640 < <(printf '%s\n' "$modelo")
        iclass_dizer 'Criada a partir do modelo.'
        mudou=0
    else
        iclass_ler_env
        if [[ $(iclass_valor ICLASS_URL_PUBLICA) != "https://$DOMINIO" ]]; then trocar_no_env ICLASS_URL_PUBLICA "https://$DOMINIO"; mudou=0; fi
        if [[ $(iclass_valor ICLASS_EMAIL_AVISOS) != "$EMAIL" ]]; then trocar_no_env ICLASS_EMAIL_AVISOS "$EMAIL"; mudou=0; fi
        if [[ $(iclass_valor TZ) != "$FUSO" ]]; then trocar_no_env TZ "$FUSO"; mudou=0; fi
        # As pastas de dados são fixas: a unidade do systemd só deixa o IClass escrever nelas.
        local chave pasta
        for chave in ICLASS_DATA_DIR ICLASS_CONTENT_DIR ICLASS_ARCHIVE_DIR; do
            case $chave in
                ICLASS_DATA_DIR) pasta=/var/lib/iclass/app/dados ;;
                ICLASS_CONTENT_DIR) pasta=/var/lib/iclass/app/conteudo ;;
                ICLASS_ARCHIVE_DIR) pasta=/var/lib/iclass/app/cursos-arquivados ;;
            esac
            if [[ $(iclass_valor "$chave") != "$pasta" ]]; then trocar_no_env "$chave" "$pasta"; mudou=0; fi
        done
        if [[ $mudou == 0 ]]; then iclass_dizer 'Atualizada (endereço, e-mail, fuso ou pastas de dados); o resto ficou como estava.'
        else iclass_dizer 'Já existia: ficou como estava.'
        fi
    fi
    chown -h -- "root:$ICLASS_USUARIO" "$ENV_FILE"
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
    # A porta vai para o Caddyfile: só um número de porta (o normal é 3000).
    if [[ ! $porta =~ ^[0-9]{1,5}$ ]] || (( 10#$porta < 1 || 10#$porta > 65535 )); then
        iclass_falhar 2 "A porta do IClass no $ENV_FILE (PORT=$porta) não é um número de porta. Corrija para PORT=3000 (o normal) e rode de novo. Nada mudou no site."
    fi
    conteudo=$(cat -- "$AQUI/Caddyfile.modelo")
    conteudo=${conteudo//@DOMINIO@/"$DOMINIO"}
    conteudo=${conteudo//@EMAIL@/"$EMAIL"}
    conteudo=${conteudo//@PORTA@/"$porta"}
    mkdir -p -- "$CADDY_DIR"
    # O Caddyfile de exemplo que vem com o Caddy (ou um seu) fica guardado uma vez.
    if [[ -f $caddyfile ]] && ! grep -qF "$MARCA_CADDYFILE" "$caddyfile" && [[ ! -e $caddyfile.antes-do-iclass ]]; then
        cp -p -- "$caddyfile" "$caddyfile.antes-do-iclass"
        iclass_dizer "O Caddyfile que já existia foi guardado em /etc/caddy/Caddyfile.antes-do-iclass."
    fi
    # Conferido pelo Caddy ANTES de ir para o lugar: um Caddyfile que o Caddy recusa nunca
    # chega a /etc/caddy/Caddyfile (senão o Caddy não ligaria no próximo reinício).
    local novo=$caddyfile.iclass-novo
    iclass_gravar_atomico "$novo" 0644 < <(printf '%s\n' "$conteudo")
    if ! caddy validate --config "$novo" --adapter caddyfile > /dev/null; then
        rm -f -- "$novo"
        iclass_falhar "O Caddyfile gerado não passou na conferência do Caddy (caddy validate). Nada mudou no site."
    fi
    CADDY_MUDOU=0
    if [[ -f $caddyfile ]] && cmp -s -- "$novo" "$caddyfile"; then
        rm -f -- "$novo"
        chmod 0644 "$caddyfile"
    else
        mv -f -- "$novo" "$caddyfile"
        CADDY_MUDOU=1
    fi
    iclass_dizer "https://$DOMINIO -> 127.0.0.1:$porta"
}

# --- 7. firewall --------------------------------------------------------------------------

# A configuração do SSH deste servidor (sshd -T: a que vale, com os arquivos de
# /etc/ssh/sshd_config.d), em SSHD_CONFIG; vazio quando não deu para ler.
ler_sshd() {
    SSHD_CONFIG=''
    if command -v sshd > /dev/null; then
        SSHD_CONFIG=$(sshd -T 2> /dev/null) || SSHD_CONFIG=''
    fi
}

configurar_firewall() {
    iclass_titulo 'Firewall (ufw)'
    local porta_sessao='' porta regra situacao ativo=0 descobriu=0
    situacao=$(ufw status) || situacao=''
    if [[ $situacao =~ (^|$'\n')Status:\ active ]]; then ativo=1; fi
    local -a portas=(22)
    # As portas em que o SSH deste servidor escuta (sshd -T) entram sempre: ligar o firewall
    # nunca tranca você do lado de fora. O SSH_CONNECTION da sessão quase nunca chega aqui
    # (o sudo apaga), por isso não dá para contar só com ele.
    ler_sshd
    while IFS= read -r porta; do
        if [[ $porta =~ ^[0-9]+$ ]]; then portas+=("$porta"); descobriu=1; fi
    done < <(awk '$1 == "port" { print $2 }' <<< "$SSHD_CONFIG")
    if [[ -n ${SSH_CONNECTION:-} ]]; then
        read -r _ _ _ porta_sessao <<< "$SSH_CONNECTION"
        if [[ $porta_sessao =~ ^[0-9]+$ ]]; then portas+=("$porta_sessao"); descobriu=1; fi
    fi
    for porta in "${PORTAS_SSH[@]}"; do
        if [[ ! $porta =~ ^[0-9]+$ ]] || (( porta < 1 || porta > 65535 )); then
            iclass_falhar 2 "Porta SSH inválida: $porta."
        fi
        portas+=("$porta")
        descobriu=1
    done
    if [[ $descobriu == 0 && $ativo == 0 ]]; then
        iclass_falhar "Não deu para descobrir em que porta o SSH deste servidor escuta (sshd -T), então o firewall NÃO foi ligado, para não trancar você do lado de fora. Rode de novo dizendo a porta: com --porta-ssh 22 se você entra sem dizer a porta (ssh usuario@servidor), ou com a porta que você usa no ssh -p."
    fi
    local -a esperadas=()
    mapfile -t portas < <(printf '%s\n' "${portas[@]}" | sort -un)
    ufw default deny incoming > /dev/null
    ufw default allow outgoing > /dev/null
    # "limit": a mesma porta aberta, mas quem tenta entrar muitas vezes seguidas (6 em 30 s)
    # fica de fora por um tempo; atrasa quem tenta adivinhar a senha.
    for porta in "${portas[@]}"; do
        ufw limit "$porta/tcp" > /dev/null
        esperadas+=("ufw limit $porta/tcp")
    done
    ufw allow 80/tcp > /dev/null
    ufw allow 443/tcp > /dev/null
    ufw allow 443/udp > /dev/null
    esperadas+=('ufw allow 80/tcp' 'ufw allow 443/tcp' 'ufw allow 443/udp')
    if [[ $ativo == 1 ]]; then
        iclass_dizer 'Firewall já estava ligado.'
    else
        ufw --force enable > /dev/null
        iclass_dizer 'Firewall ligado.'
    fi
    iclass_dizer "Abertas: SSH (${portas[*]}), 80 e 443. O resto fica fechado (inclusive a porta $(iclass_valor PORT 3000) do IClass)."
    avisar_sshd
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

# O SSH fica aberto para a internet: avisa quando ele aceita entrar com senha ou entrar como
# root com senha. O instalador não muda o SSH sozinho (quem entra com senha ficaria trancado
# do lado de fora); o docs/SERVIDOR.md, "Proteger o SSH", mostra como, depois de conferir que
# a chave funciona.
avisar_sshd() {
    [[ -n $SSHD_CONFIG ]] || return 0
    local senha root
    senha=$(awk '$1 == "passwordauthentication" { print $2; exit }' <<< "$SSHD_CONFIG")
    root=$(awk '$1 == "permitrootlogin" { print $2; exit }' <<< "$SSHD_CONFIG")
    if [[ $senha == yes ]]; then
        AVISO_SSH=1
        iclass_aviso 'o SSH deste servidor aceita entrar com senha. Depois de conferir que você entra com a chave SSH, desligue a senha (docs/SERVIDOR.md, "Proteger o SSH"): quem tenta adivinhar senhas na internet fica de fora.'
    fi
    if [[ $root == yes ]]; then
        AVISO_SSH=1
        iclass_aviso 'o SSH deste servidor deixa entrar como root com senha. Veja docs/SERVIDOR.md, "Proteger o SSH".'
    fi
}

# --- 8. serviços --------------------------------------------------------------------------

ligar_servicos() {
    iclass_titulo 'Ligando'
    systemctl daemon-reload
    systemctl enable "$ICLASS_SERVICO" caddy.service "$ICLASS_TIMER_DRIVE" > /dev/null
    # restart, e não reload: o Caddyfile do IClass desliga a API de administração do Caddy
    # (admin off), que é o que o reload usa. O certificado fica guardado; o Caddy volta em 1 s.
    if [[ $CADDY_MUDOU == 1 ]]; then systemctl restart caddy.service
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
conferir_scripts_do_pacote
VERSAO_ATUAL=$(iclass_ler_versao "$PONTEIRO")
if [[ -n $VERSAO_ATUAL && $VERSAO_ATUAL != "$PACOTE_VERSAO" ]]; then
    iclass_falhar "O IClass $VERSAO_ATUAL já está instalado aqui. Para passar para a $PACOTE_VERSAO, use: sudo /opt/iclass/scripts/atualizar.sh --pacote $PACOTE (ele faz o backup antes e volta sozinho se der errado)."
fi
decidir_endereco
iclass_dizer "Instalando o IClass $PACOTE_VERSAO em https://$DOMINIO (fuso $FUSO)."

RCLONE_SERVE=0
RCLONE_VERSAO=''
AVISO_SSH=0
instalar_pacotes
configurar_atualizacoes
timedatectl set-timezone "$FUSO"
ICLASS_MUDOU=0
criar_usuarios
criar_pastas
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
if [[ $RCLONE_SERVE != 1 ]]; then
    iclass_aviso "o backup no Google Drive AINDA NÃO FUNCIONA neste servidor: o rclone instalado (${RCLONE_VERSAO:-nenhum}) é antigo demais para o Google Drive. Sem esse backup, os dados ficam só neste servidor. Confira se o servidor alcança archive.ubuntu.com e rode o instalador de novo (ele instala o rclone novo); se continuar, use um servidor com o Ubuntu 24.04."
elif iclass_drive_configurado; then
    iclass_dizer '  2. O backup no Google Drive já está configurado.'
    iclass_avisar_pausa
else
    iclass_dizer '  2. Ligue o backup no Google Drive: sudo /opt/iclass/scripts/configurar-drive.sh'
fi
if [[ $AVISO_SSH == 1 ]]; then
    iclass_dizer '  3. Proteja o SSH (o aviso acima): docs/SERVIDOR.md, "Proteger o SSH".'
fi
