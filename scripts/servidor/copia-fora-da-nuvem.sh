#!/usr/bin/env bash
# Cópia fora da nuvem, para o pendrive, todo mês (fase 4, trilha N, N8a; N8a ajuste 4).
#
#   sudo /opt/iclass/scripts/copia-fora-da-nuvem.sh [--cifrar] [--arquivo <nome.zip>] [--destino <arquivo>]
#
# Junta num arquivo só o backup mais recente do IClass (o ZIP e o .sha256 dele), os arquivos
# enviados (uploads) e os trabalhos dos alunos (entregas). Padrão: iclass-fora-da-nuvem.tgz na
# pasta de quem rodou o sudo (iclass-fora-da-nuvem.tgz.gpg com --cifrar). Depois é só levar o
# arquivo para o pendrive (docs/SERVIDOR.md, "Cópia fora da nuvem").
#
# --cifrar (recomendado): cifra a cópia com uma senha que a pessoa escolhe na hora (a "senha do
# pendrive", pedida duas vezes, sem aparecer na tela), pelo gpg (AES-256; o instalar.sh instala
# o gnupg). A senha nunca vai na linha de comando de nenhum processo (vai ao gpg por um cano,
# --passphrase-fd) e não fica guardada (pasta provisória do gpg, apagada no fim, sem guardar a
# senha). Sem --cifrar, a cópia sai aberta, e o script avisa no começo e no fim.
#
# A cópia de antes nunca é trocada por uma pela metade: a nova é montada num arquivo provisório
# ao lado do destino e só toma o lugar dele depois que o tar (e o gpg) terminam bem e a cópia
# abre de novo na conferência, com o backup dentro. Se o tar falha no meio (erro de leitura no
# disco, disco cheio) ou a pessoa aperta Ctrl+C, o provisório é apagado e a cópia de antes fica
# como estava. Um tar que termina com aviso (código 1: um arquivo mudou enquanto era lido, por
# exemplo um trabalho chegando agora) deixa a cópia inteira: ela vale, com o aviso.
#
# A pasta de dados é do IClass, que fica na internet: quem invadisse o IClass poderia plantar
# ali um arquivo com um nome que vira opção de um comando (um "tar" do root com o nome no
# meio rodaria o que esse nome mandasse), um backup falso "mais novo" ou um nome com
# caracteres que o terminal entende como comando. Por isso:
#   - o backup é escolhido pelo NOME (o carimbo de data e hora que o IClass põe nele), só entre
#     nomes de letras, números, ponto, hífen e sublinhado, e com o carimbo no passado; a data
#     do arquivo no disco não conta (nomes.sh, iclass_backup_mais_novo);
#   - o que fica de fora aparece na tela só com letras, números e "?" no lugar do resto;
#   - o backup escolhido é conferido antes de entrar na cópia: a soma .sha256 ao lado dele
#     (calculada aqui) e a conferência do próprio IClass (backup-cli verificar);
#   - quem lê a pasta de dados e monta o arquivo é o usuário iclass (o tar roda como ele, com os
#     nomes depois de "--"): um link plantado só leva ao que o próprio iclass já lê;
#   - o arquivo é gravado (e cifrado) por quem rodou o sudo, na pasta dele (o root não escreve
#     lá). A pasta do destino (e cada pasta acima dela) só pode ser mudada por quem rodou o sudo
#     ou pelo root (escrita do grupo ou dos outros só com o "sticky", como no /tmp): numa pasta
#     em que outro usuário escreve, ele trocaria o provisório por um link no meio da cópia, e a
#     gravação iria parar em outro arquivo. O caminho usado é o de verdade (sem link no meio).
# Uma instalação, atualização, restauração ou cópia por vez (a trava do atualizar.sh).
# Códigos de saída: 0 pronto (a cópia nova, conferida, está no lugar); 1 falhou ou foi
# interrompido antes da troca (a mensagem diz o que fazer; a cópia de antes fica como estava);
# 2 uso errado. Um Ctrl+C depois da troca não muda nada: só faltam as mensagens do fim.
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

readonly NOME_PADRAO=iclass-fora-da-nuvem.tgz
readonly SENHA_MINIMA=12

uso() {
    cat << 'FIM'
Uso: sudo /opt/iclass/scripts/copia-fora-da-nuvem.sh [opções]
  --cifrar                 cifra a cópia com uma senha sua, pedida na hora (recomendado)
  --arquivo <nome.zip>     usa este backup (padrão: o mais recente; os nomes estão em
                           /var/lib/iclass/app/dados/backups)
  --destino <arquivo>      onde gravar (padrão: iclass-fora-da-nuvem.tgz na sua pasta, ou
                           iclass-fora-da-nuvem.tgz.gpg com --cifrar)
  --ajuda                  mostra esta ajuda
FIM
}

ARQUIVO=''
DESTINO=''
CIFRAR=0
ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --cifrar) CIFRAR=1; shift ;;
        --arquivo) ARQUIVO=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --arquivo=*) ARQUIVO=${1#*=}; shift ;;
        --destino) DESTINO=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --destino=*) DESTINO=${1#*=}; shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) uso; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n\n' "$(iclass_para_mostrar "$1")" >&2; uso >&2; exit 2 ;;
    esac
done

iclass_preparar "${ARGUMENTOS[@]}"
iclass_exigir_falsos runuser getent
iclass_ler_env

# Quem rodou o sudo (dono do arquivo da cópia) e a pasta dele.
DONO=${SUDO_USER:-}
if [[ -z $DONO || $DONO == root ]]; then DONO=root; fi
[[ $DONO =~ ^[a-z_][a-z0-9_-]*$ ]] || iclass_falhar 2 "Usuário inesperado ($(iclass_para_mostrar "$DONO")). Rode com sudo, do seu usuário."
DESTINO_PADRAO=0
if [[ -z $DESTINO ]]; then
    DESTINO_PADRAO=1
    CASA=$(getent passwd "$DONO" | cut -d: -f6) || CASA=''
    [[ -n $CASA ]] || iclass_falhar "Não achei a pasta do usuário $DONO. Diga onde gravar com --destino /caminho/$NOME_PADRAO."
    DESTINO=$RAIZ$CASA/$NOME_PADRAO
    if [[ $CIFRAR == 1 ]]; then DESTINO=$DESTINO.gpg; fi
fi
[[ $DESTINO == /* ]] || iclass_falhar 2 "--destino precisa do caminho inteiro (começando com /)."
[[ -n ${DESTINO##*/} && ${DESTINO##*/} != . && ${DESTINO##*/} != .. ]] || iclass_falhar 2 '--destino precisa terminar com o nome do arquivo (por exemplo /home/alan/iclass-fora-da-nuvem.tgz).'

# A pasta <pasta> e todas acima dela só podem ser mudadas por quem rodou o sudo ou pelo root:
# dono um dos dois, e sem escrita do grupo nem dos outros (a não ser com o "sticky", em que
# ninguém mexe no que é dos outros, como o /tmp).
pasta_so_do_dono() {
    local pasta=$1 dono modo
    while :; do
        read -r dono modo < <(stat -c '%U %a' -- "$pasta") || return 1
        if [[ $dono != root && $dono != "$DONO" ]] && ! [[ $SIMULAR == 1 && $dono == "$(id -un)" ]]; then
            return 1
        fi
        if (( (8#$modo & 8#022) != 0 && (8#$modo & 8#1000) == 0 )); then
            return 1
        fi
        [[ $pasta != / ]] || return 0
        pasta=$(dirname -- "$pasta")
    done
}
PASTA_DESTINO=$(realpath -e -- "$(dirname -- "$DESTINO")" 2> /dev/null) || PASTA_DESTINO=''
if [[ -z $PASTA_DESTINO || ! -d $PASTA_DESTINO ]]; then
    iclass_falhar "Não achei a pasta de $DESTINO (ela existe?). Nada foi copiado."
fi
if ! pasta_so_do_dono "$PASTA_DESTINO"; then
    if [[ $DESTINO_PADRAO == 1 ]]; then
        iclass_falhar "A sua pasta ($PASTA_DESTINO) não serve para a cópia: outro usuário do servidor pode mudar o que há nela (ou numa pasta acima dela). Tire a escrita do grupo e dos outros com: sudo chmod go-w $PASTA_DESTINO e rode de novo (ou grave numa pasta só sua com --destino /caminho/$NOME_PADRAO). Nada foi copiado."
    fi
    iclass_falhar "A pasta $PASTA_DESTINO não serve para a cópia: outro usuário do servidor pode mudar o que há nela (ou numa pasta acima dela). Grave numa pasta só sua, por exemplo a padrão (rode sem o --destino). Nada foi copiado."
fi
DESTINO=$PASTA_DESTINO/${DESTINO##*/}
if [[ $CIFRAR == 1 ]]; then
    command -v gpg > /dev/null || iclass_falhar 'Falta o gpg, o programa que cifra a cópia. Instale com: sudo apt install gnupg (o instalar.sh já instala) e rode de novo.'
fi

VERSAO=$(iclass_ler_versao "$PONTEIRO")
[[ -n $VERSAO ]] || iclass_falhar 'O IClass não está instalado neste servidor (falta /opt/iclass/programa/versao-atual.txt).'
[[ -d $DADOS/backups && ! -L $DADOS/backups ]] || iclass_falhar "Não achei a pasta dos backups do IClass ($DADOS/backups). Confira se o IClass está ligado e se o backup automático está funcionando (tela Sistema)."

iclass_travar

# --- saída: nada pela metade ---------------------------------------------------------------

# O provisório (a cópia sendo montada) e a pasta provisória do gpg; vazios quando não há.
# TROCOU=1: a cópia nova, já conferida, tomou o lugar da de antes.
PROVISORIO=''
GPG_CASA=''
SENHA=''
TROCOU=0

ao_sair() {
    local codigo=$?
    trap - EXIT
    trap '' INT TERM HUP
    SENHA=''
    if [[ -n $PROVISORIO ]]; then
        iclass_como "$DONO" rm -f -- "$PROVISORIO" || true
    fi
    if [[ -n $GPG_CASA ]]; then
        iclass_como "$DONO" gpgconf --homedir "$GPG_CASA" --kill gpg-agent > /dev/null 2>&1 || true
        iclass_como "$DONO" rm -rf -- "$GPG_CASA" || true
    fi
    if [[ $TROCOU == 1 ]]; then
        # Depois da troca só faltam as mensagens: a cópia está pronta (código 0), mesmo que
        # elas não tenham chegado à tela.
        if [[ $codigo != 0 ]]; then
            printf '\nA cópia nova, já conferida, está em %s.\n' "$DESTINO" >&2 || true
            codigo=0
        fi
    elif iclass_foi_interrompido "$codigo"; then
        printf '\nInterrompido. Nada foi trocado: a cópia de antes (%s), se havia, ficou como estava.\n' "$DESTINO" >&2
        codigo=1
    fi
    exit "$codigo"
}
trap ao_sair EXIT
armar_sinais() {
    trap 'exit 130' INT
    trap 'exit 143' TERM
    trap 'exit 129' HUP
}
armar_sinais

# gpg como quem rodou o sudo, com a pasta provisória (GPG_CASA), sem guardar a senha
# (--no-symkey-cache) e lendo a senha pelo descritor 3, que quem chama liga a um cano.
gpg_do_dono() {
    iclass_como "$DONO" gpg --homedir "$GPG_CASA" --batch --quiet --yes --no-tty --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 "$@"
}

# A senha do pendrive, digitada duas vezes (sem aparecer na tela), em SENHA.
pedir_senha() {
    local primeira='' segunda=''
    iclass_titulo 'Senha do pendrive'
    iclass_dizer 'A cópia vai ser cifrada com uma senha que você escolhe agora: a "senha do pendrive".'
    iclass_dizer "Use pelo menos $SENHA_MINIMA caracteres (uma frase de 4 ou 5 palavras é fácil de lembrar e difícil de adivinhar)."
    iclass_dizer 'Anote no gerenciador de senhas e em papel, junto da senha da cifra do Drive. Sem ela, ninguém abre a cópia, nem você.'
    IFS= read -r -s -p 'Senha do pendrive (não aparece enquanto você digita): ' primeira || primeira=''
    printf '\n' >&2
    IFS= read -r -s -p 'Digite a mesma senha de novo: ' segunda || segunda=''
    printf '\n' >&2
    if (( ${#primeira} < SENHA_MINIMA )); then
        iclass_falhar "A senha do pendrive precisa de pelo menos $SENHA_MINIMA caracteres. Nada foi copiado; rode de novo."
    fi
    [[ $primeira == "$segunda" ]] || iclass_falhar 'As duas senhas digitadas não são iguais. Nada foi copiado; rode de novo.'
    SENHA=$primeira
}

# --- escolher o backup ---------------------------------------------------------------------

FORA_DO_PADRAO=()
if [[ -n $ARQUIVO ]]; then
    NOME=$(basename -- "$ARQUIVO")
    iclass_nome_de_backup "$NOME" \
        || iclass_falhar "\"$(iclass_para_mostrar "$NOME")\" não é um nome de backup do IClass (como automatico_dados_2026-12-06T03-00-00-000Z.zip)."
    [[ -f $DADOS/backups/$NOME && ! -L $DADOS/backups/$NOME ]] || iclass_falhar "O backup $NOME não está em $DADOS/backups."
else
    iclass_backup_mais_novo "$DADOS/backups"
    NOME=$BACKUP_MAIS_NOVO
    [[ -n $NOME ]] || iclass_falhar "Não há nenhum backup do IClass em $DADOS/backups. Faça um na tela Sistema (Backup) e rode de novo."
fi
if [[ ${#FORA_DO_PADRAO[@]} -gt 0 ]]; then
    iclass_aviso "${#FORA_DO_PADRAO[@]} arquivo(s) da pasta dos backups não são backups do IClass (nome fora do padrão, data no futuro ou link) e ficaram de fora: $(iclass_nomes_para_mostrar 300 "${FORA_DO_PADRAO[@]}"). O IClass nunca cria arquivos assim: se você não sabe de onde vieram, veja docs/SERVIDOR.md, \"Se o servidor foi invadido\"."
fi
CARIMBO=$(iclass_carimbo_backup "$NOME")
iclass_dizer "Backup escolhido: $NOME ($(iclass_data_do_carimbo "$CARIMBO"))."

if [[ $CIFRAR == 1 ]]; then
    pedir_senha
else
    iclass_aviso 'esta cópia NÃO vai ser cifrada (sem o --cifrar): quem pegar o pendrive lê os dados dos alunos. Para cifrar com uma senha sua, rode com --cifrar (docs/SERVIDOR.md, "Cópia fora da nuvem").'
fi

# --- conferir ------------------------------------------------------------------------------

iclass_titulo 'Conferindo o backup'
SOMA=$DADOS/backups/$NOME.sha256
TEM_SOMA=0
if [[ -f $SOMA && ! -L $SOMA ]]; then
    # Lidos e calculados como o iclass (a pasta é dele): o root não abre o que está nela.
    ESPERADO=$(iclass_como "$ICLASS_USUARIO" head -c 300 -- "$SOMA") || ESPERADO=''
    ESPERADO=${ESPERADO%%[[:space:]]*}
    ATUAL=$(iclass_como "$ICLASS_USUARIO" sha256sum -- "$DADOS/backups/$NOME") || ATUAL=''
    ATUAL=${ATUAL%% *}
    if [[ -z $ATUAL || ${ESPERADO,,} != "$ATUAL" ]]; then
        iclass_falhar "O backup $NOME não confere com a soma SHA-256 gravada junto (arquivo danificado ou trocado). Escolha outro com --arquivo <nome.zip> (os nomes estão em $DADOS/backups). Nada foi copiado."
    fi
    TEM_SOMA=1
    iclass_dizer 'Soma SHA-256: confere.'
else
    iclass_aviso 'este backup não tem a soma .sha256 ao lado; a conferência do IClass abaixo continua valendo.'
fi
# O resumo da conferência mostra textos de dentro do ZIP (o nome do computador, a versão), que
# um IClass invadido escolhe: sem caracteres de controle (nomes.sh).
if ! iclass_node "$VERSAO" backend/scripts/backup-cli.js verificar "$DADOS/backups/$NOME" 2>&1 | iclass_sem_controle; then
    iclass_falhar "A conferência do IClass recusou o backup $NOME (mensagem acima). Escolha outro com --arquivo <nome.zip>. Nada foi copiado."
fi

# --- juntar --------------------------------------------------------------------------------

iclass_titulo 'Juntando num arquivo só'
declare -a MEMBROS=("backups/$NOME")
if [[ $TEM_SOMA == 1 ]]; then MEMBROS+=("backups/$NOME.sha256"); fi
declare -a FALTARAM=()
for PASTA in uploads entregas; do
    if [[ -d $DADOS/$PASTA && ! -L $DADOS/$PASTA ]]; then
        MEMBROS+=("$PASTA")
    else
        FALTARAM+=("$PASTA")
    fi
done

# O provisório nasce ao lado do destino, criado por quem rodou o sudo (0600, na pasta dele).
PROVISORIO=$(iclass_como "$DONO" mktemp -- "$DESTINO.XXXXXX") || {
    PROVISORIO=''
    iclass_falhar "Não deu para gravar na pasta de $DESTINO (ela existe e é de $DONO?). Nada foi copiado."
}
if [[ $CIFRAR == 1 ]]; then
    GPG_CASA=$(iclass_como "$DONO" mktemp -d) || {
        GPG_CASA=''
        iclass_falhar 'Não deu para preparar o gpg (pasta provisória). Nada foi copiado.'
    }
fi

# O tar roda como o iclass (lê só o que o IClass lê), sem seguir links e sem sair do disco da
# pasta de dados; os nomes vão depois de "--" (nenhum vira opção). A saída vai por um cano para
# o gpg (com --cifrar) e para o provisório, gravado por quem rodou o sudo. Cada parte do cano é
# conferida (PIPESTATUS): o "cat" termina bem mesmo quando o tar morre no meio.
gravar_provisorio() {
    # shellcheck disable=SC2016 # o $1 é do bash de dentro
    iclass_como "$DONO" bash -c 'cat > "$1"' iclass-copia "$PROVISORIO"
}
set +e
if [[ $CIFRAR == 1 ]]; then
    iclass_como "$ICLASS_USUARIO" tar --create --gzip --file=- --one-file-system --directory="$DADOS" -- "${MEMBROS[@]}" \
        | gpg_do_dono --symmetric --cipher-algo AES256 --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 --compress-algo none --output - 3< <(printf '%s\n' "$SENHA") \
        | gravar_provisorio
else
    iclass_como "$ICLASS_USUARIO" tar --create --gzip --file=- --one-file-system --directory="$DADOS" -- "${MEMBROS[@]}" \
        | gravar_provisorio
fi
ESTADOS=("${PIPESTATUS[@]}")
set -e
CODIGO_TAR=${ESTADOS[0]}
for CODIGO in "${ESTADOS[@]:1}"; do
    if [[ $CODIGO != 0 ]]; then CODIGO_TAR=99; fi
done
if (( CODIGO_TAR > 1 )); then
    iclass_falhar "Não deu para montar a cópia (mensagem acima: erro de leitura no disco do servidor, ou falta de espaço onde ela é gravada). A cópia de antes ($DESTINO), se havia, ficou como estava. Resolva e rode de novo."
fi

# A cópia abre e tem o backup dentro? Lida de novo (e decifrada, com --cifrar) por quem rodou
# o sudo, antes de tomar o lugar da cópia de antes.
iclass_titulo 'Conferindo a cópia'
if [[ $CIFRAR == 1 ]]; then
    LISTA=$(gpg_do_dono --decrypt --output - -- "$PROVISORIO" 3< <(printf '%s\n' "$SENHA") | iclass_como "$DONO" tar --list --gzip --file=-) || LISTA=''
else
    LISTA=$(iclass_como "$DONO" tar --list --gzip --file="$PROVISORIO") || LISTA=''
fi
SENHA=''
if ! grep -qxF -- "backups/$NOME" <<< "$LISTA"; then
    iclass_falhar "A cópia montada não abriu na conferência (ou não tem o backup $NOME). A cópia de antes ($DESTINO), se havia, ficou como estava. Rode de novo; se repetir, veja o espaço livre com: df -h"
fi
iclass_dizer 'A cópia abre e tem o backup: confere.'
# A troca e o "já trocou" andam juntos, e daqui até o fim (só as mensagens) nenhum Ctrl+C, TERM
# ou conexão do SSH que cai para o script: a cópia nova, já conferida, entra no lugar e o script
# termina normal, em vez de dizer "nada foi trocado" com a cópia nova já no lugar.
trap '' INT TERM HUP
if iclass_como "$DONO" mv -f -T -- "$PROVISORIO" "$DESTINO"; then
    TROCOU=1
    PROVISORIO=''
fi
[[ $TROCOU == 1 ]] || iclass_falhar "Não deu para pôr a cópia no lugar de $DESTINO. A cópia de antes, se havia, ficou como estava."

TAMANHO=$(stat -c %s -- "$DESTINO" 2> /dev/null) || TAMANHO=0
if (( TAMANHO >= 1048576 )); then TAMANHO_TEXTO="$(( (TAMANHO + 524288) / 1048576 )) MB"
else TAMANHO_TEXTO="$(( (TAMANHO + 512) / 1024 )) KB"
fi

iclass_titulo 'Pronto'
if [[ $CIFRAR == 1 ]]; then
    iclass_dizer "Cópia cifrada gravada em $DESTINO ($TAMANHO_TEXTO): o backup $NOME, os arquivos enviados e os trabalhos dos alunos."
else
    iclass_dizer "Cópia gravada em $DESTINO ($TAMANHO_TEXTO): o backup $NOME, os arquivos enviados e os trabalhos dos alunos."
fi
if [[ ${#FALTARAM[@]} -gt 0 ]]; then
    iclass_dizer "(Sem ${FALTARAM[*]}: a pasta ainda não existe neste servidor.)"
fi
if [[ $CODIGO_TAR == 1 ]]; then
    iclass_aviso 'um ou mais arquivos mudaram enquanto eram copiados (mensagem do tar acima; por exemplo, um trabalho chegando agora). A cópia está inteira e conferida, mas esses arquivos podem ter ficado no meio da mudança. Se puder, rode de novo fora do horário de aula.'
fi
iclass_dizer 'Agora leve para o pendrive (docs/SERVIDOR.md, "Cópia fora da nuvem", item 2) e apague a cópia daqui.'
if [[ $CIFRAR == 1 ]]; then
    iclass_dizer 'Para abrir a cópia, é preciso a senha do pendrive (docs/SERVIDOR.md, "Para usar a cópia do pendrive").'
else
    iclass_dizer ''
    iclass_dizer 'ATENÇÃO: esta cópia NÃO é cifrada. Ela tem os dados dos alunos (cadastro, notas e trabalhos): quem pegar o pendrive lê tudo.'
    iclass_dizer 'Guarde o pendrive trancado, ou faça a cópia cifrada, com uma senha sua: sudo /opt/iclass/scripts/copia-fora-da-nuvem.sh --cifrar'
fi
