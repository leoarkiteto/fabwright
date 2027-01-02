[English](workflows.md) · **Português (Brasil)**

# Diagramas de workflow

Estes diagramas seguem os procedimentos de runtime em `plugins/fabwright/core/workflows/` (`quick.md`, `standard.md`, `full-spec.md`, `execution.md`, `review.md`) e a skill `/fabwright:deliver`. Se um diagrama e um procedimento discordarem, o procedimento está certo.

**Legenda**
- Caixas arredondadas são **status** do workflow, como armazenados no manifest.
- ⏸ marca uma **pausa para você**. O workflow registra `blockedOn`, diz exatamente o que precisa, e você continua com `/fabwright:resume [id] <resposta>`.
- Qualquer etapa também pode pausar quando precisa de uma decisão que não aparece aqui, por exemplo um comando que precisa da sua aprovação ou uma negação do guard.

## 1. Classificação: qual modo roda

O modo é o **takt** do pedido: o ritmo em que todo o workflow dele roda.

```mermaid
flowchart TD
    A["/fabwright:start pedido"] --> B["Inspeção do repositório<br/>somente leitura"]
    B --> C["Pontuar a rubrica:<br/>10 dimensões, 0–2 cada"]
    C --> D{"Total ≥ 12, ou<br/>architecturalImpact = 2?"}
    D -- sim --> FS["FULL-SPEC"]
    D -- não --> E{"Total ≥ 5?"}
    E -- sim --> ST["STANDARD"]
    E -- não --> Q["QUICK"]
    C -. "confiança baixa" .-> U[/"⏸ Confirmar o modo"/]
```

[Versão interativa](../diagrams/classification.pt-br.html)

- Os limiares e as dimensões de escalonamento vêm de `classification` na config. Os defaults são os mostrados acima.
- `--mode quick|standard|full_spec` força um modo, e o modo forçado é registrado com o motivo.
- A classificação também lista as áreas de segurança que a mudança toca (`securityAreas`: injection, authentication, authorization, data, api, web, code, dependencies, ai). Elas não mudam o modo. Cada uma precisa de um critério de aceitação de tarefa `Security (<área>): …`, ou o `fabwright-state tasks` recusa o plano (ADR-0020).
- A incerteza só conta quando o repositório não consegue resolvê-la. Um pedido que explicita suas decisões pontua menos: na fase 9, a mesma funcionalidade pontuou FULL-SPEC 15 quando descrita de forma vaga e STANDARD 10 depois que suas decisões foram explicitadas.

## 2. QUICK

Mudanças pequenas e isoladas. Não há documento de plano nem delegação: o próprio orquestrador implementa a mudança.

```mermaid
flowchart TD
    S(["classifying"]) --> A["Análise focada:<br/>código alvo, chamadores, testes,<br/>skills do projeto que se aplicam"]
    A --> B{"Ainda é QUICK?"}
    B -- não --> ESC["Reclassificar, ou escalar<br/>para STANDARD (avisar o usuário)"]
    B -- sim --> RQ{"Depende de uma API externa,<br/>ou cita um design?"}
    RQ -- sim --> RB["Um brief curto cada:<br/>research-worker / design-worker<br/>(notas somente leitura)"]
    RB --> T
    RQ -- não --> T["Definir a tarefa única T1:<br/>escopo e critérios de aceite"]
    T --> X(["executing"])
    X --> I["O orquestrador implementa<br/>na thread principal"]
    I --> V["Rodar os comandos de validação<br/>e registrar cada resultado"]
    V --> F{"Falhando por causa<br/>da mudança?"}
    F -- sim --> I
    F -- não --> R{"Código compartilhado ou risco?<br/>(review.code.quick = on_shared_code)"}
    R -- sim --> RV(["reviewing:<br/>code-reviewer independente"])
    R -- não --> IN(["integrating"])
    RV --> IN
    IN --> FIN["Validação final, verifier se previsto,<br/>relatório final curto"]
    FIN --> C(["completed"])
    C -. "opcional" .-> DP["/fabwright:deliver:<br/>planeja, não muda nada"]
    DP --> DA[/"⏸ Aprovar o plano de entrega"/]
    DA -- aprovado --> DR["Branch, um commit,<br/>push, pull request em rascunho"]
```

[Versão interativa](../diagrams/quick-mode.pt-br.html)

- Um escalonamento depois que a execução começou passa por `replanning → planning` com `--mode standard`.
- O orquestrador lê as skills do próprio repositório em `.claude/skills/` que se aplicam antes de definir o escopo, porque nenhum worker as lê por ele ([uso](usage.pt-br.md#as-convenções-e-skills-do-seu-repositório)).
- Como o orquestrador implementa, uma revisão, quando obrigatória, precisa ir para o `fabwright:code-reviewer`. O orquestrador nunca revisa o próprio trabalho.

## 3. STANDARD

Funcionalidades moderadas que tocam vários arquivos ou componentes. Um plano leve, workers para as tarefas e uma revisão independente.

```mermaid
flowchart TD
    S(["classifying"]) --> P(["planning"])
    P --> RQ{"API externa cuja doc importa,<br/>ou um design citado?"}
    RQ -- sim --> RB["research-worker / design-worker<br/>em paralelo → notas somente leitura"]
    RB --> Q1
    RQ -- não --> Q1{"Perguntas que o repositório<br/>não responde?"}
    Q1 -- sim --> U1[/"⏸ Uma rodada de perguntas,<br/>cada uma com resposta recomendada"/]
    U1 --> PL
    Q1 -- não --> PL["plan.md com a spec inline<br/>(escopo, FR, AC) e o DAG de tarefas"]
    PL --> U2[/"⏸ Aprovar o plano"/]
    U2 -- "mudanças pedidas" --> PL
    U2 -- aprovado --> E(["executing"])
    E --> W["Workers leem as skills do projeto citadas<br/>no brief e executam as tarefas prontas<br/>(em paralelo quando os escopos não se sobrepõem)"]
    W --> RV(["reviewing"])
    RV --> CR["code-reviewer (sempre)<br/>+ architecture-reviewer (em caso de risco)"]
    CR --> D{"Decisão"}
    D -- "NEEDS_CHANGES,<br/>restam rodadas" --> E
    D -- "APPROVED, com achados<br/>que vale corrigir (uma vez)" --> E
    D -- "limite de rodadas atingido,<br/>ou BLOCKED" --> U3[/"⏸ Escalonamento: aceitar o risco,<br/>replanejar ou parar"/]
    D -- "APPROVED<br/>(com ou sem avisos)" --> FU["Registrar achados não obrigatórios<br/>como issues em aberto"]
    FU --> IN(["integrating"])
    IN --> AC["Validação final, verifier se previsto,<br/>conferir cada AC,<br/>relatório final com pedido de follow-up"]
    AC --> C(["completed"])
    C -. "opcional" .-> DP["/fabwright:deliver:<br/>planeja, não muda nada"]
    DP --> DA[/"⏸ Aprovar o plano de entrega"/]
    DA -- aprovado --> DR["Branch, um commit,<br/>push, pull request em rascunho"]
```

[Versão interativa](../diagrams/standard-mode.pt-br.html)

- A execução e a revisão são detalhadas no §5.
- O limite de rodadas é `review.maxIterations`, 3 por padrão.
- Uma mudança aprovada pode voltar uma vez para corrigir achados não obrigatórios, para que você não precise de um segundo workflow só para isso. `review.fixNonRequired` controla esse comportamento ([configuração](configuration.pt-br.md)).
- Um critério de aceite não atendido bloqueia a conclusão, a menos que você o aceite.
- **O teste de regressão de uma correção de bug é provado antes da revisão.** O `fabwright-state red-check` o roda numa cópia temporária do commit base, com a mudança (precisa passar) e sem ela (precisa falhar). O seu checkout não é tocado. Um teste que passa sem o fix bloqueia a conclusão.
- **O revisor de código pode testar a mudança.** Ele escreve pequenos testes para casos que os seus não cobrem, e o `fabwright-state probe` os roda numa cópia temporária com o seu comando de teste aprovado. Eles ficam na pasta `probes/` do workflow e nunca entram no seu código. O revisor também confere o resultado com as decisões do seu pedido, mesmo quando o plano aprovado diz outra coisa.
- **Um caso que o plano deixa de fora é verificado, não previsto.** Quando o plano deixa de fora um caso que passa pelo código alterado, a aprovação diz o que ele faz hoje, e o plano ganha um critério `Unchanged (<caso>): …` que cita o resultado exato. Um caso que foi rodado antes da mudança é rodado de novo depois dela, com os mesmos passos. Se a mudança o alterou, o trabalho volta. Um caso que só pôde ser lido nunca aparece como atendido: o relatório final diz `not_verifiable`, para você saber que precisa testá-lo.
- **Em `integrating`, a ordem é:** validação final menos `build` e `e2e` → o verifier, quando o plano tem critérios para ele → `build` e `e2e` → o relatório final. Uma verificação que já passou no mesmo código não roda de novo.

## 4. FULL-SPEC

Trabalho arquitetural, entre domínios ou incerto. O discovery vem antes da especificação, a especificação antes do planejamento, e o planejamento antes de qualquer código. **O código do produto não é alterado antes de você aprovar o plano.**

```mermaid
flowchart TD
    S(["classifying"]) --> RD["Discovery do repositório:<br/>fatos com referências a arquivos"]
    RD --> DI(["discovering"])
    DI --> BR["discovery-brief.md:<br/>fatos conhecidos e perguntas em aberto"]
    BR --> PV{"/grill-with-docs<br/>configurado?"}
    PV -- sim --> G[/"⏸ Digite /grill-with-docs @brief e<br/>responda até haver entendimento comum"/]
    PV -- não --> NF[/"⏸ Entrevista nativa (padrão):<br/>responda às rodadas de perguntas"/]
    G --> DS["discovery-summary.md,<br/>GLOSSARY.md, ADRs"]
    NF --> DS
    DS --> SP(["specifying"])
    SP --> SV{"Spec Kit 1.x<br/>inicializado?"}
    SV -- sim --> SK["speckit-specify<br/>+ complementos do Fabwright"]
    SV -- não --> LS["Template local de spec"]
    SK --> SC["spec-check:<br/>FR, NFR, AC, escopo"]
    LS --> SC
    SC --> U1[/"⏸ Aprovar a spec"/]
    U1 --> PL(["planning"])
    PL --> RQ{"API externa cuja doc importa,<br/>ou um design citado?"}
    RQ -- sim --> RB["research-worker / design-worker<br/>em paralelo → notas somente leitura"]
    RB --> PP
    RQ -- não --> PP["plan.md com contratos primeiro,<br/>DAG de tarefas cobrindo cada FR"]
    PP --> PR["Revisão do plano:<br/>architecture-reviewer"]
    PR -- "achados obrigatórios" --> PP
    PR -- aprovado --> U2[/"⏸ Aprovar o plano"/]
    U2 --> EX(["executing ⇄ reviewing<br/>como no STANDARD, com revisão de<br/>código e de arquitetura sempre"])
    EX --> IN(["integrating"])
    IN --> V["Verifier se previsto, percorrer cada FR,<br/>NFR, AC e SC com evidências, relatório final"]
    V --> C(["completed"])
    C -. "opcional" .-> DP["/fabwright:deliver:<br/>planeja, não muda nada"]
    DP --> DA[/"⏸ Aprovar o plano de entrega"/]
    DA -- aprovado --> DR["Branch, um commit,<br/>push, pull request em rascunho"]
```

[Versão interativa](../diagrams/full-spec-mode.pt-br.html)

- O discovery pode escrever documentos de domínio (`GLOSSARY.md`, ADRs) e nada mais.
- O discovery sempre pausa para as suas respostas. Por padrão, o próprio Fabwright entrevista você. Se você configurar o `/grill-with-docs`, só você pode iniciá-lo.

## 5. Ciclo de execução e revisão (STANDARD e FULL-SPEC)

```mermaid
flowchart TD
    N["fabwright-state next"] --> A{"Próxima ação"}
    A -- run_tasks --> B["Preparar o brief de cada tarefa pronta<br/>(citando as notas de pesquisa e design que ela usa,<br/>listando as skills do projeto que se aplicam)<br/>e despachá-la para seu worker"]
    B --> R["Coletar o relatório JSON,<br/>conferir contra o git status"]
    R --> N
    A -- retry_tasks --> RT["Tarefa volta para pending,<br/>o brief carrega a falha"]
    RT --> B
    A -- replan --> RP(["replanning"])
    RP --> RPL["Revisar o plano ou as tarefas"]
    RPL --> N
    A -- review --> RV(["reviewing"])
    RV --> SNAP["review-start registra<br/>a working tree"]
    SNAP --> RVS["Revisores em paralelo,<br/>independentes de quem implementou,<br/>com as mesmas notas e skills"]
    RVS --> CHK{"fabwright-state review:<br/>árvore inalterada?"}
    CHK -- não --> DISC["Descartar essa revisão<br/>e registrar uma issue"]
    CHK -- sim --> SUB["fabwright-state review<br/>imprime a decisão"]
    SUB -- rework --> RW["Tarefas com achados obrigatórios<br/>voltam para pending, com suas<br/>dependentes já concluídas"]
    RW --> N
    SUB -- polish --> PO["Tarefas com os achados não obrigatórios<br/>selecionados voltam para pending, com suas<br/>dependentes já concluídas (uma vez)"]
    PO --> N
    SUB -- integrate --> IN(["integrating"])
    SUB -- escalate --> ESC[/"⏸ Escalonamento"/]
```

[Versão interativa](../diagrams/orchestrator-loop.pt-br.html)

- Uma tarefa que falhou é tentada de novo até `execution.maxTaskAttempts` vezes, 2 por padrão. Depois disso suas dependentes ficam bloqueadas e o `next` pede um replanejamento.
- O rework reabre também as dependentes já concluídas da tarefa (por exemplo, a tarefa de QA que a testou). Elas rodam de novo depois dela, e o brief diz o que mudou (ADR-0019).
- Um worker que recebe uma negação do "Fabwright andon" para e reporta `blocked`. Ele nunca contorna a negação.
- Um relatório de revisão é rejeitado e devolvido uma vez quando quebra uma regra que o `fabwright-state` confere. Uma delas: um teste faltando para um critério do workflow é no mínimo `medium` e precisa indicar a tarefa e o teste a adicionar, para que a rodada extra possa corrigi-lo (ADR-0028).
- Quando a rodada extra só acrescentou testes, o próprio `review-start` os confere: eles precisam passar, e falhar sem a mudança. Se for assim, não há segunda revisão. Se um teste foi reescrito ou qualquer outra coisa mudou, a revisão de código acontece (ADR-0040).

## 6. Modelo de status

```mermaid
stateDiagram-v2
    [*] --> classifying
    classifying --> executing: QUICK
    classifying --> planning: STANDARD
    classifying --> discovering: FULL-SPEC
    discovering --> specifying
    specifying --> discovering
    specifying --> planning
    planning --> specifying
    planning --> executing
    executing --> reviewing
    executing --> integrating
    executing --> replanning
    reviewing --> executing: retrabalho ou polish
    reviewing --> replanning
    reviewing --> integrating
    replanning --> discovering: escalou para FULL-SPEC
    replanning --> planning
    replanning --> executing
    integrating --> executing
    integrating --> replanning
    integrating --> completed
    failed --> replanning: retomar (aprovado pelo usuário)
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
```

[Versão interativa](../diagrams/workflow-states.pt-br.html)

- Todo status aberto também pode ir para `failed` ou `cancelled`. Essas transições foram omitidas do diagrama para facilitar a leitura.
- Um workflow FULL-SPEC não chega a `planning` nem a `executing` antes do discovery e da especificação, mesmo quando escala a partir de outro modo.
- `failed` significa que o trabalho não pôde ser feito. Ele pode ser retomado para `replanning` com a sua aprovação.
- `cancelled` significa que você abandonou o workflow. Exige `--user-approved` e é final.
- O `/fabwright:deliver` roda depois de `completed` e não acrescenta um status. Ele registra os passos no manifest, então uma entrega interrompida pode continuar: veja [entrega](usage.pt-br.md#entregando-branch-commit-e-pull-request).
- `completed` é final. Follow-ups iniciam um novo workflow: veja [uso](usage.pt-br.md#após-a-conclusão-follow-ups).
- Tabela completa de transições: [contrato de workflow-state](../contracts/workflow-state.md) (em inglês).
