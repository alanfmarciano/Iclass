#!/usr/bin/env bash
# Atualiza o IClass do servidor para uma versão nova (fase 4, trilha N, N8a).
#
#   sudo /opt/iclass/scripts/atualizar.sh --pacote IClass-<versão>-linux-x64.zip [--mesmo-com-prova]
#
# Passos:
#  1. confere o pacote (nome e .sha256) e recusa versão igual ou mais antiga que a atual;
#  2. com prova em andamento, recusa (a atualização desliga o IClass por alguns minutos);
#     --mesmo-com-prova passa por cima;
#  3. instala a versão nova em /opt/iclass/programa/<versão> (a atual continua lá) e, se o
#     pacote trouxer scripts/servidor, confere os scripts novos (a lista de arquivos é a do
#     comum.sh NOVO) e prepara a pasta deles ao lado da de agora. Até aqui o IClass continua
#     ligado: pacote ou scripts com problema são recusados sem desligar nada;
#  4. desliga o IClass e faz o backup antes (backup-cli criar --dados da versão atual, em
#     /var/lib/iclass/app/dados/backups), anotado em /opt/iclass/programa/ultima-atualizacao.txt;
#  5. troca a versão no versao-atual.txt (a de antes vai para o versao-anterior.txt), a pasta
#     dos scripts (/opt/iclass/scripts) e as unidades do systemd;
#  6. liga o IClass e espera o /api/health responder "ok" com a versão nova (até 3 min, ou
#     até 15 min enquanto ele atualiza os dados);
#  7. se não responder, VOLTA SOZINHO: desliga, põe de volta a versão, os scripts e as
#     unidades de antes, restaura o backup do passo 4 com a backup-cli da versão de antes (o
#     que a versão nova gravou vai para /var/lib/iclass/app/dados/quarentena, nada é apagado) e
#     liga de novo.
#  Uma falha entre desligar e ligar a versão nova (disco cheio, por exemplo) também põe tudo
#  de volta na versão de antes e liga o IClass de novo; os dados nem foram mexidos, porque a
#  versão nova ainda não tinha ligado.
#  Se a conexão do SSH cair no meio, a atualização continua sozinha até o fim (ou até a
#  volta), e o que ela mostrou fica em /var/log/iclass/atualizar.log. Um Ctrl+C para no fim do
#  passo em curso e faz a mesma volta de uma falha naquela fase; a volta em si não para.
#  Deu certo: guarda só a versão atual e a anterior em /opt/iclass/programa.
# Códigos de saída: 0 atualizado (ou já estava nesta versão); 1 recusado, falhou ou foi
# interrompido, e o IClass continua (ou voltou a ficar) na versão de antes, com os dados de
# antes; 2 uso errado; 3 a versão nova não respondeu (ou a espera foi interrompida) e o IClass
# voltou para a de antes; 4 a volta também falhou (a mensagem diz o que fazer).
set -euo pipefail

AQUI=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=comum.sh
source "$AQUI/comum.sh"

uso() {
    cat << 'FIM'
Uso: sudo /opt/iclass/scripts/atualizar.sh --pacote IClass-<versão>-linux-x64.zip [--mesmo-com-prova]
  --pacote <arquivo>    o pacote novo do IClass para Linux (o .sha256 precisa estar ao lado)
  --mesmo-com-prova     atualiza mesmo com prova em andamento (os alunos ficam sem o IClass
                        por alguns minutos)
  --ajuda               mostra esta ajuda
FIM
}

PACOTE_ARG=''
MESMO_COM_PROVA=0
ARGUMENTOS=("$@")
while [[ $# -gt 0 ]]; do
    case $1 in
        --pacote) PACOTE_ARG=$(iclass_valor_da_opcao "$1" "${2:-}"); shift 2 ;;
        --pacote=*) PACOTE_ARG=${1#*=}; shift ;;
        --mesmo-com-prova) MESMO_COM_PROVA=1; shift ;;
        --simular) SIMULAR=1; shift ;;
        --ajuda|-h|--help) uso; exit 0 ;;
        *) printf 'Opção desconhecida: %s\n\n' "$1" >&2; uso >&2; exit 2 ;;
    esac
done

iclass_preparar "${ARGUMENTOS[@]}"
iclass_exigir_falsos systemctl chown runuser curl
iclass_ler_env
# Arquivos novos (o backup de antes, as pastas trocadas) legíveis pelo grupo iclass, como os
# do IClass (UMask=0027 da unidade): a cópia para o Drive (iclass-backup) lê os backups.
umask 0027

# Pastas da troca dos scripts (ao lado de /opt/iclass/scripts, no mesmo disco: a troca é um
# "mv" de pasta inteira) e a cópia das unidades de antes.
SCRIPTS_NOVOS=$OPT_ICLASS/scripts.novos
SCRIPTS_ANTERIORES=$OPT_ICLASS/scripts.anterior
UNIDADES_ANTERIORES=$OPT_ICLASS/unidades.anterior

# Onde a atualização está, para o que fazer se algo falhar no meio (ao_sair):
#   antes     o IClass não foi desligado;
#   parado    desligado, versão de antes, nada trocado;
#   trocando  versão, scripts ou unidades no meio da troca (a versão nova ainda não ligou);
#   ligando   a versão nova foi ligada (pode ter mexido nos dados);
#   voltando  voltando para a versão de antes;
#   pronto    terminou (deu certo ou a mensagem final já foi dada).
FASE=antes
TEM_SCRIPTS_NOVOS=0
SCRIPTS_TROCADOS=0
UNIDADES_TROCADAS=0
declare -a UNIDADES_SEM_ANTERIOR=()
BACKUP=''
ATUAL=''
NOVA=''

# Guarda só a versão atual e a anterior (e apaga sobras de instalação interrompida).
limpar_versoes() {
    local manter_atual=$1 manter_anterior=${2:-} pasta nome
    for pasta in "$PROGRAMA"/*/ "$PROGRAMA"/.instalando-*/; do
        [[ -d $pasta ]] || continue
        nome=$(basename -- "$pasta")
        if [[ $nome == .instalando-* ]]; then
            rm -rf -- "$pasta"
            continue
        fi
        iclass_versao_valida "$nome" || continue
        [[ $nome == "$manter_atual" || $nome == "$manter_anterior" ]] && continue
        rm -rf -- "$pasta"
        iclass_dizer "Versão $nome apagada de $PROGRAMA (só o programa; os dados ficam)."
    done
}

# Confere e prepara os scripts que vêm no pacote novo, em /opt/iclass/scripts.novos, com o
# IClass ainda ligado. A lista de arquivos é a do comum.sh do pacote novo.
preparar_scripts_novos() {
    local origem=$PROGRAMA/$NOVA/scripts/servidor arquivo
    [[ -d $origem ]] || return 0
    if ! iclass_ler_lista_da_pasta "$origem"; then
        rm -rf -- "${PROGRAMA:?}/$NOVA"
        iclass_falhar "O pacote $NOVA veio com os scripts do servidor incompletos ($LISTA_PROBLEMA). Nada mudou: o IClass continua na versão $ATUAL, ligado. Peça um pacote novo a quem montou este."
    fi
    rm -rf -- "$SCRIPTS_NOVOS"
    mkdir -p -- "$SCRIPTS_NOVOS"
    for arquivo in "${LISTA_SCRIPTS[@]}"; do
        cp -- "$origem/$arquivo" "$SCRIPTS_NOVOS/$arquivo"
        chmod 0755 "$SCRIPTS_NOVOS/$arquivo"
    done
    for arquivo in "${LISTA_MODELOS[@]}"; do
        cp -- "$origem/$arquivo" "$SCRIPTS_NOVOS/$arquivo"
        chmod 0644 "$SCRIPTS_NOVOS/$arquivo"
    done
    chown -R root:root "$SCRIPTS_NOVOS"
    chmod 0755 "$SCRIPTS_NOVOS"
    TEM_SCRIPTS_NOVOS=1
}

# Troca a pasta dos scripts pela preparada e as unidades do systemd pelas novas, guardando as
# de antes para a volta (desfazer_troca).
trocar_scripts_e_unidades() {
    [[ $TEM_SCRIPTS_NOVOS == 1 ]] || return 0
    local unidade mudou_scripts=0 mudou_unidades=0
    if ! diff -rq -- "$SCRIPTS_INSTALADOS" "$SCRIPTS_NOVOS" > /dev/null 2>&1; then mudou_scripts=1; fi
    rm -rf -- "$SCRIPTS_ANTERIORES" "$UNIDADES_ANTERIORES"
    mkdir -p -- "$UNIDADES_ANTERIORES"
    SCRIPTS_TROCADOS=1
    if [[ -d $SCRIPTS_INSTALADOS ]]; then
        mv -T -- "$SCRIPTS_INSTALADOS" "$SCRIPTS_ANTERIORES"
    fi
    mv -T -- "$SCRIPTS_NOVOS" "$SCRIPTS_INSTALADOS"
    UNIDADES_TROCADAS=1
    for unidade in "${LISTA_UNIDADES[@]}"; do
        if [[ -f $SYSTEMD_DIR/$unidade ]]; then
            cmp -s -- "$SCRIPTS_INSTALADOS/$unidade" "$SYSTEMD_DIR/$unidade" && continue
            cp -p -- "$SYSTEMD_DIR/$unidade" "$UNIDADES_ANTERIORES/$unidade"
        else
            UNIDADES_SEM_ANTERIOR+=("$unidade")
        fi
        iclass_gravar_atomico "$SYSTEMD_DIR/$unidade" 0644 < "$SCRIPTS_INSTALADOS/$unidade"
        mudou_unidades=1
    done
    if [[ $mudou_scripts == 1 ]]; then iclass_dizer 'Scripts do servidor atualizados.'; fi
    if [[ $mudou_unidades == 1 ]]; then
        iclass_dizer 'Unidades do systemd atualizadas.'
        systemctl daemon-reload
    fi
}

# Põe de volta a versão, os scripts e as unidades de antes. Nunca sai do script: devolve 1
# quando alguma parte não voltou (a mensagem do comando que falhou fica na tela).
desfazer_troca() {
    local falhou=0 guardada nome
    # O ponteiro precisa ficar legível pelo usuário iclass (iclass-iniciar.sh, que o systemd
    # roda como ele): 0644, com qualquer umask (a deste script é 0027, que daria 0640 e
    # deixaria o IClass sem ligar depois da volta).
    rm -f -- "$PONTEIRO.voltando" || true
    if ! printf '%s\n' "$ATUAL" > "$PONTEIRO.voltando" || ! chmod 0644 "$PONTEIRO.voltando" || ! mv -f -- "$PONTEIRO.voltando" "$PONTEIRO"; then
        falhou=1
    fi
    rm -f -- "$PONTEIRO_ANTERIOR" || true
    if [[ $SCRIPTS_TROCADOS == 1 && -d $SCRIPTS_ANTERIORES ]]; then
        rm -rf -- "$OPT_ICLASS/scripts.falhou" || true
        if [[ -e $SCRIPTS_INSTALADOS ]]; then
            mv -T -- "$SCRIPTS_INSTALADOS" "$OPT_ICLASS/scripts.falhou" || falhou=1
        fi
        mv -T -- "$SCRIPTS_ANTERIORES" "$SCRIPTS_INSTALADOS" || falhou=1
        rm -rf -- "$OPT_ICLASS/scripts.falhou" || true
    fi
    SCRIPTS_TROCADOS=0
    if [[ $UNIDADES_TROCADAS == 1 ]]; then
        for guardada in "$UNIDADES_ANTERIORES"/*; do
            [[ -f $guardada ]] || continue
            nome=${guardada##*/}
            if ! cp -p -- "$guardada" "$SYSTEMD_DIR/$nome.voltando" || ! chmod 0644 "$SYSTEMD_DIR/$nome.voltando" || ! mv -f -- "$SYSTEMD_DIR/$nome.voltando" "$SYSTEMD_DIR/$nome"; then
                falhou=1
            fi
        done
        for nome in "${UNIDADES_SEM_ANTERIOR[@]}"; do
            rm -f -- "${SYSTEMD_DIR:?}/$nome" || falhou=1
        done
        systemctl daemon-reload || falhou=1
        rm -rf -- "$UNIDADES_ANTERIORES" || true
    fi
    UNIDADES_TROCADAS=0
    return "$falhou"
}

# A versão nova foi ligada e não respondeu (ou algo falhou depois de ligá-la): volta para a
# versão de antes com os dados do backup feito antes da atualização. Sai com 3 ou 4.
voltar_para() {
    # A volta vai até o fim: nem Ctrl+C nem a conexão que cai a interrompem.
    iclass_ignorar_sinais
    FASE=voltando
    iclass_titulo "Voltando para a versão $ATUAL"
    systemctl stop "$ICLASS_SERVICO" || true
    local desfez=1 restaurou=1
    desfazer_troca || desfez=0
    if ! iclass_node "$ATUAL" backend/scripts/backup-cli.js restaurar "$BACKUP" --sim; then
        restaurou=0
        iclass_aviso "não deu para restaurar o backup $BACKUP com a versão $ATUAL; os dados ficaram como a versão $NOVA deixou."
    fi
    iclass_ligar start || true
    if iclass_esperar_saude "$ATUAL"; then
        FASE=pronto
        if [[ $restaurou == 1 ]]; then
            iclass_dizer "O IClass voltou para a versão $ATUAL, com os dados de antes da atualização."
            iclass_dizer "O que a versão $NOVA gravou ficou guardado em $DADOS/quarentena (nada foi apagado)."
        else
            iclass_dizer "O IClass voltou para a versão $ATUAL, mas com os dados como a versão $NOVA deixou."
        fi
        if [[ $desfez == 0 ]]; then
            iclass_aviso "os scripts do servidor ou as unidades do systemd da versão $ATUAL não voltaram inteiros (mensagem acima). Rode o instalar.sh da versão $ATUAL de novo para acertar."
        fi
        iclass_dizer "Para saber por que a versão $NOVA não ligou: sudo journalctl -u iclass -n 100"
        exit 3
    fi
    FASE=pronto
    iclass_falhar 4 "A versão nova ($NOVA) não respondeu e a de antes ($ATUAL) também não. O backup de antes da atualização está em $BACKUP. Veja o motivo com: sudo journalctl -u iclass -n 100, e siga o docs/SERVIDOR.md, \"Se o servidor cair\"."
}

# Se algo falhar no meio (uma mensagem do iclass_falhar ou um comando que o set -e parou),
# o IClass não fica desligado nem pela metade: liga de novo na versão de antes.
ao_sair() {
    local codigo=$?
    trap - EXIT
    iclass_ignorar_sinais
    if (( codigo == 0 )); then exit 0; fi
    # Por que parou: a mensagem de um erro (acima) ou uma interrupção (Ctrl+C, TERM).
    local motivo='parou (mensagem acima)' antes_de_trocar='parou antes de trocar a versão (mensagem acima)' no_meio='falhou no meio (mensagem acima)'
    if iclass_foi_interrompido "$codigo"; then
        motivo='foi interrompida (Ctrl+C)'
        antes_de_trocar='foi interrompida (Ctrl+C) antes de trocar a versão'
        no_meio='foi interrompida no meio (Ctrl+C)'
        printf '\nInterrompido. Pondo o IClass de volta como estava...\n' >&2
    fi
    case $FASE in
        antes)
            rm -rf -- "$SCRIPTS_NOVOS" || true
            if [[ ${ICLASS_MENSAGEM_DADA:-0} != 1 ]]; then
                printf 'ERRO: a atualização %s. Nada mudou: o IClass continua na versão %s.\n' "$motivo" "$ATUAL" >&2
            fi
            if iclass_foi_interrompido "$codigo"; then codigo=1; fi
            ;;
        parado)
            rm -rf -- "$SCRIPTS_NOVOS" || true
            iclass_ligar start > /dev/null 2>&1 || true
            printf 'ERRO: a atualização %s. Nada foi atualizado: o IClass continua na versão %s e foi ligado de novo.\n' "$antes_de_trocar" "$ATUAL" >&2
            codigo=1
            ;;
        trocando)
            if desfazer_troca; then
                iclass_ligar start > /dev/null 2>&1 || true
                printf 'ERRO: a troca para a versão %s %s. A versão, os scripts e as unidades de antes voltaram, e o IClass foi ligado de novo na versão %s, com os mesmos dados (a versão nova nem chegou a ligar).\n' "$NOVA" "$no_meio" "$ATUAL" >&2
                codigo=1
            else
                iclass_ligar start > /dev/null 2>&1 || true
                printf 'ERRO: a troca para a versão %s falhou no meio e não deu para voltar tudo sozinho (mensagens acima). Os dados não foram mexidos. Rode o instalar.sh da versão %s de novo e, se o IClass não ligar, siga o docs/SERVIDOR.md, "Se o servidor cair".\n' "$NOVA" "$ATUAL" >&2
                codigo=4
            fi
            ;;
        ligando)
            voltar_para
            ;;
        voltando)
            printf 'ERRO: a volta para a versão %s parou no meio (mensagem acima). O backup de antes da atualização está em %s. Siga o docs/SERVIDOR.md, "Se o servidor cair".\n' "$ATUAL" "$BACKUP" >&2
            codigo=4
            ;;
        pronto)
            # Já atualizado; só a limpeza das versões antigas ficou para a próxima vez.
            if iclass_foi_interrompido "$codigo" && [[ -n $NOVA && $(iclass_ler_versao "$PONTEIRO") == "$NOVA" ]]; then
                printf 'O IClass está na versão %s. A limpeza das versões antigas ficou para a próxima atualização.\n' "$NOVA" >&2
                codigo=0
            fi
            ;;
    esac
    exit "$codigo"
}

# --- principal ---------------------------------------------------------------------------

ATUAL=$(iclass_ler_versao "$PONTEIRO")
[[ -n $ATUAL ]] || iclass_falhar 'Não achei o IClass instalado neste servidor (falta /opt/iclass/programa/versao-atual.txt). Para a primeira instalação, use o instalar.sh.'
iclass_conferir_pacote "$PACOTE_ARG"
NOVA=$PACOTE_VERSAO
case $(iclass_comparar_versoes "$NOVA" "$ATUAL") in
    0) iclass_dizer "O IClass já está na versão $ATUAL. Nada a fazer."; exit 0 ;;
    -1) iclass_falhar "O pacote é da versão $NOVA, mais antiga que a instalada ($ATUAL). O atualizar.sh só passa para versões mais novas." ;;
esac

# Uma instalação, atualização ou restauração por vez (a trava fica em /run/iclass-admin e some
# quando o servidor reinicia).
iclass_travar
trap ao_sair EXIT
# Daqui em diante: a conexão que cai não para nada, Ctrl+C para num ponto seguro (comum.sh), e
# o que aparece na tela fica também em /var/log/iclass/atualizar.log.
iclass_sinais
iclass_registrar_saida atualizar

iclass_dizer "Atualizando o IClass de $ATUAL para $NOVA."
if [[ $MESMO_COM_PROVA == 0 ]]; then
    PROVAS=$(iclass_provas_em_andamento)
    if [[ -n $PROVAS && $PROVAS -gt 0 ]]; then
        iclass_falhar "Há $PROVAS prova(s) em andamento agora. Atualize quando elas terminarem (a atualização desliga o IClass por alguns minutos). Se precisar mesmo agora, rode de novo com --mesmo-com-prova. Nada mudou."
    fi
    if [[ -z $PROVAS ]] && systemctl is-active --quiet "$ICLASS_SERVICO"; then
        iclass_aviso 'não deu para saber se há prova em andamento (a rota de controle do IClass não respondeu). Seguindo.'
    fi
fi

iclass_titulo "Instalando a versão $NOVA"
iclass_extrair_pacote
preparar_scripts_novos
iclass_dizer "Versão $NOVA em $PROGRAMA/$NOVA."

iclass_titulo 'Backup antes de atualizar'
FASE=parado
systemctl stop "$ICLASS_SERVICO"
if [[ ! -d $DADOS/backups ]]; then
    # A pasta de dados é do IClass: criada como ele.
    iclass_como "$ICLASS_USUARIO" mkdir -p -- "$DADOS/backups"
fi
if ! SAIDA_BACKUP=$(iclass_node "$ATUAL" backend/scripts/backup-cli.js criar --dados --destino "$DADOS/backups" 2>&1); then
    printf '%s\n' "$SAIDA_BACKUP"
    FASE=antes
    rm -rf -- "$SCRIPTS_NOVOS"
    iclass_ligar start || true
    iclass_falhar "O backup antes de atualizar falhou, então nada foi atualizado: o IClass continua na versão $ATUAL (ligado de novo)."
fi
printf '%s\n' "$SAIDA_BACKUP"
while IFS= read -r LINHA; do
    if [[ $LINHA =~ ^Backup\ criado:\ (.+)\ \([^\)]*\)\.$ ]]; then
        BACKUP=${BASH_REMATCH[1]}
    fi
done <<< "$SAIDA_BACKUP"
if [[ -z $BACKUP || ! -f $BACKUP ]]; then
    FASE=antes
    rm -rf -- "$SCRIPTS_NOVOS"
    iclass_ligar start || true
    iclass_falhar "Não achei o arquivo do backup antes de atualizar, então nada foi atualizado: o IClass continua na versão $ATUAL (ligado de novo)."
fi
iclass_gravar_atomico "$REGISTRO_ATUALIZACAO" 0644 < <(printf 'de=%s\npara=%s\nbackup=%s\nem=%s\n' "$ATUAL" "$NOVA" "$BACKUP" "$(iclass_agora_utc)")

iclass_titulo "Trocando para a versão $NOVA"
FASE=trocando
iclass_gravar_atomico "$PONTEIRO_ANTERIOR" 0644 < <(printf '%s\n' "$ATUAL")
iclass_gravar_atomico "$PONTEIRO" 0644 < <(printf '%s\n' "$NOVA")
trocar_scripts_e_unidades

FASE=ligando
iclass_ligar start
iclass_dizer "Esperando o IClass $NOVA responder..."
if ! iclass_esperar_saude "$NOVA"; then
    iclass_aviso "a versão $NOVA não respondeu."
    voltar_para
fi

FASE=pronto
rm -rf -- "$SCRIPTS_ANTERIORES" "$UNIDADES_ANTERIORES"
limpar_versoes "$NOVA" "$ATUAL"
iclass_titulo 'Pronto'
iclass_dizer "O IClass está na versão $NOVA."
iclass_dizer "O backup de antes da atualização ficou em $BACKUP."
