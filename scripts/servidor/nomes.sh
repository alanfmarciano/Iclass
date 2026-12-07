# shellcheck shell=bash
# shellcheck disable=SC2034 # BACKUP_MAIS_NOVO e FORA_DO_PADRAO são lidos por quem chama
# Nomes de backup e textos que vêm de fora (para a tela e o journal), para os scripts do
# servidor do IClass (fase 4, trilha N, N8a ajuste 4). O comum.sh carrega este arquivo (que
# fica ao lado dele); ele não roda sozinho. Separado do comum.sh para os dois ficarem abaixo
# de 800 linhas.
#
# Os nomes da pasta dos backups (que é do IClass, que fica na internet), os da pasta do Drive
# (que quem tem a senha da cifra pode encher) e as mensagens de erro do rclone (que repetem os
# nomes dos arquivos enviados ao IClass) não são de confiança. Um nome assim nunca vai para um
# comando como opção e nunca vai cru para a tela: um caractere de controle no meio (ESC, ou o
# CSI de 8 bits) vira um comando do terminal de quem lê (apaga a linha, muda o título da janela,
# finge outra mensagem).

# Carimbo do nome de um backup do IClass (<origem>[_<variante>]_<carimbo>.zip), para
# ordenar do mais antigo para o mais novo; vazio se o nome não for de backup.
readonly ICLASS_PADRAO_CARIMBO='_([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{3}Z)\.zip$'
iclass_carimbo_backup() {
    local nome=$1
    if [[ $nome =~ $ICLASS_PADRAO_CARIMBO ]]; then
        printf '%s' "${BASH_REMATCH[1]}"
    fi
}

# Nome de backup que pode ir para um comando ou para a tela: só letras, números, ponto, hífen e
# sublinhado (nada que comece com "-"), terminado em .zip, com o carimbo do IClass. Sem chamar
# outro processo: a pasta pode ter milhares de nomes plantados.
readonly ICLASS_PADRAO_NOME_BACKUP='^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$'

iclass_nome_de_backup() {
    [[ $1 =~ $ICLASS_PADRAO_NOME_BACKUP && $1 =~ $ICLASS_PADRAO_CARIMBO ]]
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
# caracteres no total, padrão 300). Para no limite: com milhares de nomes plantados, o resto
# nem é olhado.
iclass_nomes_para_mostrar() {
    local limite=${1:-300} nome lista=''
    shift
    for nome in "$@"; do
        lista+=${lista:+, }\"$(iclass_para_mostrar "$nome" 80)\"
        (( ${#lista} <= limite )) || break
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
    local pasta=$1 caminho nome carimbo limite mais_novo=''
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
        # O carimbo, do teste do nome logo acima (sem outro processo).
        carimbo=${BASH_REMATCH[1]}
        if [[ ! $carimbo < $limite ]]; then
            FORA_DO_PADRAO+=("$nome")
            continue
        fi
        if [[ -z $BACKUP_MAIS_NOVO || $carimbo > $mais_novo ]]; then
            BACKUP_MAIS_NOVO=$nome
            mais_novo=$carimbo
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

# Texto de fora (uma mensagem do rclone, linha a linha, pela entrada) para a tela: os
# caracteres de controle viram "?" (C0 menos a tabulação, DEL e o C1 em UTF-8, como o CSI de 8
# bits c2 9b); acentos e o resto do texto ficam. Linha a linha e sem esperar o fim (-u): a
# autorização do Google mostra o link enquanto o rclone espera.
iclass_sem_controle() {
    LC_ALL=C sed -u -e 's/[\x01-\x08\x0b-\x1f\x7f]/?/g' -e 's/\xc2[\x80-\x9f]/?/g'
}

# O mesmo filtro para a saída de um passo do IClass que não pode ser cortado no meio (a
# restauração do banco), sem Ctrl+C, TERM nem a conexão do SSH que cai (como o tee do
# registro): parado, o filtro fecharia o cano, e o passo (que roda numa sessão à parte e não
# recebe o Ctrl+C) morreria ao escrever nele. Por um processo à parte, para o passo continuar
# no script (e o código de saída dele valer):
#   iclass_node ... > >(iclass_sem_controle_sem_sinais 9>&-) 2>&1; wait $!
iclass_sem_controle_sem_sinais() (
    trap '' INT TERM HUP
    iclass_sem_controle
)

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
        -e 's/\b1\/\/[A-Za-z0-9._-]{8,}/(omitido)/g' \
        | iclass_sem_controle
}
