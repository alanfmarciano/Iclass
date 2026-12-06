#!/usr/bin/env bash
# Restaura o IClass a partir do backup cifrado no Google Drive (fase 4, trilha N, N8a).
#
#   sudo /opt/iclass/scripts/restaurar-do-drive.sh --listar
#   sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-conferir [--ultimo | --arquivo <nome.zip>]
#   sudo /opt/iclass/scripts/restaurar-do-drive.sh [--ultimo | --arquivo <nome.zip>] [--sem-arquivos] [--sim]
#   sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos
#
# Passos:
#  1. baixa do remoto cifrado (iclass-cripto:backups) o ZIP escolhido (padrão: o mais
#     recente) e o .sha256 dele; o rclone decifra ao baixar e recusa arquivo adulterado;
#  2. confere o SHA-256 e o backup inteiro com a backup-cli do IClass ("verificar": ZIP,
#     manifesto, integridade e contagens do banco, estrutura);
#  --so-conferir para aqui: é o teste de restauração do mês, sem mexer em nada do IClass
#     (o resultado fica em /var/lib/iclass/backup-drive/conferencia.json);
#  3. pede RESTAURAR digitado (--sim pula a pergunta), desliga o IClass e chama a
#     restauração do próprio IClass: backend/scripts/backup-cli.js restaurar, a mesma do
#     "Restaurar um backup" do launcher (launcher.js restaurar), com o serviço parado. O
#     banco e as pastas de agora vão para /var/lib/iclass/dados/quarentena (nada é apagado);
#  4. traz do Drive os arquivos enviados (uploads) e os trabalhos dos alunos (entregas) que
#     faltam aqui, sem trocar nenhum que já existe (--sem-arquivos pula);
#  5. liga o IClass, espera ele responder e tira a pausa da cópia para o Drive.
# --so-arquivos faz só o passo 4, com o IClass ligado (para completar uma restauração em que
# a conexão caiu no meio dos arquivos): não mexe no banco.
# Códigos de saída: 0 deu certo; 1 falhou ou foi cancelado (a mensagem diz o que ficou como
# estava); 2 uso errado.
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

uso() {
    cat << 'FIM'
Uso: sudo /opt/iclass/scripts/restaurar-do-drive.sh [opções]
  --listar              mostra os backups que estão no Google Drive
  --ultimo              usa o backup mais recente (o padrão)
  --arquivo <nome.zip>  usa este backup (o nome aparece no --listar)
  --so-conferir         baixa, decifra e confere o backup, sem restaurar (teste do mês)
  --sem-arquivos        não traz do Drive os uploads e os trabalhos dos alunos
  --so-arquivos         só traz do Drive os uploads e trabalhos que faltam (não mexe no banco)
  --sim                 não pergunta (para scripts)
  --ajuda               mostra esta ajuda
FIM
}

LISTAR=0
ARQUIVO=''
SO_CONFERIR=0
SEM_ARQUIVOS=0
SO_ARQUIVOS=0
SEM_PERGUNTA=0
ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --listar) LISTAR=1; shift ;;
        --ultimo) ARQUIVO=''; shift ;;
        --arquivo) ARQUIVO=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --arquivo=*) ARQUIVO=${1#*=}; shift ;;
        --so-conferir) SO_CONFERIR=1; shift ;;
        --sem-arquivos) SEM_ARQUIVOS=1; shift ;;
        --so-arquivos) SO_ARQUIVOS=1; shift ;;
        --sim) SEM_PERGUNTA=1; shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) uso; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n\n' "$1" >&2; uso >&2; exit 2 ;;
    esac
done

if [[ $SO_ARQUIVOS == 1 && ( $SEM_ARQUIVOS == 1 || $SO_CONFERIR == 1 ) ]]; then
    printf '%s\n' '--so-arquivos não combina com --sem-arquivos nem com --so-conferir.' >&2
    exit 2
fi

iclass_preparar "${ARGUMENTOS[@]}"
iclass_exigir_falsos systemctl chown runuser curl
iclass_ler_env
umask 0027

iclass_drive_configurado || iclass_falhar 'O backup no Google Drive não está configurado neste servidor. Num servidor novo, rode antes: sudo /opt/iclass/scripts/configurar-drive.sh --senha-anotada'
VERSAO=$(iclass_ler_versao "$PONTEIRO")
[[ -n $VERSAO ]] || iclass_falhar 'O IClass não está instalado neste servidor. Rode antes o instalar.sh (docs/SERVIDOR.md).'

TRABALHO=$DRIVE_DIR/restaurar
limpar_trabalho() {
    rm -rf -- "$TRABALHO"
}

# Backups do Drive: "carimbo nome tamanho", do mais antigo para o mais novo.
listar_backups() {
    local lista nome tamanho carimbo
    lista=$(iclass_rclone lsf --files-only --include '*.zip' --format ps --separator ';' "$ICLASS_REMOTO_CRIPTO:backups") \
        || iclass_falhar 'Não deu para ler a lista de backups do Google Drive. Confira a conexão do servidor (e, se o Google recusou o acesso, rode configurar-drive.sh --religar).'
    while IFS=';' read -r nome tamanho; do
        [[ -n $nome ]] || continue
        carimbo=$(iclass_carimbo_backup "$nome")
        [[ -n $carimbo ]] || continue
        printf '%s %s %s\n' "$carimbo" "$nome" "$tamanho"
    done <<< "$lista" | sort
}

tamanho_legivel() {
    local bytes=${1:-0}
    if (( bytes >= 1048576 )); then printf '%s MB' "$(( (bytes + 524288) / 1048576 ))"
    elif (( bytes >= 1024 )); then printf '%s KB' "$(( (bytes + 512) / 1024 ))"
    else printf '%s bytes' "$bytes"
    fi
}

gravar_conferencia() {
    local resultado=$1 restaurado=$2
    iclass_gravar_atomico "$DRIVE_DIR/conferencia.json" 0640 < <(printf '{\n  "formato": 1,\n  "em": %s,\n  "arquivo": %s,\n  "resultado": %s,\n  "restaurado": %s\n}\n' \
        "$(iclass_json_texto "$(iclass_agora_utc)")" "$(iclass_json_texto "$NOME")" "$(iclass_json_texto "$resultado")" "$restaurado")
    chown "$ICLASS_USUARIO_BACKUP:$ICLASS_USUARIO" "$DRIVE_DIR/conferencia.json"
}

# Copia de <origem> para <destino> só os arquivos que faltam (nunca troca um que existe).
copiar_o_que_falta() {
    local origem=$1 destino=$2 arquivo relativo novos=0
    [[ -d $origem ]] || return 0
    if [[ ! -d $destino ]]; then
        iclass_pasta "$destino" "$ICLASS_USUARIO" "$ICLASS_USUARIO" 0750
    fi
    while IFS= read -r -d '' arquivo; do
        relativo=${arquivo#"$origem"/}
        [[ -e $destino/$relativo ]] && continue
        mkdir -p -- "$(dirname -- "$destino/$relativo")"
        cp -p -- "$arquivo" "$destino/$relativo"
        novos=$((novos + 1))
    done < <(find "$origem" -type f -print0)
    if (( novos > 0 )); then
        chown -R "$ICLASS_USUARIO:$ICLASS_USUARIO" "$destino"
    fi
    iclass_dizer "  $(basename -- "$destino"): $novos arquivo(s) trazido(s) do Drive."
}

# Traz do Drive (arquivos/uploads e arquivos/entregas) o que falta aqui.
trazer_arquivos() {
    local pastas pasta
    iclass_titulo 'Arquivos enviados e trabalhos dos alunos'
    pastas=$(iclass_rclone lsf --dirs-only "$ICLASS_REMOTO_CRIPTO:arquivos" 2> /dev/null) || pastas=''
    for pasta in uploads entregas; do
        if ! grep -qx "$pasta/" <<< "$pastas"; then
            iclass_dizer "  $pasta: nada no Drive."
            continue
        fi
        if ! iclass_rclone copy "$ICLASS_REMOTO_CRIPTO:arquivos/$pasta" "$TRABALHO/arquivos/$pasta"; then
            ARQUIVOS_FALHARAM=1
            iclass_aviso "não deu para trazer $pasta do Drive (conexão?). Para tentar de novo sem mexer no banco: sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos"
            continue
        fi
        copiar_o_que_falta "$TRABALHO/arquivos/$pasta" "$DADOS/$pasta"
    done
}
ARQUIVOS_FALHARAM=0

if [[ $SO_ARQUIVOS == 1 ]]; then
    limpar_trabalho
    iclass_pasta "$TRABALHO" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO" 0750
    trap limpar_trabalho EXIT
    trazer_arquivos
    [[ $ARQUIVOS_FALHARAM == 0 ]] || exit 1
    iclass_titulo 'Pronto'
    iclass_dizer 'Os arquivos que faltavam vieram do Google Drive (nenhum que já existia foi trocado).'
    exit 0
fi

# --- listar ------------------------------------------------------------------------------

BACKUPS=$(listar_backups)
if [[ $LISTAR == 1 ]]; then
    if [[ -z $BACKUPS ]]; then
        iclass_dizer 'Nenhum backup do IClass no Google Drive.'
        exit 0
    fi
    iclass_dizer 'Backups no Google Drive (o mais recente por último):'
    while read -r CARIMBO NOME TAMANHO; do
        iclass_dizer "  $NOME  ($(iclass_data_do_carimbo "$CARIMBO"), $(tamanho_legivel "$TAMANHO"))"
    done <<< "$BACKUPS"
    exit 0
fi

# --- escolher e baixar -------------------------------------------------------------------

[[ -n $BACKUPS ]] || iclass_falhar 'Nenhum backup do IClass no Google Drive (confira se entrou na mesma conta Google de antes). Nada mudou.'
if [[ -z $ARQUIVO ]]; then
    read -r _ NOME TAMANHO <<< "$(tail -n 1 <<< "$BACKUPS")"
else
    NOME=$(basename -- "$ARQUIVO")
    LINHA=$(grep -F " $NOME " <<< "$BACKUPS" || true)
    [[ -n $LINHA ]] || iclass_falhar "O backup $NOME não está no Google Drive. Veja os nomes com --listar."
    read -r _ _ TAMANHO <<< "$LINHA"
fi
iclass_dizer "Backup escolhido: $NOME ($(iclass_data_do_carimbo "$(iclass_carimbo_backup "$NOME")"), $(tamanho_legivel "$TAMANHO"))."

limpar_trabalho
iclass_pasta "$TRABALHO" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO" 0750
trap limpar_trabalho EXIT

iclass_titulo 'Baixando e decifrando'
iclass_rclone copyto "$ICLASS_REMOTO_CRIPTO:backups/$NOME" "$TRABALHO/$NOME" \
    || iclass_falhar 'Não deu para baixar ou decifrar o backup do Google Drive (conexão, ou a senha da cifra não é a destes backups). Nada mudou.'
SOMA_NO_DRIVE=$(iclass_rclone lsf --files-only --include "/$NOME.sha256" "$ICLASS_REMOTO_CRIPTO:backups") || SOMA_NO_DRIVE=''
if grep -qxF "$NOME.sha256" <<< "$SOMA_NO_DRIVE"; then
    iclass_rclone copyto "$ICLASS_REMOTO_CRIPTO:backups/$NOME.sha256" "$TRABALHO/$NOME.sha256" \
        || iclass_falhar 'Não deu para baixar a soma de verificação (.sha256) do backup. Nada mudou.'
fi
# O rclone baixou como iclass-backup (grupo iclass-backup); a backup-cli roda como iclass.
chown "$ICLASS_USUARIO_BACKUP:$ICLASS_USUARIO" "$TRABALHO/$NOME"
chmod 0640 "$TRABALHO/$NOME"

iclass_titulo 'Conferindo'
if [[ -f $TRABALHO/$NOME.sha256 ]]; then
    ESPERADO=''
    { read -r ESPERADO _ || [[ -n $ESPERADO ]]; } < "$TRABALHO/$NOME.sha256"
    ATUAL=$(sha256sum -- "$TRABALHO/$NOME")
    ATUAL=${ATUAL%% *}
    if [[ ${ESPERADO,,} != "$ATUAL" ]]; then
        gravar_conferencia falhou false
        iclass_falhar "O backup $NOME baixado não confere com a soma SHA-256 gravada junto. Tente outro backup (--listar). Nada mudou."
    fi
    iclass_dizer 'Soma SHA-256: confere.'
else
    iclass_aviso 'este backup não tem a soma .sha256 no Drive; a conferência do IClass abaixo continua valendo.'
fi
if ! iclass_node "$VERSAO" backend/scripts/backup-cli.js verificar "$TRABALHO/$NOME"; then
    gravar_conferencia falhou false
    iclass_falhar "A conferência do IClass recusou o backup $NOME (mensagem acima). Tente outro backup (--listar). Nada mudou."
fi

if [[ $SO_CONFERIR == 1 ]]; then
    gravar_conferencia ok false
    iclass_titulo 'Pronto'
    iclass_dizer "O backup $NOME do Google Drive baixou, decifrou e passou na conferência. Nada foi restaurado."
    exit 0
fi

# --- restaurar ---------------------------------------------------------------------------

iclass_titulo 'Restaurar'
iclass_dizer "O IClass vai ficar com os dados do backup $NOME."
iclass_dizer 'Os dados de agora vão para /var/lib/iclass/dados/quarentena (nada é apagado). Todos vão precisar entrar de novo.'
if [[ $SEM_PERGUNTA != 1 ]]; then
    RESPOSTA=''
    read -r -p 'Para restaurar, digite RESTAURAR e Enter (qualquer outra coisa cancela): ' RESPOSTA || RESPOSTA=''
    if [[ ${RESPOSTA^^} != RESTAURAR ]]; then
        iclass_dizer 'Restauração cancelada. Nada mudou.'
        exit 1
    fi
fi

systemctl stop "$ICLASS_SERVICO"
if ! iclass_node "$VERSAO" backend/scripts/backup-cli.js restaurar "$TRABALHO/$NOME" --sim; then
    iclass_ligar start || true
    gravar_conferencia falhou false
    iclass_falhar 'A restauração falhou e o IClass voltou como estava (a mensagem do IClass está acima). Ele foi ligado de novo.'
fi

if [[ $SEM_ARQUIVOS != 1 ]]; then
    trazer_arquivos
fi

iclass_titulo 'Ligando'
iclass_ligar start
rm -f -- "$PAUSA_DRIVE"
gravar_conferencia ok true
if ! iclass_esperar_saude "$VERSAO"; then
    iclass_falhar "O backup foi restaurado, mas o IClass não respondeu. Veja o motivo com: sudo journalctl -u iclass -n 60 (docs/SERVIDOR.md, \"Se o servidor cair\")."
fi
iclass_titulo 'Pronto'
iclass_dizer "O IClass está com os dados do backup $NOME. Todos precisam entrar de novo."
iclass_dizer 'A cópia automática para o Google Drive volta a rodar no próximo horário.'
if [[ $ARQUIVOS_FALHARAM == 1 ]]; then
    iclass_aviso 'parte dos arquivos enviados ou dos trabalhos não veio do Drive (mensagem acima). O IClass funciona; para completar, rode: sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos'
fi
