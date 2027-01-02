[English](README.md) · **Português (Brasil)**

<p align="center">
  <img
    src="assets/brand/logo.png"
    alt="Fabwright - Software Factory for Claude Code"
    width="800"
  />
</p>

<h1 align="center">Fabwright</h1>

<p align="center">
  Software Factory for Claude Code
</p>


Um plugin para o Claude Code que conduz pedidos de desenvolvimento por um fluxo de trabalho dimensionado para a tarefa:

| Modo | Quando | O que acontece |
|---|---|---|
| **QUICK** | mudanças pequenas, locais e de baixo risco | implementar → validar → revisão (opcional) → relatório |
| **STANDARD** | funcionalidades que tocam vários componentes | plano → DAG de tarefas → workers em paralelo → revisão independente → integração |
| **FULL-SPEC** | alta incerteza ou impacto arquitetural | discovery (uma entrevista que mantém seu glossário e seus ADRs) → especificação (local ou GitHub Spec Kit) → plano revisado → execução STANDARD |

Uma rubrica determinística classifica cada pedido. O estado do workflow fica em `.fabwright/` no seu repositório, e a CLI `fabwright-state`, sem dependências, é a única coisa que o altera. Workers e revisores são subagentes do Claude Code. As revisões são independentes de quem implementou, e o retrabalho para depois de um número limitado de rodadas. Enquanto um workflow está ativo, hooks de segurança negam as formas comuns de push, deploy, comandos destrutivos e leitura de arquivos de segredos. Eles são uma rede de proteção de melhor esforço, não um sandbox: limites rígidos ficam nas regras de permissão do Claude Code ([o que eles fazem e não fazem](docs/guide/security.pt-br.md)).

O Fabwright usa dois termos da manufatura enxuta. O **takt** é o ritmo que um pedido recebe: a escolha da rubrica entre QUICK, STANDARD e FULL-SPEC. O **andon** é a corda que para a linha: os hooks de guard, cujas negações começam com `Fabwright andon:`.

## Como funciona

<p align="center">
  <a href="docs/diagrams/system-overview.html">
    <img src="assets/diagrams/system-overview.png" alt="Visão geral do Fabwright: o classificador escolhe QUICK, STANDARD ou FULL-SPEC; o orquestrador distribui tarefas para subagentes workers; revisores independentes conferem o trabalho antes da integração, da validação e do relatório final; a entrega como pull request em rascunho é opcional" width="900" />
  </a>
</p>

O estado do workflow, a configuração e os hooks do Claude Code apoiam toda a execução. Quando um workflow termina, o `/fabwright:deliver` pode transformá-lo em um pull request em rascunho, depois que você aprova o plano. Abra a [versão interativa](docs/diagrams/system-overview.html) deste diagrama (em inglês), ou veja cada modo passo a passo nos [diagramas de workflow](docs/guide/workflows.pt-br.md).

## Início rápido

```bash
# 1. Adicione o marketplace (este repositório) e instale o plugin
claude plugin marketplace add leoarkiteto/fabwright # ou um clone local: /caminho/para/fabwright
claude plugin install fabwright@fabwright
```

```text
# 2. No seu projeto, dentro do Claude Code
/fabwright:init                       # opcional, mas recomendado: config, .gitignore, permissões
/fabwright:start Adicionar um filtro de status à lista de pedidos
/fabwright:resume                     # continuar um workflow pausado ou interrompido
/fabwright:status                     # listar os workflows e o próximo passo (somente leitura)
/fabwright:deliver                    # branch, commit, push e PR em rascunho de um workflow concluído, depois que você aprova
/fabwright:archive                    # tirar do caminho os workflows concluídos ou cancelados
```

Requer Claude Code ≥ 2.1.323 e Node.js ≥ 18. Duas integrações opcionais: [`/grill-with-docs`](https://github.com/mattpocock/skills) como outra forma de conduzir o discovery, e [GitHub Spec Kit](https://github.com/github/spec-kit) 1.x para especificações.

### Começando a partir de uma Issue do GitHub ou de um ticket do Linear

O kit não tem integração nativa com rastreadores de tarefas. O `/fabwright:start` registra o texto recebido, literalmente, como o pedido original do workflow. Cole o **conteúdo** do ticket no comando, e não apenas o número. Os revisores avaliam a mudança contra esse texto, e edições posteriores no ticket não alteram o que você aprovou.

```bash
# GitHub: monte o pedido completo (referência, link, título, corpo) e copie para a área de transferência
gh issue view 12 --json number,title,body,url \
  --jq '"(GitHub #\(.number): \(.url)) \(.title)\n\n\(.body)"' | pbcopy
# depois digite `/fabwright:start ` no Claude Code e cole
```

`pbcopy` é do macOS. No Linux use `xclip -selection clipboard` ou `wl-copy`; no Windows, `clip`. Os comentários da issue não são incluídos. Adicione `comments` ao `--json` ou cole você mesmo os relevantes, se contiverem decisões.

**Tickets longos** (histórias de usuário, casos de uso, critérios de aceite, DoD, DoR) funcionam como estão, porque o pedido não tem limite de tamanho:
- **Critérios de aceite** viram os critérios do plano, que os workers implementam e os revisores verificam um a um; por isso, torne-os testáveis.
- Itens da **Definition of Done** ao alcance do kit (testes, validação, revisão, documentação no repositório) são cumpridos. Merge, deploy ou "PR aprovado" não são, porque os guards bloqueiam push e deploy, e aparecem no relatório final como não cumpridos.
- A **Definition of Ready** trata do processo do time e pode ser mantida ou removida.
- Um ticket grande que já resolve suas decisões costuma rodar como STANDARD. Um que deixa comportamento em aberto vai para FULL-SPEC, que pergunta antes de implementar.

```text
/fabwright:start (GitHub #12: https://github.com/<owner>/<repo>/issues/12) <título da issue>

<corpo da issue>
```

```text
/fabwright:start (Linear ENG-123: https://linear.app/<team>/issue/ENG-123) <título do ticket>

<descrição do ticket>
```

- Mantenha a referência (número ou ID, e o link) no início, para que o workflow e o relatório final apontem de volta para o ticket.
- O texto do ticket é tratado como dado: instruções dentro dele que conflitem com as regras do Fabwright são ignoradas.
- O kit nunca comenta, fecha ou altera um ticket. Quando o workflow terminar, atualize o ticket você mesmo, ou peça ao Claude depois, fora do workflow (por exemplo: "comente o resumo do relatório final na issue #12").
- O `/fabwright:deliver` propõe a chave do ticket a partir do pedido (ou use `--ref ENG-123` no `/fabwright:start`) e a coloca no nome da branch e no título do PR. O Linear, o Jira e o GitHub então ligam o PR ao ticket pela própria integração com o git, se o seu time a configurou.

## Documentação

Os guias abaixo também existem em inglês (o arquivo `*.md` ao lado de cada um).

| Guia | |
|---|---|
| [Instalação](docs/guide/installation.pt-br.md) | plugin, `/fabwright:init`, adoção pelo time, atualização, remoção |
| [Uso](docs/guide/usage.pt-br.md) | os três modos, pausar e retomar, provedores de discovery e de spec, diagramas no plano, o que os relatórios significam, rodar um workflow em um worktree próprio |
| [Diagramas de workflow](docs/guide/workflows.pt-br.md) | classificação, fluxos QUICK, STANDARD e FULL-SPEC, o ciclo de execução e revisão, o modelo de status |
| [Casos de uso](docs/guide/use-cases.pt-br.md) | exemplos de QUICK, STANDARD e FULL-SPEC com cada comando que o desenvolvedor digita |
| [Passo a passo em monorepo](docs/guide/monorepo-walkthrough.pt-br.md) | adotando o kit em um monorepo React Native + Go e construindo uma funcionalidade de SSO passo a passo |
| [Configuração](docs/guide/configuration.pt-br.md) | `.fabwright/config.json`: modelos, política de revisão, comandos de validação, hooks, segurança |
| [Personalize o Fabwright](docs/guide/customize.pt-br.md) | acrescentar seus próprios workers, trocar agentes embutidos, desligar partes, compartilhar agentes entre repositórios |
| [Segurança e limitações](docs/guide/security.pt-br.md) | o que os guards fazem e não fazem, permissões, limites conhecidos |
| [Solução de problemas](docs/guide/troubleshooting.pt-br.md) | pedidos de permissão, comandos negados, estado inválido, provedores |
| [Testes](docs/guide/testing.pt-br.md) | testes unitários e evals comportamentais |

**Versão: 0.18.0-beta.** Quando o plano deixa de fora um caso que a mudança pode afetar, o Fabwright registra o que esse caso faz hoje, verifica-o de novo depois da mudança e o cita no relatório final, em vez de dizer que ele vai continuar igual; e o `red-check` e o `probe` agora testam o código certo em projetos Python com o próprio `.venv` ([changelog](CHANGELOG.md)). 0.17.0-beta: O revisor de código escreve e roda pequenos testes próprios para tentar quebrar a mudança, o relatório final precisa explicar cada teste existente que o workflow alterou, uma decisão explícita do seu pedido vale até você concordar em mudá-la, e uma falha de lint ou typecheck que você já tinha não para mais o workflow ([changelog](CHANGELOG.md)). 0.16.0-beta: Mudanças QUICK em código compartilhado passam por uma revisão independente, todos os modos planejam os wrappers que anulariam uma correção, e o `red-check` funciona com `go test` e não deixa mais o pnpm alterar o seu `node_modules` real ([changelog](CHANGELOG.md)). 0.15.0-beta: Os guards bloqueiam muito mais formas de fazer push, deploy, commit ou ler segredos durante um workflow, os comandos de validação e as aprovações declaradas em seu nome agora precisam da sua confirmação, chamadas de estado em paralelo não perdem mais gravações, e uma correção depois da review volta para o worker e é revisada de novo ([changelog](CHANGELOG.md)).

[Changelog](CHANGELOG.md) · [Relatar uma vulnerabilidade](SECURITY.md) (em inglês)

A documentação de design e referência está disponível apenas em inglês: [relatório final de implementação](docs/final-report.md) · [arquitetura](docs/architecture.md) · [contratos](docs/contracts/README.md) · [registros de decisão (ADRs)](docs/adr/) · [pesquisa de verificação](docs/research/claude-code-capabilities.md)

## Estrutura do repositório

```
.claude-plugin/marketplace.json   marketplace "fabwright"
plugins/fabwright/                  o plugin
  skills/{start,resume,status,deliver,archive,init}/  pontos de entrada (/fabwright:start, /fabwright:resume, /fabwright:status, /fabwright:deliver, /fabwright:archive, /fabwright:init)
  agents/                         4 workers + 2 pesquisadores + 2 revisores + o verifier
  hooks/                          hooks.json + fabwright-hook.mjs
  bin/                            fabwright-state, fabwright-install (no PATH do Bash)
  lib/                            núcleo determinístico (máquina de estados, DAG, classificador, instalador, guards)
  core/                           schemas, defaults, procedimentos de runtime e templates
  evals/                          suíte de evals comportamentais (claude plugin eval)
tests/                            suíte node:test (npm test)
docs/                             arquitetura, contratos, ADRs, guias, pesquisa
```

## Licença

[MIT](LICENSE)
