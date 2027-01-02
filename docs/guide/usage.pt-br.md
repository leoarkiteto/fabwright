[English](usage.md) · **Português (Brasil)**

# Uso

Para exemplos completos com cada comando que você digita, veja os [casos de uso](use-cases.pt-br.md) e o [passo a passo em monorepo](monorepo-walkthrough.pt-br.md).

## Inicie um workflow

```text
/fabwright:start <pedido de desenvolvimento>
/fabwright:start --mode standard <pedido>     # força um modo; o motivo é registrado
```

1. O orquestrador (o Claude, na sua conversa principal) cria um workflow em `.fabwright/workflows/<id>/`.
2. Ele inspeciona o código relevante e pontua dez dimensões da rubrica (0-2 cada, com evidências).
3. O `fabwright-state classify` calcula o modo:
   - QUICK abaixo de 5;
   - STANDARD a partir de 5;
   - FULL-SPEC a partir de 12, ou sempre que `architecturalImpact` tiver nota 2.
4. Ele também registra as áreas de segurança que a mudança toca. Cada uma vira um critério de aceitação obrigatório `Security (<área>): …` no plano, que o revisor de código verifica.
5. Você vê o modo e o motivo. Se a confiança for baixa, você é solicitado a confirmá-lo.

O slash command precisa estar no **início** da sua mensagem. Caso contrário, nenhuma skill é executada.

## Os três modos

Diagramas passo a passo de cada modo estão em [diagramas de workflow](workflows.pt-br.md).

| Modo | Fluxo | Revisões (padrão) |
|---|---|---|
| QUICK | implementar → validar → relatório | revisão de código apenas se a mudança tocar código compartilhado ou uma dimensão de risco tiver nota 2 |
| STANDARD | plano (`plan.md`, DAG de tarefas) → workers em paralelo onde seus escopos de arquivos não se sobrepõem → validar → revisar → retrabalho (no máximo 3 rodadas) → integrar → validação final → relatório | revisão de código sempre; revisão de arquitetura em caso de risco |
| FULL-SPEC | discovery → especificação → plano → revisão de arquitetura do plano → execução STANDARD contra os IDs de requisitos da spec | revisões de código e de arquitetura sempre |

Os **workers** rodam como subagentes, com um brief que lista seus arquivos, critérios de aceite e comandos de validação:
- `fabwright:frontend-worker`;
- `fabwright:backend-worker`;
- `fabwright:qa-worker`;
- `fabwright:devops-worker` (nunca faz deploy).

Por padrão usam Sonnet. Os **revisores** (`fabwright:code-reviewer`, `fabwright:architecture-reviewer`) usam Opus por padrão e nunca revisam o próprio trabalho. Altere os modelos em [configuração](configuration.pt-br.md).

**Pesquisa.** Quando o trabalho depende de uma API de framework ou biblioteca que muda entre versões (por exemplo, cache no Next.js), o orquestrador pode antes enviar perguntas concretas ao `fabwright:research-worker`. Ele usa Haiku por padrão, apenas lê o repositório e a web, fixa as versões a partir do seu manifest e lockfile e devolve uma nota com as fontes. A nota é salva em `.fabwright/workflows/<id>/research/` e suas conclusões chegam aos workers pelos briefs; os próprios workers nunca usam a web. O Claude Code pede sua permissão para as buscas e acessos à web, como de costume. Se você usa o servidor MCP [Context7](https://github.com/upstash/context7), conecte o conector Context7 do claude.ai ou registre-o localmente com o nome `context7` (por exemplo `claude mcp add --transport http context7 https://mcp.context7.com/mcp`), e o pesquisador o usa para achar a API certa mais rápido; ele ainda confirma cada resposta na documentação oficial, porque o conteúdo do Context7 é mantido pela comunidade. O kit não instala o Context7. Para desligar a pesquisa, defina `"roles": { "research-worker": { "enabled": false } }`.

**Design (Figma ou screenshots).** Quando o seu pedido cita um link do Figma ou uma imagem do repositório, o orquestrador primeiro envia o `fabwright:design-worker` para lê-lo. Ele usa Sonnet por padrão, lê os frames pelo servidor MCP do Figma ou lê as imagens, mapeia o design para os tokens do seu tema e os componentes existentes e lista o que o design deixa de fora. A nota é salva em `.fabwright/workflows/<id>/design/`, os screenshots dos frames são baixados ao lado dela, e workers e revisores recebem os dois pelos briefs; os workers nunca chamam o Figma. O que saber:
- **Cite o design no pedido.** Um link do Figma com `node-id`, ou um caminho como `docs/design/orders-filter.png`. O kit não procura designs que você não citou. Uma imagem colada no chat não basta: o workflow pausa e pede que você a salve no repositório.
- **As lacunas voltam para você.** Um estado que falta (erro, loading, vazio) ou um asset faz o workflow perguntar; uma cor sem token no tema é mapeada ou ganha uma task, nunca fica fixa no código.
- **Figma.** Instale o plugin da Figma (`claude plugin install figma@claude-plugins-official`) ou adicione o servidor (`claude mcp add --transport http figma https://mcp.figma.com/mcp`). É preciso um seat Dev ou Full em plano pago; com seat View (20 chamadas por mês), exporte PNGs para o repositório. Sem as ferramentas do Figma, o workflow pede os PNGs exportados.
- **Conferência visual.** Com o servidor Playwright MCP instalado e o app rodando, o verifier compara os estados do design com screenshots do app (abaixo). Caso contrário, o relatório final lista essa conferência para você fazer.

Para desligar, defina `"roles": { "design-worker": { "enabled": false } }`; os designs citados passam a ser lidos de PNGs exportados pelo próprio orquestrador.

**Conferindo o app rodando.** Se você tem o servidor Playwright MCP, o orquestrador pode planejar critérios que o `fabwright:verifier` confere no seu app web rodando: estados que nenhum teste cobre, como uma lista vazia ou uma mensagem de erro, e os estados de um design citado. Você não pede; o plano manda para ele todo critério de página que nenhum teste cobre, um por página. No fim, o verifier abre o app num navegador headless, segue os passos do plano e salva um snapshot e um screenshot por critério. É a observação de um modelo, não um teste, e o relatório final diz isso. Um critério que ele não observou bloqueia a conclusão até ser corrigido ou você aceitá-lo. O Fabwright nunca inicia o seu app: suba o servidor de desenvolvimento você mesmo, ou o orquestrador vai pedir.
- **Páginas com login.** O navegador do verifier não é o seu: a sua sessão não é herdada. A aprovação do plano pergunta como ele vai ter uma, normalmente uma conta de teste num arquivo de segredos que o servidor Playwright MCP lê: o verifier digita só os nomes dos segredos, e o servidor preenche os valores. Nunca cole credenciais na conversa: o workflow as recusa.
- **Cada execução começa com um preflight.** A página precisa renderizar, e a verificação de login do plano precisa passar. Se não, a execução para como `blocked`, com o motivo, antes de qualquer critério. Depois de duas execuções seguidas que não observaram nada, o orquestrador para e pergunta a você.
- **Ordem.** O `build` e o `e2e` finais rodam depois do verifier, para que um build de produção não derrube o servidor de desenvolvimento que ele está olhando.

Instalação, flags e limites: [Configuração](configuration.pt-br.md#verifier-conferindo-o-app-rodando).

## As convenções e skills do seu repositório

Os workers seguem os arquivos `CLAUDE.md` e de regras que valem para o código que eles alteram. Se o repositório guarda convenções como skills em `.claude/skills/` (por exemplo, como se escrevem um componente, suas stories e seus testes), o orquestrador lista as que se aplicam no brief de cada tarefa, e o worker as lê antes de escrever código. No QUICK, e em uma tarefa pequena que o próprio orquestrador implementa, é ele quem as lê. Workers não conseguem invocar skills, então uma skill é seguida como texto: um passo que precisa de uma ferramenta que o worker não tem, de uma chamada ao Figma ou de um arquivo fora do escopo da tarefa é pulado e aparece como limitação no relatório. Citar a skill no `CLAUDE.md` junto dos caminhos que ela cobre aumenta a chance de ela ser escolhida.

## Pausar e retomar

Um workflow para e diz exatamente o que precisa quando:
- precisa da sua resposta ou aprovação;
- precisa de uma sessão de discovery;
- falta uma dependência externa;
- as rodadas de revisão se esgotaram (escalonamento).

A espera é registrada como `blockedOn` no manifest.

```text
/fabwright:resume                                   # o único workflow ativo
/fabwright:resume wf-20261110-order-filters sim, use a API existente
```

- A retomada funciona em uma nova sessão, porque o estado fica em arquivos, não na conversa.
- Tarefas interrompidas (`running` quando uma sessão terminou) são conferidas contra `git status` / `git diff` antes de serem tentadas de novo.
- No início da sessão, um hook lista os workflows inacabados. O Claude os menciona, mas não os retoma por conta própria.
- Quando o Claude Code compacta a conversa no meio de um workflow, o hook lembra o orquestrador de onde ele estava (próximo passo e playbook), para que ele continue sem um `/fabwright:resume`.
- `/fabwright:status [ID]` mostra todos os workflows e o próximo passo dos ativos, e as issues não resolvidas de todos os workflows, sem alterar nada.
- **Para abandonar um workflow,** por exemplo para reformular o pedido, peça ao Claude para cancelá-lo, ou execute `fabwright-state transition <id> cancelled --reason "…" --user-approved`. Workflows cancelados são finais e deixam de aparecer como ativos. O código já alterado permanece na árvore de trabalho.

## FULL-SPEC: discovery e especificação

- **Discovery.** O Fabwright entrevista você em rodadas de perguntas numeradas, cada uma com uma resposta recomendada, e você responde com `/fabwright:resume <respostas>`.
  - Os termos que você define vão para o `GLOSSARY.md`. As decisões difíceis de reverter, surpreendentes e com alternativas reais viram ADRs em `docs/adr/`. Muitos pedidos não precisam de ADR. Se o repositório não tem nenhum dos dois, o Fabwright pergunta antes de criá-los.
  - O Fabwright confere as evidências: mudanças em `GLOSSARY.md` e nos ADRs desde o início do workflow, mais um `discovery-summary.md` sem perguntas bloqueantes.
  - Com `discovery.provider: "grill-with-docs"`, o workflow pausa e pede que você digite `/grill-with-docs` (só você pode iniciar essa skill). Responda às perguntas até ela terminar e então execute `/fabwright:resume`. Se a skill não estiver instalada, `discovery.whenUnavailable` decide: `ask` (padrão), `native` ou `stop`.
- **Especificação.**
  - Com o Spec Kit 1.x inicializado, o workflow usa `speckit-specify`, `speckit-clarify` e `speckit-plan`. O Fabwright adiciona escopo, NFRs e um mapeamento de critérios de aceite no `plan.md`.
  - Caso contrário, usa seu template local (`spec.md` com IDs `FR-n`, `NFR-n` e `AC-n`).
  - Em ambos os casos, `fabwright-state spec-check` precisa passar antes do planejamento, e todo requisito funcional precisa ser coberto por uma tarefa.

## Diagramas no plano e na spec

Quando uma mudança abrange vários componentes, ou altera uma interface, uma máquina de estados ou um modelo de dados, o `plan.md` e o `spec.md` local ganham uma seção opcional `## Diagrams` com um a três diagramas [Mermaid](https://mermaid.js.org/). O GitHub, o VS Code e a maioria dos visualizadores de Markdown os exibem já desenhados. Mudanças pequenas não têm diagramas, e o QUICK não tem plano.

- Os diagramas são ilustrativos. O texto continua sendo o plano oficial: se um diagrama discordar dele, o texto vale e o diagrama é corrigido. O orquestrador confere cada diagrama com o texto antes de registrar o plano ou a spec. No FULL-SPEC, o revisor de arquitetura os confere de novo durante a revisão do plano.
- Quando você é chamado a aprovar a spec ou o plano, os diagramas aparecem junto com o resumo, para que você pegue um diagrama errado antes de qualquer código ser escrito.
- Só são usados `flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram` e `classDiagram`, sem estilização, para que os diagramas também sirvam de entrada para outras ferramentas.

**Versão interativa (opcional).** O [Archify](https://github.com/tt-a1i/archify) é uma skill de agente que transforma Mermaid em HTML interativo e autocontido. O kit não o instala nem o chama. Se você o tiver instalado, peça ao Claude **fora de um workflow ativo** (depois que o workflow terminar, ou antes de retomar um pausado), para que os arquivos dele não entrem na mudança do workflow. Por exemplo: "Use o Archify para transformar o diagrama de sequência de `.fabwright/workflows/<id>/plan.md` em um diagrama interativo." Antes disso:

- O Archify escreve em `.archify/` no seu repositório. Adicione essa pasta ao `.gitignore`.
- A checagem de entrega dele usa um navegador real, então precisa do Chrome ou do Chromium instalado.
- Toda entrega verifica atualizações do Archify pela rede. Defina `ARCHIFY_UPDATE_CHECK_DISABLED=1` para desligar isso.
- O Archify refaz o diagrama a partir do Mermaid em vez de convertê-lo mecanicamente. Compare o resultado com o plano antes de compartilhá-lo.

## O que você recebe no final

`.fabwright/workflows/<id>/final-report.md`, que cobre:
- o que mudou, arquivo por arquivo;
- os resultados de validação: cada comando como passou, falhou ou foi pulado, com o motivo. "Não configurado" nunca aparece como passou. Uma verificação que já passou no mesmo código não roda de novo, e uma verificação rodada com os placeholders de `validation.env` diz isso. Numa correção de bug, uma linha `regression` diz se o novo teste falha sem o fix (`red-check`);
- os testes existentes que o workflow mudou, removeu ou desativou, cada um com o motivo. Leia estes primeiro: depois de uma mudança assim, uma suíte que passa não mostra mais que o comportamento antigo continua valendo;
- os resultados das revisões, e se cada revisão foi independente;
- issues em aberto com sua severidade;
- qualquer coisa que o orquestrador precisou fazer por conta própria;
- **When you open the PR**: as verificações de CI a acompanhar, os critérios que ninguém conferiu num app rodando, e as issues em aberto que vale apontar para quem revisar o PR.

O relatório precisa bater com o estado do workflow: o Fabwright se recusa a concluir um workflow cujo relatório foi escrito antes da última decisão, ou que deixa de fora uma issue em aberto.

O workflow nunca faz commit, push ou deploy, e permanece na branch em que você está, a menos que você ou o `CLAUDE.md` do repositório peçam outra. Se arquivos rastreados tiverem mudanças não commitadas no início, ele avisa, porque a revisão as leria como parte da mudança. Ele diz o que está pronto e deixa isso com você.

## Entregando: branch, commit e pull request

Um workflow deixa suas mudanças sem commit na branch em que você estava. O `/fabwright:deliver [id]` transforma um workflow concluído em uma branch, um commit, um push e um pull request em rascunho ([ADR-0033](../adr/0033-deliver-a-completed-workflow-as-a-branch-and-pull-request.md), em inglês):

- **Ele planeja antes e não muda nada** até você aprovar. O plano mostra a branch, os arquivos, a mensagem de commit, o remote e o pull request. O Claude Code também pergunta antes de o plano aprovado rodar: o `/fabwright:init` adiciona uma regra `ask` para isso.
- **Branch.** Na `main` (a branch padrão do remote) ou numa branch de `delivery.protectedBranches`, ele cria uma: `spk-994-<slug>` com referência de ticket, `fabwright/<slug>` sem. Em qualquer outra branch, faz o commit nela.
- **Referência do ticket.** Passe com `/fabwright:start --ref SPK-994 …`, ou deixe o `/fabwright:deliver` propor a chave que encontrar no pedido. Ela vai para o nome da branch e o título do PR, que é como o Linear, o Jira e o GitHub ligam o PR. O Fabwright não chama nenhum tracker.
- **Só os arquivos do workflow.** Os arquivos que as tarefas mudaram entram no commit, e também o glossário e os ADRs alterados desde o início do workflow, quando ele teve discovery. Arquivos que já tinham mudanças antes do workflow, mudanças que nenhuma tarefa declarou, `.env` e outros caminhos protegidos ficam de fora. O plano lista esses arquivos, e você pode incluir um não declarado.
- **Um commit.** A mensagem segue a convenção do repositório quando o `CLAUDE.md` define uma. Nunca faz push com force, nem para uma branch protegida.
- **Pull request.** Aberto com `gh` ou `glab` quando o remote está no GitHub ou no GitLab e a CLI está autenticada, em rascunho por padrão. A descrição vem do relatório final. Caso contrário, a entrega para depois do push e salva o título e o corpo para você colar.
- **Se um passo falhar** (um hook de pre-commit, sem rede, autenticação), o que já foi feito continua feito. Corrija a causa e rode `/fabwright:deliver` de novo: ele planeja só o que falta.
- **O relatório final** ganha uma seção Delivery com a branch, o commit e o link do PR.

Configuração: `delivery` na [configuração](configuration.pt-br.md). Pela CLI: `fabwright-state deliver ID` (plano), `deliver ID --approve HASH`, `ref ID [R | --clear]`.

## Execuções sem supervisão

Para um serviço que inicia o Fabwright sem você, por exemplo a partir de issues de um tracker. Vem desligado por padrão, e nenhum modelo rodou um workflow assim ainda ([ADR-0042](../adr/0042-let-a-policy-approve-plans-and-delivery-in-unattended-runs.md), em inglês). Ligue no seu próprio terminal, para um checkout:

```bash
fabwright-state autonomy on     # off desliga; sem argumento, mostra o estado
```

- **O que segue sem você,** nos workflows iniciados a partir daí: mudanças QUICK, o plano de um workflow STANDARD e uma entrega que abre um pull request em rascunho. O pull request diz que ninguém leu o plano.
- **O que ainda espera por você:** FULL-SPEC, dúvidas sobre comportamento ou escopo, áreas de segurança, confiança baixa, riscos aceitos, verificações que falham e comandos de validação novos. O Fabwright registra o que precisa e para; continue com `/fabwright:resume <id> <resposta>`. Ele nunca faz merge.
- **A entrega continua sendo um passo separado.** O serviço executa `/fabwright:deliver <id>` depois que o workflow conclui.
- **Isole cada execução.** Uma issue é texto de outra pessoa, e ninguém lê o plano que saiu dela. Use um container, credenciais só para aquele repositório, nenhum segredo de produção e um limite de tempo e custo.

## Após a conclusão: follow-ups

Um workflow pode terminar com issues em aberto, por exemplo achados de revisão que não eram obrigatórios e não foram corrigidos na rodada extra ([configuração](configuration.pt-br.md)). Eles ficam registrados no manifest (`fabwright-state show <id>`) e listados no relatório final com um pedido pronto para colar.

- Um workflow `completed` é final. O `/fabwright:resume` não o reabre.
- **Para corrigir os follow-ups com o Fabwright**, faça commit da mudança concluída primeiro (o `/fabwright:deliver` faz isso), ou stash, para que o diff do novo workflow contenha só as correções. Depois cole o pedido do fim do relatório final, por exemplo `/fabwright:start --follows wf-…:I1,I2 Corrigir as issues I1, I2 do workflow wf-…: …`. Ele é classificado como qualquer pedido, geralmente QUICK. Você ganha validação, os guards e, quando o risco pede, uma revisão.
- **O `--follows` liga os dois workflows.** Enquanto o novo roda, o anterior mostra `I1 open → being fixed in wf-…`, e nenhum outro workflow pode pegar a mesma issue. Quando o novo termina, o Fabwright marca as issues como `resolved` no workflow anterior ("fixed in wf-…") e acrescenta uma seção **Follow-up status** ao fim do relatório final dele; assim, ao ler aquele relatório, você vê o que foi corrigido depois. Se o novo workflow for cancelado, as issues voltam a ficar abertas. Uma issue que acabou não sendo corrigida é devolvida antes da conclusão (`fabwright-state follows <id> --drop wf-…:I2`).
- **`fabwright-state issues`** lista as issues não resolvidas de todos os workflows, inclusive os arquivados, com o workflow que está corrigindo cada uma. `--all` inclui as resolvidas e as aceitas. O `/fabwright:status` mostra a mesma lista.
- **Para corrigi-los sem o Fabwright**, peça diretamente ao Claude, sem slash command. Isso serve para mudanças pequenas, mas nenhum workflow está ativo: nada é rastreado, os guards ficam inativos e não há revisão independente.

## Arquivando workflows concluídos

Cada workflow mantém sua pasta em `.fabwright/workflows/`. Com o tempo, os concluídos lotam o `/fabwright:status`. O `/fabwright:archive` move os workflows concluídos e cancelados para `.fabwright/workflows/.archive/<id>/`:

- Ele mostra o que moveria e pergunta antes. Um workflow arquivado deixa de aparecer no `/fabwright:status` e no início da sessão, mas `fabwright-state show <id>`, `fabwright-state issues` e `fabwright-state list --archived` continuam lendo-o, e `/fabwright:archive --restore <id>` o traz de volta.
- Um workflow com issues não resolvidas é pulado, para que seus follow-ups não sejam esquecidos: inicie um follow-up, ou arquive mesmo assim se você disser. Um cuja issue está sendo corrigida por outro workflow espera esse workflow terminar. Um workflow `failed` ainda pode ser retomado, então ele é cancelado antes.
- `/fabwright:archive --delete <id>` apaga de vez a pasta de um workflow concluído, depois de uma confirmação à parte.
- `.archive/` fica dentro de `.fabwright/workflows/`, que o bloco do `.gitignore` criado pelo `/fabwright:init` já ignora. Se você faz commit dos workflows, faça commit da mudança também.

Os mesmos comandos sem skill: `fabwright-state archive (ID… | --all) [--dry-run] [--user-approved]`, `restore ID`, `delete ID… --user-approved`.

## Rodando um workflow em um worktree próprio

Enquanto roda, um workflow altera a sua árvore de trabalho. Para continuar trabalhando no seu checkout nesse meio-tempo, ou para rodar dois workflows lado a lado, inicie a sessão em um [git worktree](https://code.claude.com/docs/en/worktrees): uma segunda pasta com arquivos e branch próprios, que compartilha o histórico do repositório.

Isso coloca a **sessão inteira** em um worktree. Não é o isolamento por worktree em cada tarefa, que o kit deixa desligado (ADR-0007): dentro do worktree, o workflow roda exatamente como de costume.

**Quando vale a pena.** Só quando duas coisas precisam rodar ao mesmo tempo, como um workflow longo e o seu próprio trabalho, ou dois workflows. Um worktree começa sem dependências, então você as instala de novo para fazer o build ou subir o app lá, e a branch dele não pode ser usada no checkout principal até você remover o worktree. Para um workflow por vez, crie uma branch (`git checkout -b feat/…`) e rode o workflow no seu checkout normal.

**Antes de começar.**
- **Faça commit e push do `.fabwright/config.json`.** Por padrão, o Claude Code cria o worktree a partir da branch padrão do remoto (`worktree.baseRef: "fresh"`); com `"worktree": { "baseRef": "head" }` nas suas configurações, basta o commit local. Um worktree sem a config roda o workflow com os padrões, então os seus comandos de validação ficam de fora. O Fabwright nunca usa o `.fabwright/` do checkout principal em que o worktree está: cada worktree guarda os próprios workflows.
- Adicione `.claude/worktrees/` ao `.gitignore`.
- Arquivos ignorados pelo git (`.env`, `node_modules`, saída de build) não existem em um worktree novo. Liste os que devem ser copiados, como o `.env`, em um arquivo `.worktreeinclude` na raiz (sintaxe do `.gitignore`) e instale as dependências no worktree antes de o workflow validar.

**Execute.**

```bash
claude --worktree order-filters        # cria .claude/worktrees/order-filters na branch worktree-order-filters
```

```text
/fabwright:start <pedido de desenvolvimento>
```

**Pausar e retomar.** O estado do workflow (`.fabwright/workflows/`) é ignorado pelo git, então existe só na pasta do worktree. O seu checkout principal não o enxerga, e o aviso de início de sessão de lá não o lista.
- Dê um nome ao worktree. Ao sair, o Claude Code remove um worktree sem nome quando ele não tem alterações não commitadas nem commits novos, e arquivos ignorados, como o estado do workflow, não contam como alteração.
- Ao sair com um workflow pausado, escolha **manter** o worktree. Removê-lo apaga a branch e o estado do workflow.
- Para voltar, execute `claude --worktree <nome> --resume <session-id>` a partir do checkout principal (o ID da sessão aparece ao sair). Para uma sessão nova, abra o Claude Code dentro da pasta do worktree (`cd .claude/worktrees/<nome> && claude`) e execute `/fabwright:resume`.

**No final.** O workflow também não faz commit no worktree. Revise a mudança lá e renomeie a branch se quiser (`git branch -m worktree-order-filters feat/order-filters`). Depois, execute `/fabwright:deliver` no worktree, que faz o commit nessa branch, ou faça o commit, o push e abra o pull request você mesmo. Depois saia e remova o worktree, ou execute `git worktree remove .claude/worktrees/<nome>` a partir do checkout principal.

Workflows em worktrees diferentes não enxergam as mudanças uns dos outros. Se dois deles mexerem nos mesmos arquivos, o conflito aparece quando você fizer o merge da segunda branch.

## Inspecionando o estado você mesmo

Estes comandos são somente leitura, dentro do Claude Code ou a partir de um terminal via `<plugin>/bin/fabwright-state`:

```bash
fabwright-state list                  # todos os workflows
fabwright-state show [ID]             # resumo + próxima ação
fabwright-state validate [ID]         # validade do manifest e da config
fabwright-state config                # configuração efetiva, uma linha por ajuste (--full: JSON)
fabwright-state providers             # detecção do /grill-with-docs e do Spec Kit
```

Nunca edite o `manifest.json` à mão. O hook de guard bloqueia isso durante workflows, e o `fabwright-state` se recusa a carregar um manifest inválido.
