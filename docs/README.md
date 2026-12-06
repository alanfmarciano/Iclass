# Documentação de Engenharia — IClass V3

LMS **local-first** para sala de aula. Backend **Express + SQLite** (regras de negócio no servidor) e interface **React + Vite + Tailwind**. Roda **100% local**, sem internet.

Esta pasta reúne o **padrão de desenvolvimento** do projeto: o que ler antes de codar, quais convenções seguir e como validar o resultado. Não é documentação de usuário final: o manual de quem usa (professor, aluno e técnico de TI) é a **Ajuda** dentro do IClass (veja [Manual de uso (Ajuda)](#manual-de-uso-ajuda)).

---

## Comece por aqui

| Documento | Para quê |
|-----------|----------|
| [AI_CONTEXT_MELHORADO.md](./AI_CONTEXT_MELHORADO.md) | **Fonte de verdade** do produto — propósito, regras e visão. Ler antes de qualquer alteração. |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Fluxo de trabalho, como rodar, padrão de commits e definição de "pronto". |
| [ARQUITETURA.md](./ARQUITETURA.md) | Camadas, fluxo de dados e decisões arquiteturais (server-authoritative). |
| [PADROES_CODIGO.md](./PADROES_CODIGO.md) | Convenções de código, nomenclatura e estrutura de pastas. |
| [MODELO_DADOS.md](./MODELO_DADOS.md) | Coleções em `db.memory`, persistência e compatibilidade retroativa. |
| [API.md](./API.md) | Convenções de rotas, autenticação e formato de resposta/erro. |
| [SEGURANCA.md](./SEGURANCA.md) | Regras de segurança server-authoritative e histórico de correções. |
| [TESTES.md](./TESTES.md) | Estratégia de testes (backend, web, E2E) e como rodar. |
| [PADROES_UI.md](./PADROES_UI.md) | Design system, tokens, acessibilidade e responsividade. |

### Documentos de referência de feature (mantidos)

- [IDENTIDADE_WHITE_LABEL.md](./IDENTIDADE_WHITE_LABEL.md) — modelo white-label Sistema → Escola → Curso.
- [OPERACAO_SEGURANCA_TESTES.md](./OPERACAO_SEGURANCA_TESTES.md) — operação, backup e recuperação.
- [ESPECIFICACAO_UI_PROVAS.md](./ESPECIFICACAO_UI_PROVAS.md) — spec detalhada da UI do módulo de provas.
- [PLANO_UIUX.md](./PLANO_UIUX.md) — linguagem visual flagship das telas.
- [MANUAL_NOVAS_UNIDADES_REVISADO.md](./MANUAL_NOVAS_UNIDADES_REVISADO.md) — padrão de criação de conteúdo pedagógico.
- [roteiro-windows-fase3.md](./roteiro-windows-fase3.md) — roteiro único da sessão no Windows do Alan (fases 2 e 3, versão 3.1.0), com a lista do que só se confere no Windows.
- [notas-para-o-alan-fase3.md](./notas-para-o-alan-fase3.md) — o que muda na 3.1.0, em português simples, para o Alan.

### Histórico

Planos concluídos, relatórios de teste datados e mockups ficam em [`docs/arquivo/`](./arquivo/). São mantidos como registro, mas **não** representam o estado atual do sistema.

---

## Menu do IClass (pacote)

Na escola, o IClass é instalado pelo pacote do Windows (**Instalar IClass.cmd**, que já traz o Node e a interface compilada; passo a passo em **Ajuda > Instalação e rede** e no `Guia de instalação.html` do pacote). O atalho **IClass** abre o menu do launcher em Node (`backend/scripts/launcher.js`):

`[1]` Ligar o IClass, `[2]` Desligar, `[3]` Reiniciar, `[4]` Fazer backup agora, `[5]` Restaurar um backup, `[6]` Endereço para os alunos, `[7]` Redefinir a senha do administrador, `[8]` Modo demonstração (porta 3100), `[9]` Ligar junto com o Windows (só na instalação pelo pacote), `[V]` Voltar para a versão anterior (quando há uma guardada), `[0]` Sair.

Os mesmos comandos funcionam sem o menu: `node backend/scripts/launcher.js status` (ou `iniciar`, `parar`, `backup`, `restaurar`, `senha`, `endereco`, `demonstracao`; `--help` lista tudo). O `npm run test:docs` confere esta lista com o `launcher.js`.

## Início rápido (Windows)

Na pasta do código (como o IClass era instalado antes do pacote), com o Node.js 20.19+ instalado, dê um duplo clique em **`ligarIclassV3.bat`** e use o menu:

1. Opção **[4] Instalar Dependências e Compilar Interface** (primeira vez, ou quando mudar a interface).
2. Opção **[1] Iniciar Servidor** — abre `http://localhost:3000`.

Outras opções: `[2]` parar, `[3]` reiniciar, `[5]` instalar, compilar e abrir o modo administrativo, `[6]` modo demonstração, `[7]` fazer backup (ZIP do projeto), `[8]` central de testes, `[S]` redefinir senha do administrador, `[9]` sair.

O `npm run test:docs` confere esta lista com o menu do `ligarIclassV3.bat`. Não ligue a pasta do código e o IClass do pacote ao mesmo tempo: os dois usam a porta 3000.

## Manual de uso (Ajuda)

O manual para quem usa o IClass fica dentro do próprio sistema: item **Ajuda** no menu do painel (`/ajuda`) e, para o aluno, `/ajuda/aluno`, que abre sem login (link "Problemas para entrar?" na tela de entrada). Os textos estão em [`web/src/features/help/conteudo/`](../web/src/features/help/conteudo/): manual do professor (`instrutor.md`), do aluno (`aluno.md`), instalação e rede para o técnico de TI, perguntas frequentes e problemas. As Novidades de cada versão vêm do [`CHANGELOG.md`](../CHANGELOG.md).

Para quem gera apostila em HTML com partes interativas (exercício, simulador), pessoa ou programa: [GUIA_MATERIAL_WEB.md](./GUIA_MATERIAL_WEB.md) — a pasta da unidade que a importação aceita, o que cada apostila leva, o que não funciona na área protegida do leitor, o aviso de progresso ao IClass, os limites e a lista de conferência.

## Início rápido (linha de comando)

```bash
npm run setup     # instala backend + web (uma vez)
npm run build     # gera web/dist
npm start         # Express serve API + interface em http://localhost:3000
```

Modo desenvolvimento com hot-reload da interface:

```bash
npm start         # terminal 1 — backend (porta 3000)
npm run dev:web   # terminal 2 — interface (porta 5173, proxy /api -> 3000)
```

Requer **Node.js 20.19+**.
