#!/usr/bin/env bash
# Cópia fora da nuvem, para o pendrive, todo mês (fase 4, trilha N, N8a).
#
#   sudo /opt/iclass/scripts/copia-fora-da-nuvem.sh [--arquivo <nome.zip>] [--destino <arquivo.tgz>]
#
# Junta num arquivo só (padrão: iclass-fora-da-nuvem.tgz na pasta de quem rodou o sudo) o
# backup mais recente do IClass (o ZIP e o .sha256 dele), os arquivos enviados (uploads) e os
# trabalhos dos alunos (entregas). Depois é só levar o arquivo para o pendrive
# (docs/SERVIDOR.md, "Cópia fora da nuvem").
#
# A pasta de dados é do IClass, que fica na internet: quem invadisse o IClass poderia plantar
# ali um arquivo com um nome que vira opção de um comando (um "tar" do root com o nome no
# meio rodaria o que esse nome mandasse) ou um backup falso "mais novo". Por isso:
#   - o backup é escolhido pelo NOME (o carimbo de data e hora que o IClass põe nele), só entre
#     nomes de letras, números, ponto, hífen e sublinhado, e com o carimbo no passado; a data
#     do arquivo no disco não conta;
#   - o backup escolhido é conferido antes de entrar na cópia: a soma .sha256 ao lado dele
#     (calculada aqui) e a conferência do próprio IClass (backup-cli verificar);
#   - quem lê a pasta de dados e monta o arquivo é o usuário iclass (o tar roda como ele, com os
#     nomes depois de "--"): um link plantado só leva ao que o próprio iclass já lê;
#   - o arquivo é gravado por quem rodou o sudo, na pasta dele (o root não escreve lá).
# Uma instalação, atualização, restauração ou cópia por vez (a trava do atualizar.sh).
# Códigos de saída: 0 pronto; 1 falhou (a mensagem diz o que fazer); 2 uso errado.
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

readonly NOME_PADRAO=iclass-fora-da-nuvem.tgz

uso() {
    cat << 'FIM'
Uso: sudo /opt/iclass/scripts/copia-fora-da-nuvem.sh [opções]
  --arquivo <nome.zip>     usa este backup (padrão: o mais recente; os nomes estão em
                           /var/lib/iclass/app/dados/backups)
  --destino <arquivo.tgz>  onde gravar (padrão: iclass-fora-da-nuvem.tgz na sua pasta)
  --ajuda                  mostra esta ajuda
FIM
}

ARQUIVO=''
DESTINO=''
ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --arquivo) ARQUIVO=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --arquivo=*) ARQUIVO=${1#*=}; shift ;;
        --destino) DESTINO=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --destino=*) DESTINO=${1#*=}; shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) uso; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n\n' "$1" >&2; uso >&2; exit 2 ;;
    esac
done

iclass_preparar "${ARGUMENTOS[@]}"
iclass_exigir_falsos runuser getent
iclass_ler_env

# Nome de backup que pode entrar num comando: só letras, números, ponto, hífen e sublinhado
# (nada que comece com "-"), terminado em .zip.
readonly PADRAO_NOME='^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$'

# Quem rodou o sudo (dono do arquivo da cópia) e a pasta dele.
DONO=${SUDO_USER:-}
if [[ -z $DONO || $DONO == root ]]; then DONO=root; fi
[[ $DONO =~ ^[a-z_][a-z0-9_-]*$ ]] || iclass_falhar 2 "Usuário inesperado ($DONO). Rode com sudo, do seu usuário."
if [[ -z $DESTINO ]]; then
    CASA=$(getent passwd "$DONO" | cut -d: -f6) || CASA=''
    [[ -n $CASA ]] || iclass_falhar "Não achei a pasta do usuário $DONO. Diga onde gravar com --destino /caminho/$NOME_PADRAO."
    DESTINO=$RAIZ$CASA/$NOME_PADRAO
fi
[[ $DESTINO == /* ]] || iclass_falhar 2 "--destino precisa do caminho inteiro (começando com /)."

VERSAO=$(iclass_ler_versao "$PONTEIRO")
[[ -n $VERSAO ]] || iclass_falhar 'O IClass não está instalado neste servidor (falta /opt/iclass/programa/versao-atual.txt).'
[[ -d $DADOS/backups && ! -L $DADOS/backups ]] || iclass_falhar "Não achei a pasta dos backups do IClass ($DADOS/backups). Confira se o IClass está ligado e se o backup automático está funcionando (tela Sistema)."

iclass_travar

# --- escolher o backup ---------------------------------------------------------------------

# O carimbo mais novo que vale: até agora (com um dia de folga para o relógio). Um backup "do
# futuro" foi plantado por alguém (ou o relógio do servidor está errado): não entra.
LIMITE=$(date -u -d '+1 day' +%Y-%m-%dT%H-%M-%S-999Z)
NOME=''
declare -a FORA_DO_PADRAO=()
if [[ -n $ARQUIVO ]]; then
    NOME=$(basename -- "$ARQUIVO")
    [[ $NOME =~ $PADRAO_NOME && -n $(iclass_carimbo_backup "$NOME") ]] \
        || iclass_falhar "\"$NOME\" não é um nome de backup do IClass (como automatico_dados_2026-12-06T03-00-00-000Z.zip)."
    [[ -f $DADOS/backups/$NOME && ! -L $DADOS/backups/$NOME ]] || iclass_falhar "O backup $NOME não está em $DADOS/backups."
else
    for CAMINHO in "$DADOS"/backups/*.zip; do
        [[ -e $CAMINHO || -L $CAMINHO ]] || continue
        CANDIDATO=${CAMINHO##*/}
        CARIMBO=$(iclass_carimbo_backup "$CANDIDATO")
        if [[ ! $CANDIDATO =~ $PADRAO_NOME || -z $CARIMBO || -L $CAMINHO || ! -f $CAMINHO || ! $CARIMBO < $LIMITE ]]; then
            FORA_DO_PADRAO+=("$CANDIDATO")
            continue
        fi
        if [[ -z $NOME || $CARIMBO > $(iclass_carimbo_backup "$NOME") ]]; then NOME=$CANDIDATO; fi
    done
    [[ -n $NOME ]] || iclass_falhar "Não há nenhum backup do IClass em $DADOS/backups. Faça um na tela Sistema (Backup) e rode de novo."
fi
if [[ ${#FORA_DO_PADRAO[@]} -gt 0 ]]; then
    # O nome vai entre aspas e sem caracteres de controle (só para mostrar).
    iclass_aviso "${#FORA_DO_PADRAO[@]} arquivo(s) da pasta dos backups não são backups do IClass (nome fora do padrão, data no futuro ou link) e ficaram de fora: $(printf '%s' "${FORA_DO_PADRAO[*]}" | LC_ALL=C tr -d '\000-\037' | cut -c1-300). O IClass nunca cria arquivos assim: se você não sabe de onde vieram, veja docs/SERVIDOR.md, \"Se o servidor foi invadido\"."
fi
CARIMBO=$(iclass_carimbo_backup "$NOME")
iclass_dizer "Backup escolhido: $NOME ($(iclass_data_do_carimbo "$CARIMBO"))."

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
if ! iclass_node "$VERSAO" backend/scripts/backup-cli.js verificar "$DADOS/backups/$NOME"; then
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
# O tar roda como o iclass (lê só o que o IClass lê), sem seguir links e sem sair do disco da
# pasta de dados; os nomes vão depois de "--" (nenhum vira opção). A saída vai por um cano
# para o arquivo, gravado por quem rodou o sudo.
# shellcheck disable=SC2016 # o $1 é do bash de dentro
if ! iclass_como "$ICLASS_USUARIO" tar --create --gzip --file=- --one-file-system --directory="$DADOS" -- "${MEMBROS[@]}" \
        | iclass_como "$DONO" bash -c 'set -eu; umask 0077; t=$(mktemp "$1.XXXXXX"); if cat > "$t" && mv -f -- "$t" "$1"; then exit 0; fi; rm -f -- "$t"; exit 1' iclass-copia "$DESTINO"; then
    iclass_falhar "Não deu para gravar a cópia em $DESTINO (mensagem acima; disco cheio?). Nada foi copiado."
fi
TAMANHO=$(stat -c %s -- "$DESTINO" 2> /dev/null) || TAMANHO=0
if (( TAMANHO >= 1048576 )); then TAMANHO_TEXTO="$(( (TAMANHO + 524288) / 1048576 )) MB"
else TAMANHO_TEXTO="$(( (TAMANHO + 512) / 1024 )) KB"
fi

iclass_titulo 'Pronto'
iclass_dizer "Cópia gravada em $DESTINO ($TAMANHO_TEXTO): o backup $NOME, os arquivos enviados e os trabalhos dos alunos."
if [[ ${#FALTARAM[@]} -gt 0 ]]; then
    iclass_dizer "(Sem ${FALTARAM[*]}: a pasta ainda não existe neste servidor.)"
fi
iclass_dizer 'Agora leve para o pendrive (docs/SERVIDOR.md, "Cópia fora da nuvem", item 2) e apague a cópia daqui.'
iclass_dizer 'Ela NÃO é cifrada: tem os dados dos alunos.'
