#!/usr/bin/env bash
# Restaura o IClass a partir do backup cifrado no Google Drive (fase 4, trilha N, N8a).
#
#   sudo /opt/iclass/scripts/restaurar-do-drive.sh --listar
#   sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-conferir [--ultimo | --arquivo <nome.zip>]
#   sudo /opt/iclass/scripts/restaurar-do-drive.sh [--ultimo | --arquivo <nome.zip>] [--sem-arquivos] [--sim]
#        [--mesmo-com-prova]
#   sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos
#
# Passos:
#  1. baixa do remoto cifrado (iclass-cripto:backups) o ZIP escolhido (padrão: o mais
#     recente) e o .sha256 dele; o rclone decifra ao baixar e recusa arquivo adulterado;
#  2. confere o SHA-256 e o backup inteiro com a backup-cli do IClass ("verificar": ZIP,
#     manifesto, integridade e contagens do banco, estrutura);
#  --so-conferir para aqui: é o teste de restauração do mês, sem mexer em nada do IClass
#     (o resultado fica em /var/lib/iclass/backup-drive/conferencia.json);
#  3. com prova em andamento, recusa, como o "Restaurar um backup" do launcher do Windows
#     (--mesmo-com-prova passa por cima); pede RESTAURAR digitado (--sim pula a pergunta),
#     desliga o IClass e chama a restauração do próprio IClass: backend/scripts/backup-cli.js
#     restaurar, a mesma do launcher (launcher.js restaurar), com o serviço parado. O banco e
#     as pastas de agora vão para /var/lib/iclass/app/dados/quarentena (nada é apagado);
#  4. traz do Drive os arquivos enviados (uploads) e os trabalhos dos alunos (entregas) que
#     faltam aqui, sem trocar nenhum que já existe (--sem-arquivos pula). A cópia roda como o
#     usuário iclass (a pasta de dados é dele); um arquivo que não copiou não para os outros;
#  5. liga o IClass, espera ele responder e tira a pausa da cópia para o Drive.
# Qualquer falha depois de desligar o IClass liga ele de novo e diz o que ficou feito.
# Se a conexão do SSH cair no meio, a restauração continua sozinha até o fim, e o que ela
# mostrou fica em /var/log/iclass/restaurar-do-drive.log. Um Ctrl+C entre desligar o IClass e
# o fim da restauração do banco espera a restauração terminar (um banco restaurado pela metade
# seria pior); fora desse trecho, para no fim do passo em curso. Nos dois casos, o IClass é
# ligado de novo e a mensagem diz o que ficou feito.
# Uma instalação, atualização ou restauração por vez (a trava do atualizar.sh, em
# /run/iclass-admin); só o --listar roda junto com elas. A pasta de trabalho e o conferencia.json ficam na pasta
# do iclass-backup e são criados e gravados por ele, nunca pelo root.
# --so-arquivos faz só o passo 4, com o IClass ligado (para completar uma restauração em que
# a conexão caiu no meio dos arquivos): não mexe no banco.
# Códigos de saída: 0 deu certo; 1 falhou, foi cancelado ou parte dos arquivos não veio (a
# mensagem diz o que ficou feito e o que fazer); 2 uso errado.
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
  --mesmo-com-prova     restaura mesmo com prova em andamento (os alunos perdem o que
                        fizeram depois do backup)
  --ajuda               mostra esta ajuda
FIM
}

LISTAR=0
ARQUIVO=''
SO_CONFERIR=0
SEM_ARQUIVOS=0
SO_ARQUIVOS=0
SEM_PERGUNTA=0
MESMO_COM_PROVA=0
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
        --mesmo-com-prova) MESMO_COM_PROVA=1; shift ;;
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
if [[ $LISTAR != 1 ]]; then
    iclass_travar
    # A conexão que cai não para nada, Ctrl+C para num ponto seguro (comum.sh), e o que
    # aparece na tela fica também em /var/log/iclass/restaurar-do-drive.log.
    iclass_sinais
    iclass_registrar_saida restaurar-do-drive
fi

iclass_drive_configurado || iclass_falhar 'O backup no Google Drive não está configurado neste servidor. Num servidor novo, rode antes: sudo /opt/iclass/scripts/configurar-drive.sh --senha-anotada'
VERSAO=$(iclass_ler_versao "$PONTEIRO")
[[ -n $VERSAO ]] || iclass_falhar 'O IClass não está instalado neste servidor. Rode antes o instalar.sh (docs/SERVIDOR.md).'

TRABALHO=$DRIVE_DIR/restaurar
# Onde a restauração está, para o que fazer se algo falhar no meio (ao_sair): o IClass foi
# desligado (PARADO) e o banco já foi restaurado (RESTAUROU).
PARADO=0
RESTAUROU=0

# Na saída: apaga a pasta de trabalho e, se o IClass ficou desligado por uma falha no meio,
# liga ele de novo e diz o que ficou feito.
ao_sair() {
    local codigo=$?
    trap - EXIT
    iclass_ignorar_sinais
    # Por que parou: a mensagem de um erro (acima) ou uma interrupção (Ctrl+C, TERM).
    local motivo='parou' depois='parou depois disso (mensagem acima)' antes_do_banco='parou antes de mexer no banco (mensagem acima)'
    if iclass_foi_interrompido "$codigo"; then
        motivo='foi interrompida (Ctrl+C)'
        depois='foi interrompida depois disso (Ctrl+C)'
        antes_do_banco='foi interrompida antes de mexer no banco (Ctrl+C)'
        printf '\nInterrompido.\n' >&2
    fi
    rm -rf -- "$TRABALHO" || true
    # Com o banco restaurado, a cópia para o Drive volta (ela só acrescenta: o que faltar aqui
    # não sai do Drive).
    if [[ $RESTAUROU == 1 ]]; then rm -f -- "$PAUSA_DRIVE" || true; fi
    if [[ $PARADO == 1 ]]; then
        iclass_ligar start > /dev/null 2>&1 || true
        if [[ $RESTAUROU == 1 ]]; then
            printf 'ERRO: o banco do backup foi restaurado, mas a restauração %s. O IClass foi ligado de novo, já com os dados do backup. Se faltarem arquivos enviados ou trabalhos dos alunos, complete com: sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos\n' "$depois" >&2
        else
            printf 'ERRO: a restauração %s. Nada mudou, e o IClass foi ligado de novo.\n' "$antes_do_banco" >&2
        fi
        (( codigo != 0 )) || codigo=1
    elif iclass_foi_interrompido "$codigo" && [[ $SO_ARQUIVOS == 1 ]]; then
        printf 'A cópia dos arquivos %s. Parte deles pode já ter vindo (nenhum que existia foi trocado); para completar, rode de novo: sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos\n' "$motivo" >&2
    elif iclass_foi_interrompido "$codigo" && [[ $RESTAUROU != 1 ]]; then
        printf 'A restauração %s. Nada mudou no IClass.\n' "$motivo" >&2
    elif iclass_foi_interrompido "$codigo"; then
        # Já restaurado e ligado: só a espera pela resposta do IClass foi interrompida.
        printf 'O backup foi restaurado e o IClass foi ligado; só a espera pela resposta dele %s. Confira em alguns minutos com: curl -s http://127.0.0.1:%s/api/health (ou abrindo o IClass no navegador).\n' "$motivo" "$(iclass_valor PORT 3000)" >&2
    fi
    if iclass_foi_interrompido "$codigo"; then codigo=1; fi
    exit "$codigo"
}

# Backups do Drive em BACKUPS: "carimbo nome tamanho", do mais antigo para o mais novo. Só
# nomes de backup do IClass (nomes.sh, iclass_nome_de_backup): quem tem a senha da cifra pode
# pôr no Drive um arquivo com qualquer nome, e um nome com caractere de controle viraria um
# comando do terminal de quem lê a lista. Os .zip que ficam de fora vão para FORA_DO_PADRAO.
listar_backups() {
    local lista linha nome tamanho
    local -a linhas=()
    FORA_DO_PADRAO=()
    lista=$(iclass_rclone_sem_segredos lsf --files-only --include '*.zip' --format ps --separator ';' "$ICLASS_REMOTO_CRIPTO:backups") \
        || iclass_falhar 'Não deu para ler a lista de backups do Google Drive. Confira a conexão do servidor (e, se o Google recusou o acesso, rode configurar-drive.sh --religar).'
    while IFS= read -r linha; do
        [[ -n $linha ]] || continue
        # O tamanho é o que vem depois do último ";" (o nome pode ter outros).
        nome=${linha%;*}
        tamanho=${linha##*;}
        if [[ $linha != *';'* ]] || ! iclass_nome_de_backup "$nome" || [[ ! $tamanho =~ ^[0-9]+$ ]]; then
            FORA_DO_PADRAO+=("$nome")
            continue
        fi
        linhas+=("$(iclass_carimbo_backup "$nome") $nome $tamanho")
    done <<< "$lista"
    BACKUPS=''
    if [[ ${#linhas[@]} -gt 0 ]]; then
        BACKUPS=$(printf '%s\n' "${linhas[@]}" | sort)
    fi
}

# Aviso dos arquivos do Drive que não são backups do IClass (nome mostrado sem nada que o
# terminal entenda como comando).
avisar_fora_do_padrao() {
    [[ ${#FORA_DO_PADRAO[@]} -gt 0 ]] || return 0
    iclass_aviso "${#FORA_DO_PADRAO[@]} arquivo(s) da pasta dos backups no Google Drive não são backups do IClass (nome fora do padrão) e ficaram de fora: $(iclass_nomes_para_mostrar 300 "${FORA_DO_PADRAO[@]}"). O IClass nunca cria arquivos assim: se você não sabe de onde vieram, veja docs/SERVIDOR.md, \"Se o servidor foi invadido\"."
}

tamanho_legivel() {
    local bytes=${1:-0}
    if (( bytes >= 1048576 )); then printf '%s MB' "$(( (bytes + 524288) / 1048576 ))"
    elif (( bytes >= 1024 )); then printf '%s KB' "$(( (bytes + 512) / 1024 ))"
    else printf '%s bytes' "$bytes"
    fi
}

# conferencia.json: gravado pelo iclass-backup (a pasta é dele; o setgid dela põe o arquivo
# no grupo iclass, e o IClass lê).
gravar_conferencia() {
    local resultado=$1 restaurado=$2
    iclass_gravar_como "$ICLASS_USUARIO_BACKUP" "$DRIVE_DIR/conferencia.json" 0640 < <(printf '{\n  "formato": 1,\n  "em": %s,\n  "arquivo": %s,\n  "resultado": %s,\n  "restaurado": %s\n}\n' \
        "$(iclass_json_texto "$(iclass_agora_utc)")" "$(iclass_json_texto "$NOME")" "$(iclass_json_texto "$resultado")" "$restaurado")
}

# Pasta de trabalho vazia, criada pelo iclass-backup na pasta dele (rm -r nunca segue link).
nova_pasta_de_trabalho() {
    rm -rf -- "$TRABALHO"
    iclass_pasta_do_usuario "$TRABALHO" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO" 2750
}

# Copia de <origem> (a pasta de trabalho, do iclass-backup) para <destino> (na pasta de dados
# do IClass) só os arquivos que faltam, nunca trocando um que existe. A cópia roda como o
# usuário iclass (iclass_copiar_o_que_falta no comum.sh): o root nunca escreve na pasta de
# dados, onde o processo do IClass (que fica na internet) também escreve e poderia ter
# plantado um link para uma pasta do sistema.
copiar_o_que_falta() {
    local origem=$1 destino=$2 resultado novos falhas
    [[ -d $origem ]] || return 0
    # shellcheck disable=SC2016 # o $1 e o "$@" são do bash de dentro
    resultado=$(iclass_como "$ICLASS_USUARIO" bash -c 'source "$1"; shift; iclass_copiar_o_que_falta "$@"' iclass-copia "$AQUI/comum.sh" "$origem" "$destino") || resultado='0 1'
    read -r novos falhas <<< "$resultado"
    [[ $novos =~ ^[0-9]+$ && $falhas =~ ^[0-9]+$ ]] || { novos=0; falhas=1; }
    iclass_dizer "  $(basename -- "$destino"): $novos arquivo(s) trazido(s) do Drive."
    if (( falhas > 0 )); then
        ARQUIVOS_FALHARAM=1
        iclass_aviso "$falhas arquivo(s) de $(basename -- "$destino") não foram copiados (mensagem acima: disco cheio, ou uma pasta que é um link quebrado). Os outros vieram. Depois de resolver, rode: sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos"
    fi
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
        if ! iclass_rclone_sem_segredos copy "$ICLASS_REMOTO_CRIPTO:arquivos/$pasta" "$TRABALHO/arquivos/$pasta"; then
            ARQUIVOS_FALHARAM=1
            iclass_aviso "não deu para trazer $pasta do Drive (conexão?). Para tentar de novo sem mexer no banco: sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos"
            continue
        fi
        copiar_o_que_falta "$TRABALHO/arquivos/$pasta" "$DADOS/$pasta"
    done
}
ARQUIVOS_FALHARAM=0

if [[ $SO_ARQUIVOS == 1 ]]; then
    trap ao_sair EXIT
    nova_pasta_de_trabalho
    trazer_arquivos
    [[ $ARQUIVOS_FALHARAM == 0 ]] || exit 1
    iclass_titulo 'Pronto'
    iclass_dizer 'Os arquivos que faltavam vieram do Google Drive (nenhum que já existia foi trocado).'
    exit 0
fi

# --- listar ------------------------------------------------------------------------------

listar_backups
if [[ $LISTAR == 1 ]]; then
    if [[ -z $BACKUPS ]]; then
        iclass_dizer 'Nenhum backup do IClass no Google Drive.'
        avisar_fora_do_padrao
        exit 0
    fi
    iclass_dizer 'Backups no Google Drive (o mais recente por último):'
    while read -r CARIMBO NOME TAMANHO; do
        iclass_dizer "  $NOME  ($(iclass_data_do_carimbo "$CARIMBO"), $(tamanho_legivel "$TAMANHO"))"
    done <<< "$BACKUPS"
    avisar_fora_do_padrao
    iclass_avisar_pausa
    exit 0
fi

# --- escolher e baixar -------------------------------------------------------------------

avisar_fora_do_padrao
[[ -n $BACKUPS ]] || iclass_falhar 'Nenhum backup do IClass no Google Drive (confira se entrou na mesma conta Google de antes). Nada mudou.'
if [[ -z $ARQUIVO ]]; then
    read -r _ NOME TAMANHO <<< "$(tail -n 1 <<< "$BACKUPS")"
else
    NOME=$(basename -- "$ARQUIVO")
    iclass_nome_de_backup "$NOME" \
        || iclass_falhar "\"$(iclass_para_mostrar "$NOME")\" não é um nome de backup do IClass (como automatico_dados_2026-12-06T03-00-00-000Z.zip). Veja os nomes com --listar. Nada mudou."
    LINHA=$(grep -F " $NOME " <<< "$BACKUPS" || true)
    [[ -n $LINHA ]] || iclass_falhar "O backup $NOME não está no Google Drive. Veja os nomes com --listar."
    read -r _ _ TAMANHO <<< "$LINHA"
fi
iclass_dizer "Backup escolhido: $NOME ($(iclass_data_do_carimbo "$(iclass_carimbo_backup "$NOME")"), $(tamanho_legivel "$TAMANHO"))."

trap ao_sair EXIT
nova_pasta_de_trabalho

iclass_titulo 'Baixando e decifrando'
iclass_rclone_sem_segredos copyto "$ICLASS_REMOTO_CRIPTO:backups/$NOME" "$TRABALHO/$NOME" \
    || iclass_falhar 'Não deu para baixar ou decifrar o backup do Google Drive (conexão, ou a senha da cifra não é a destes backups). Nada mudou.'
SOMA_NO_DRIVE=$(iclass_rclone_sem_segredos lsf --files-only --include "/$NOME.sha256" "$ICLASS_REMOTO_CRIPTO:backups") || SOMA_NO_DRIVE=''
if grep -qxF "$NOME.sha256" <<< "$SOMA_NO_DRIVE"; then
    iclass_rclone_sem_segredos copyto "$ICLASS_REMOTO_CRIPTO:backups/$NOME.sha256" "$TRABALHO/$NOME.sha256" \
        || iclass_falhar 'Não deu para baixar a soma de verificação (.sha256) do backup. Nada mudou.'
fi
# O rclone baixou como iclass-backup; a backup-cli roda como iclass e lê pelo grupo iclass
# (o setgid da pasta). Modo acertado pelo próprio iclass-backup, sem seguir link.
iclass_arquivo_do_usuario "$TRABALHO/$NOME" "$ICLASS_USUARIO_BACKUP" "$ICLASS_USUARIO" 0640

iclass_titulo 'Conferindo'
if [[ -f $TRABALHO/$NOME.sha256 ]]; then
    # Lidos pelo iclass-backup (a pasta é dele): o root não abre o que está nela.
    ESPERADO=$(iclass_como "$ICLASS_USUARIO_BACKUP" head -c 300 -- "$TRABALHO/$NOME.sha256") || ESPERADO=''
    ESPERADO=${ESPERADO%%[[:space:]]*}
    ATUAL=$(iclass_como "$ICLASS_USUARIO_BACKUP" sha256sum -- "$TRABALHO/$NOME") || ATUAL=''
    ATUAL=${ATUAL%% *}
    if [[ ${ESPERADO,,} != "$ATUAL" ]]; then
        gravar_conferencia falhou false
        iclass_falhar "O backup $NOME baixado não confere com a soma SHA-256 gravada junto. Tente outro backup (--listar). Nada mudou."
    fi
    iclass_dizer 'Soma SHA-256: confere.'
else
    iclass_aviso 'este backup não tem a soma .sha256 no Drive; a conferência do IClass abaixo continua valendo.'
fi
# O resumo da conferência mostra textos de dentro do ZIP (o nome do computador, a versão): sem
# caracteres de controle (nomes.sh).
if ! iclass_node "$VERSAO" backend/scripts/backup-cli.js verificar "$TRABALHO/$NOME" 2>&1 | iclass_sem_controle; then
    gravar_conferencia falhou false
    iclass_falhar "A conferência do IClass recusou o backup $NOME (mensagem acima). Tente outro backup (--listar). Nada mudou."
fi

if [[ $SO_CONFERIR == 1 ]]; then
    gravar_conferencia ok false
    iclass_titulo 'Pronto'
    iclass_dizer "O backup $NOME do Google Drive baixou, decifrou e passou na conferência. Nada foi restaurado."
    iclass_avisar_pausa
    exit 0
fi

# --- restaurar ---------------------------------------------------------------------------

iclass_titulo 'Restaurar'
# Restaurar desliga o IClass: com prova em andamento, recusa (como o launcher do Windows).
if [[ $MESMO_COM_PROVA == 0 ]]; then
    PROVAS=$(iclass_provas_em_andamento)
    if [[ -n $PROVAS && $PROVAS -gt 0 ]]; then
        iclass_falhar "Há $PROVAS prova(s) em andamento agora. Restaurar desliga o IClass e volta os dados para os do backup: espere a prova terminar. Se precisar mesmo agora, rode de novo com --mesmo-com-prova. Nada mudou."
    fi
    if [[ -z $PROVAS ]] && systemctl is-active --quiet "$ICLASS_SERVICO"; then
        iclass_aviso 'não deu para saber se há prova em andamento (a rota de controle do IClass não respondeu). Se houver, espere ela terminar.'
    fi
fi
iclass_dizer "O IClass vai ficar com os dados do backup $NOME."
iclass_dizer 'Os dados de agora vão para /var/lib/iclass/app/dados/quarentena (nada é apagado). Todos vão precisar entrar de novo.'
if [[ $SEM_PERGUNTA != 1 ]]; then
    RESPOSTA=''
    read -r -p 'Para restaurar, digite RESTAURAR e Enter (qualquer outra coisa cancela): ' RESPOSTA || RESPOSTA=''
    if [[ ${RESPOSTA^^} != RESTAURAR ]]; then
        iclass_dizer 'Restauração cancelada. Nada mudou.'
        exit 1
    fi
fi

# Trecho crítico: de desligar o IClass até o banco restaurado ficar anotado, um Ctrl+C espera
# (o ao_sair precisa saber se o banco foi restaurado, para dizer a verdade e não ligar o IClass
# no meio da troca).
iclass_adiar_sinais
PARADO=1
systemctl stop "$ICLASS_SERVICO"
# O resumo da restauração repete os textos de dentro do ZIP (o nome do computador, a versão):
# vai para a tela e para o registro pelo filtro de controle (nomes.sh), que espera o passo
# terminar mesmo com Ctrl+C. O script espera o filtro, para a ordem das mensagens ficar certa.
CODIGO_RESTAURAR=0
iclass_node "$VERSAO" backend/scripts/backup-cli.js restaurar "$TRABALHO/$NOME" --sim > >(iclass_sem_controle_sem_sinais 9>&-) 2>&1 || CODIGO_RESTAURAR=$?
wait "$!" 2> /dev/null || true
if [[ $CODIGO_RESTAURAR != 0 ]]; then
    PARADO=0
    iclass_ligar start || true
    gravar_conferencia falhou false
    iclass_falhar 'A restauração falhou e o IClass voltou como estava (a mensagem do IClass está acima). Ele foi ligado de novo.'
fi
RESTAUROU=1
iclass_atender_sinais

if [[ $SEM_ARQUIVOS != 1 ]]; then
    trazer_arquivos
fi

iclass_titulo 'Ligando'
iclass_ligar start
PARADO=0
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
    exit 1
fi
