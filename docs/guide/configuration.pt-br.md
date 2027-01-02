[English](configuration.md) · **Português (Brasil)**

# Configuração

Por repositório: `.fabwright/config.json`. Todas as seções são opcionais; valores omitidos vêm de `plugins/fabwright/core/defaults.json`. Schema: `plugins/fabwright/core/schemas/config.schema.json`. Contrato de referência: [configuration.md](../contracts/configuration.md) (em inglês).

Uma config precisa apenas da versão do schema mais o que você alterar:

```json
{
  "schemaVersion": 1,
  "validation": {
    "commands": { "lint": "npm run lint", "typecheck": "npm run typecheck", "test": "npm test", "build": "npm run build" }
  }
}
```

Confira com `fabwright-state config`. **Uma config inválida nunca é aplicada parcialmente.** O Fabwright reporta cada erro e usa os defaults, e um hook sinaliza o problema logo depois que você edita o arquivo.

## Alterações comuns

**Comandos de validação.** Sem eles, as verificações são reportadas como `skipped: not configured`, nunca como aprovadas. O Claude Code pede que você aprove os comandos na primeira vez em que rodam em um checkout, e de novo quando mudam (ADR-0034). Para uma sessão headless, aprove antes com `fabwright-state approve-commands --user-approved`.

```json
"validation": {
  "commands": { "format": "npx prettier --write {file}", "lint": "npm run lint", "test": "npm test", "build": null },
  "preReview": ["lint", "typecheck", "test"],
  "final": ["lint", "typecheck", "test", "build", "e2e", "security"],
  "timeoutSeconds": 600
}
```

**Variáveis de placeholder para uma verificação (`validation.env`).** Um build que precisa de variáveis de ambiente falha num checkout sem o seu arquivo de env não versionado, enquanto o CI passa com valores fictícios. O Fabwright nunca lê arquivos `.env`. Para ter o comportamento do CI, declare os mesmos placeholders por tipo; o `run-validation` os define só para aquele comando, e o relatório final diz que a verificação rodou com eles.

```json
"validation": {
  "commands": { "build": "yarn --cwd client build" },
  "env": { "build": { "NEXT_PUBLIC_SUPABASE_ENDPOINT": "https://placeholder.supabase.co" } }
}
```

Use só placeholders: os valores ficam guardados no config e no manifest de cada workflow. Eles têm precedência sobre os arquivos de env do próprio app naquele comando (no Next.js, as variáveis do processo vencem o `.env.local`). Um workflow mantém os valores com que começou; uma mudança no meio dele precisa da sua aprovação.

**Scanners de segurança.** `security` roda os seus scanners: auditoria de dependências, SAST, varredura de segredos. O Fabwright nunca escolhe um scanner por você, e o `init` só propõe um a partir de um script `security` no `package.json` ou de um alvo do Makefile. O comando precisa sair com código diferente de zero quando encontra algo. Ele está no `final` por padrão, então uma falha bloqueia a conclusão até você aceitar o risco. Acrescente-o ao `preReview` para os revisores receberem a saída dele. Exemplos completos para React + Go e GoTTH: [Scanners de segurança por stack](#scanners-de-segurança-por-stack).

```json
"validation": {
  "commands": { "security": "npm audit --audit-level=high && npx --no-install semgrep scan --error --config auto && gitleaks detect --no-banner" },
  "preReview": ["lint", "test", "security"]
}
```

**Testes end-to-end.** `e2e` roda a sua suíte end-to-end, como o Playwright, e registra como evidência o relatório que ela gerou. Ele está no `final` por padrão. O comando precisa subir e derrubar a aplicação sozinho e rodar headless. Veja [Testes end-to-end](#testes-end-to-end).

**Modelos.** O `model` de um papel pode ser um tier (`reasoning`, `efficient`, `light`), um alias (`opus`, `sonnet`, `haiku`, `fable`) ou `null` (o padrão do próprio agente).

```json
"models": { "tiers": { "reasoning": "opus", "efficient": "sonnet", "light": "haiku" } },
"roles": { "qa-worker": { "model": "light" }, "devops-worker": { "enabled": false } }
```

**Seus próprios papéis.** Acrescente um worker, troque um embutido ou desligue partes: veja [Personalize o Fabwright](customize.pt-br.md). A `description` de um papel diz ao orquestrador quais tarefas dar a ele.

**Effort.** O nível de effort de cada subagente depende do tipo do papel e do modo do workflow. Um papel pode sobrescrever o do seu tipo em qualquer modo, ou usar `effort: null` para ficar com o nível do arquivo do agente. Os níveis são `low`, `medium`, `high`, `xhigh` e `max`.

```json
"effort": {
  "worker":     { "quick": "low",    "standard": "medium", "full_spec": "high" },
  "researcher": { "quick": "low",    "standard": "medium", "full_spec": "medium" },
  "reviewer":   { "quick": "medium", "standard": "high",   "full_spec": "high" }
},
"roles": { "qa-worker": { "effort": { "standard": "high" } } }
```

O `design-worker` é um researcher, mas tem seu próprio mapa de effort nos defaults, porque ler um design é um trabalho diferente de ler documentação (e roda em outro modelo). Mude-o em `roles.design-worker.effort`, não em `effort.researcher`.

Uma task que roda de novo, depois de uma falha ou de um review que pediu mudanças, ganha um nível acima do nível do modo (`medium` vira `high`), uma vez só. Uma task que só roda de novo porque uma task da qual ela depende mudou fica no nível do modo. Use `"execution": { "raiseEffortOnRetry": false }` para manter o mesmo nível.

O próprio orquestrador roda no effort da sua sessão (`/effort`). A variável de ambiente `CLAUDE_CODE_EFFORT_LEVEL` tem prioridade sobre todos os níveis acima.

**Classificação.**

```json
"classification": { "thresholds": { "standard": 5, "fullSpec": 12 }, "escalateToFullSpecWhenMax": ["architecturalImpact"], "confirmWithUser": "when_low_confidence" }
```

`confirmWithUser` aceita um destes:
- `always`;
- `never`;
- `when_not_quick`;
- `when_low_confidence`.

**Política de revisão.** Por modo, cada valor é `never`, `on_risk` (`risk`, `regressionRisk` ou `architecturalImpact` teve nota 2), `on_shared_code` (o mesmo, ou `regressionRisk` teve nota 1: a mudança toca código compartilhado) ou `always`. Para revisar menos as mudanças QUICK, como na 0.15 e anteriores, defina `code.quick` como `on_risk`.

```json
"review": {
  "maxIterations": 3,
  "code": { "quick": "on_shared_code", "standard": "always", "full_spec": "always" },
  "architecture": { "quick": "never", "standard": "on_risk", "full_spec": "always" },
  "requireIndependentReviewer": true,
  "fixNonRequired": "with_suggested_change"
}
```

`fixNonRequired` decide o que acontece quando uma revisão aprova a mudança, mas ainda lista achados. Os selecionados voltam para os seus workers e são corrigidos em uma rodada extra, seguida de uma revisão de código da correção (ou, quando a correção só acrescentou testes, de uma checagem de que eles passam e de que falham sem a mudança, [ADR-0040](../adr/0040-spend-a-review-only-where-one-is-needed.md)), no máximo uma vez por workflow e dentro de `maxIterations`; os demais viram issues de follow-up ([ADR-0024](../adr/0024-fix-non-required-findings-in-one-extra-round.md)).

- `with_suggested_change` (padrão): achados de severidade `medium` ou pior para os quais o revisor escreveu uma mudança concreta.
- `always`: achados de severidade `low` ou pior.
- `never`: nenhum. É a opção mais barata: a rodada extra executa de novo as tasks afetadas e a revisão.

**Execução.**

```json
"execution": { "parallel": true, "maxConcurrentTasks": 3, "worktreeIsolation": "never", "maxTaskAttempts": 2, "raiseEffortOnRetry": true }
```

`worktreeIsolation` é `never` na v0.1: worktrees partem da base commitada e não enxergam pré-requisitos não commitados (ADR-0007).

**Provedores.**

```json
"discovery": { "provider": "native", "whenUnavailable": "ask" },
"specification": { "provider": "auto" }
```

- `discovery.provider` é `native` (o próprio Fabwright entrevista você) ou `grill-with-docs` (o workflow pausa para você executar essa skill). O padrão era `grill-with-docs` até a 0.18 (ADR-0043).
- `whenUnavailable` é `ask`, `native` ou `stop`. Só tem efeito com `grill-with-docs`, quando a skill não está instalada.
- `specification.provider` é `auto` (Spec Kit quando detectado, senão local), `spec-kit` ou `local`.

**Hooks e segurança.**

```json
"hooks": { "sessionResume": true, "commandGuard": true, "manifestValidation": true, "postEditFormat": false, "reportValidation": true, "contractInjection": true },
"security": {
  "protectedPaths": [".env", ".env.*", "**/*.pem", "**/*.key", "**/secrets/**", "**/credentials*", "**/.dev.vars", "**/.git-credentials", "**/*.tfstate", "**/*.tfstate.*", "**/*.p12", "**/*.pfx", "**/*.jks", "**/*.keystore", "**/service-account*.json"],
  "blockedCommands": ["^make\\s+release\\b"],
  "allowGitPush": false
}
```

- `protectedPaths` substitui a lista padrão; não a estende.
- `blockedCommands` aceita regexes, comparadas com cada comando simples.
- `postEditFormat` executa `validation.commands.format` após cada edição durante um workflow. `{file}` representa o caminho editado.
- `reportValidation` (ligado por padrão) confere o relatório final de cada worker e reviewer quando o subagente termina. Um relatório que o `fabwright-state` rejeitaria volta ao subagente uma vez, com os erros, para ele corrigir o JSON sem uma nova tentativa.
- `contractInjection` (ligado por padrão) entrega a cada worker e reviewer o seu contrato quando ele começa, para que não precise chamar `fabwright-state guide` antes.

Veja [segurança](security.pt-br.md) e o [contrato de hooks](../contracts/hooks.md) (em inglês).

**Entrega.**

```json
"delivery": {
  "branchName": { "withRef": "{ref}-{slug}", "withoutRef": "fabwright/{slug}" },
  "protectedBranches": [],
  "remote": "origin",
  "pullRequest": "auto",
  "draft": true
}
```

Estas chaves definem o `/fabwright:deliver`, que transforma um workflow concluído em uma branch, um commit e um pull request depois que você aprova o plano ([ADR-0033](../adr/0033-deliver-a-completed-workflow-as-a-branch-and-pull-request.md), em inglês).

- `branchName` só é usado quando você está na branch padrão ou numa branch protegida; caso contrário, o commit vai para a branch em que você está. Com uma referência de ticket (`SPK-994`), o padrão gera `spk-994-<slug>`, que o Linear, o Jira e o GitHub ligam à issue pela própria integração com o git. Sem referência, `fabwright/<slug>`.
- `protectedBranches` acrescenta branches que nunca recebem commit direto, por exemplo `["develop", "release/*"]`. A branch padrão do remote é sempre protegida.
- `pullRequest` é `auto` (`gh` ou `glab`, conforme o remote), `gh`, `glab` ou `none`. Com `none`, a entrega para depois do push e mostra o título e o corpo do PR para colar.
- `draft: false` abre o PR já pronto para revisão.

**Artefatos.**

```json
"artifacts": { "commitWorkflows": false }
```

Com `false`, o `init` propõe ignorar `.fabwright/workflows/` no `.gitignore`.

## Scanners de segurança por stack

`validation.commands.security` é um único comando. O Fabwright o roda uma vez no fim de cada workflow (e antes de cada revisão, se estiver em `preReview`). Qualquer código de saída diferente de 0 conta como falha. Esta seção mostra como montar esse comando para dois stacks comuns.

### Um único ponto de entrada: um alvo `make security`

Aponte a config para um único alvo, em vez de uma cadeia de comandos:

```json
{ "schemaVersion": 1, "validation": { "commands": { "security": "make -k security" } } }
```

- **Uma só permissão.** O Claude Code avalia cada parte de um comando composto (`a && b`) separadamente, então uma cadeia pede várias permissões. Libere `Bash(make -k security)` uma vez.
- **Detectado pelo `init`.** O `/fabwright:init` propõe um alvo `security` do Makefile (ou um script do `package.json`) como esse comando.
- **Todos os resultados.** O `make -k` roda todos os sub-alvos mesmo quando um falha, e ainda assim sai com código diferente de zero. O relatório final, e os revisores quando ele está em `preReview`, veem todos os problemas, não só o primeiro.

### React + Go

O layout suposto aqui é um módulo Go na raiz e o React em `web/`. As receitas do Makefile são indentadas com tab.

```make
.PHONY: security sec-go-vuln sec-go-sast sec-web-deps sec-secrets

security: sec-go-vuln sec-go-sast sec-web-deps sec-secrets

sec-go-vuln:   # dependências Go e stdlib: só vulnerabilidades que o seu código alcança
	go tool govulncheck ./...

sec-go-sast:   # SAST Go: injeção de SQL e de comando, path traversal, SSRF, open redirect…
	go tool gosec -quiet -exclude-generated -severity medium ./...

sec-web-deps:  # dependências npm que vão para produção, só high e critical
	cd web && npm audit --audit-level=high --omit=dev

sec-secrets:   # chaves, tokens e senhas no working tree
	gitleaks dir . --no-banner --redact
```

| Ferramenta | Cobre | Por que assim |
|---|---|---|
| `govulncheck` | vulnerabilidades conhecidas em módulos Go e na biblioteca padrão | Segue o call graph e só reporta o que o seu código consegue alcançar, então fica em silêncio sobre código não usado |
| `gosec` | SAST Go | Sai com 1 quando há um achado não suprimido. Uma supressão `#nosec G… -- motivo` aparece no diff, onde o revisor a vê |
| `npm audit` | vulnerabilidades conhecidas nas dependências do app React | `--omit=dev` ignora o tooling de build, que nunca vai para produção |
| `gitleaks` | segredos | Sai com 1 quando encontra um; `--redact` mantém o segredo fora da saída e, portanto, fora da transcrição |

Opcional: `semgrep scan --error --metrics=off --config p/react web/src` acrescenta padrões de React como `dangerouslySetInnerHTML` e URLs `javascript:`. Ele precisa de Python e baixa as regras.

### GoTTH (Go, templ, Tailwind CSS, HTMX)

```make
.PHONY: security sec-go-vuln sec-go-sast sec-templ-escapes sec-secrets

security: sec-go-vuln sec-go-sast sec-templ-escapes sec-secrets

sec-go-vuln:
	go tool govulncheck ./...

sec-go-sast:
	templ generate
	go tool gosec -quiet -exclude-generated -severity medium ./...

sec-templ-escapes:  # heurística: os pontos onde o escape do templ é desligado
	@if grep -rn --include='*.templ' -e 'templ.Raw' -e 'templ.SafeURL' . ; then \
	  echo "escape do templ desligado acima: justifique cada uso ou remova"; exit 1; fi

sec-secrets:
	gitleaks dir . --no-banner --redact
```

- **templ** escapa a saída por padrão, então o risco de XSS está nas portas de saída explícitas (`templ.Raw`, `templ.SafeURL`). Nenhum scanner pronto lê arquivos `.templ`, por isso o `grep`. Se você as usa de propósito, troque o alvo por uma lista de arquivos permitidos, ou deixe a verificação para o revisor.
- **`-exclude-generated`** faz o gosec ignorar os `*_templ.go`, que trazem o cabeçalho "Code generated … DO NOT EDIT". O `templ generate` antes mantém o pacote compilando quando os arquivos gerados não são versionados.
- **Tailwind CSS** não tem código de runtime para auditar. Como CLI standalone não há o que varrer; via npm, é uma dependência de dev.
- **HTMX:** um `htmx.min.js` vendorizado é invisível para todos os scanners daqui. Fixe a versão e acompanhe os advisories dele, ou instale via npm para o `npm audit` cobri-lo.

### O que os scanners não veem: áreas de segurança

Um scanner conhece pacotes e padrões de código, não as suas regras: quem pode ler um pedido, quais requisições precisam de token CSRF. Essa parte vai para o plano. A classificação registra as áreas de segurança que a mudança toca, e cada uma precisa de um critério de tarefa `Security (<área>): …` que o revisor de código verifica ([contrato de classificação](../contracts/classification.md)). Para uma mudança GoTTH, por exemplo:

- `Security (web): requisições hx-post, hx-put e hx-delete levam o token CSRF, verificado por um teste que recebe 403 sem ele`
- `Security (authorization): o handler do fragmento /orders/{id} verifica se o pedido pertence à sessão, verificado por um teste com outro usuário`. Endpoints de fragmento costumam esquecer o check que a página inteira faz.
- `Security (web): nenhum hx-on ou atributo inline monta JavaScript a partir de dados do usuário`

Os scanners cobrem o que dá para verificar de forma objetiva; os critérios e o revisor cobrem a lógica da própria aplicação.

### Antes de ligar

1. **Fixe as ferramentas Go no módulo** (Go 1.24 ou superior): `go get -tool golang.org/x/vuln/cmd/govulncheck` e `go get -tool github.com/securego/gosec/v2/cmd/gosec`. Assim o `go tool …` roda as versões fixadas, sem instalação global. O gitleaks é um binário à parte.
2. **Use `gitleaks dir`, não `gitleaks git`.** Os workers não fazem commit, então as mudanças de um workflow só existem no working tree.
3. **Deixe o `.env` fora da varredura de segredos.** O seu `.env` local tem segredos de verdade e faria todo workflow falhar. Exclua-o, junto com `node_modules/` e a saída de build, com uma allowlist de paths no `.gitleaks.toml`.
4. **Limpe o backlog antes.** Rode `make -k security` uma vez e corrija, ou coloque numa baseline, o que ele encontrar (`gitleaks --baseline-path`, um `#nosec` justificado, um `--audit-level` mais alto). Senão um achado antigo bloqueia todo workflow até você aceitar o risco de novo.
5. **Rede e tempo.** O `govulncheck` e o `npm audit` consultam bases online. O comando tem `validation.timeoutSeconds` (600 por padrão).

## Testes end-to-end

`validation.commands.e2e` roda a sua suíte end-to-end (Playwright, Cypress, Maestro, Detox…) e verifica o que o usuário vê e faz, não só o código (ADR-0022). O Fabwright a roda como um único comando, registra o código de saída e os arquivos de evidência que ela gerou. Um critério de aceite verificado por um teste e2e só é reportado como `met` quando essa execução passou. Sem ela, o critério fica `not_verifiable`.

### O que o comando precisa fazer

- **Subir e derrubar tudo de que precisa.** O Fabwright nunca sobe servidor de desenvolvimento, banco de dados ou simulador, e nunca deixa um rodando. Use o ciclo de vida da própria ferramenta: o `webServer` do Playwright, o Cypress com `start-server-and-test`.
- **Rodar headless e nunca esperar entrada.** Um comando que abre uma janela de navegador ou um servidor de relatório nunca retorna, e o workflow fica parado até o timeout.
- **Sair com código diferente de zero em qualquer falha**, inclusive quando o servidor não sobe.
- **Terminar em até 10 minutos.** A ferramenta Bash interrompe uma chamada em primeiro plano aos 10 minutos, então `validation.timeoutSeconds` acima de 600 não ajuda. Para uma suíte maior, rode no workflow só uma parte dela, por exemplo com `--grep @smoke` ou um único projeto, e rode a suíte completa no CI.

### Playwright

`package.json`:

```json
"scripts": { "test:e2e": "playwright test" }
```

`playwright.config.ts`:

```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // 'never' é importante: o padrão abre um servidor de relatório quando algo falha, e o comando nunca retorna.
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://localhost:3000', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
  },
});
```

`.fabwright/config.json`:

```json
{ "schemaVersion": 1, "validation": { "commands": { "e2e": "npm run test:e2e" } } }
```

O `init` o propõe sozinho a partir de um script `test:e2e`, `e2e` ou `e2e:test`, ou de um alvo `e2e` ou `test-e2e` do Makefile. Ele nunca propõe um script com o nome da ferramenta (`playwright`, `cypress`).

O orquestrador então registra a execução com a evidência:

```bash
fabwright-state validation <id> --kind e2e --command 'npm run test:e2e' --status failed --exit 1 --artifact playwright-report --artifact test-results
```

O relatório final lista `playwright-report` e `test-results` ao lado da linha do e2e. Abra-os com `npx playwright show-report` e `npx playwright show-trace`. Mantenha as duas pastas no `.gitignore`: são evidência local, e o Fabwright não as commita.

### Outras ferramentas

- **Cypress:** `"test:e2e": "start-server-and-test dev http://localhost:3000 'cypress run'"`. O `cypress run` é headless por padrão; registre `cypress/screenshots` e `cypress/videos`.
- **React Native / Expo:** Maestro (`maestro test .maestro/`) ou Detox, quando a máquina tem um simulador ou emulador rodando. O comando continua tendo que terminar sozinho, e o Fabwright nunca inicia o simulador.

### Páginas novas ganham um teste e2e

Com o `e2e` configurado, um pedido que cria ou muda uma página ou um fluxo do usuário ganha pelo menos um critério de aceite verificado por um teste e2e escrito no mesmo workflow, normalmente pelo qa-worker, na pasta e no estilo da sua suíte. Sem isso, a suíte poderia passar sem nunca abrir a página nova. Se a suíte não alcança a página sem infraestrutura nova (um backend que o `webServer` não sobe, um login sem fixture), o plano registra isso nos Risks em vez de criar essa infraestrutura.

### Quando ele roda

O `e2e` está no `final` por padrão: roda uma vez, no fim de cada workflow. Os revisores nunca o rodam, porque ele sobe servidores e grava relatórios. Durante a revisão, os critérios e2e ficam `not_verifiable`, e o relatório final os marca como `met` quando a execução final passa. Se a suíte leva menos de um minuto, acrescente-a ao `preReview` para os revisores verem o resultado:

```json
"validation": { "commands": { "e2e": "npm run test:e2e" }, "preReview": ["lint", "typecheck", "test", "e2e"] }
```

## Verifier: conferindo o app rodando

O `verifier` é um agente somente leitura que abre o seu app web rodando num navegador headless, pelo servidor Playwright MCP (ADR-0023). Ele segue os passos que o plano dá e salva um snapshot e um screenshot para cada critério. O que ele devolve é a observação de um modelo, não o resultado de um teste. O relatório final lista isso numa seção própria, *Observed in the running app (agent check, not a test)*.

### Quando ajuda

- O projeto não tem suíte e2e, ou a suíte não chega à página nova.
- Estados que os testes raramente cobrem: lista vazia, mensagem de erro, texto longo, um layout.
- Notas de design: os estados de `design/D<n>.md`, comparados com screenshots do app.

Ele não substitui testes. Um critério que um teste consegue verificar ganha um teste, e um teste e2e quando `validation.commands.e2e` está configurado ([Testes end-to-end](#testes-end-to-end)). Ele não funciona em apps React Native/Expo: o servidor controla navegadores, não simuladores.

### Quem decide

Você não pede. O orquestrador decide durante o planejamento e marca um critério `verified by verifier: <caminho inicial>; <passos>; expect <estado>` quando todas estas condições valem:

- a role `verifier` está ligada (ela vem ligada por padrão);
- a sessão dele tem as ferramentas de navegador do Playwright MCP;
- o critério é sobre o que um usuário vê ou faz numa página web;
- nenhum teste unitário, de componente ou e2e do plano o verifica.

Quando valem, todo critério assim vai para o verifier, não uma amostra: um pedido que cita várias páginas ganha um critério por página. Um teste de hook ou provider não conta para uma página que ele nunca renderiza. Sem o servidor instalado, nada muda. A *Validation strategy* do plano diz quais critérios o verifier confere.

### Configurando tudo de uma vez

Rode `/fabwright:init --verifier`. Ele pergunta onde o seu app roda e se as páginas exigem login, mostra um único plano e, depois que você aprova (ADR-0031):

- define `verification.baseUrl` e `verification.secretNames`;
- cria `.fabwright/playwright-mcp/secrets/verifier.env` com um placeholder `REPLACE_ME` por nome, se você pediu login;
- registra o servidor Playwright MCP para você neste repositório (`claude mcp add -s local`). Um servidor que você já tem mantém os argumentos dele e ganha os que faltam.

Depois, troque os placeholders no seu editor e reinicie o Claude Code. O `/fabwright:init --status` diz qual parte ainda falta. Em um shell:

```bash
fabwright-install verifier --base-url http://localhost:3000 --secret-names TEST_USER_EMAIL,TEST_USER_PASSWORD
fabwright-install verifier --base-url http://localhost:3000 --secret-names TEST_USER_EMAIL,TEST_USER_PASSWORD --apply --plan-hash <hash>
fabwright-install verifier --check
```

Acrescente `--no-server` para que os comandos `claude mcp` sejam mostrados em vez de executados. As duas próximas seções explicam cada parte, para quem prefere configurar à mão.

### Instalando o servidor

À mão, na raiz do repositório:

```bash
claude mcp add playwright -- npx @playwright/mcp@latest --headless --isolated --output-dir .fabwright/playwright-mcp
```

- `--headless`: o navegador não abre janela na sua tela. Sem ela, uma janela abre a cada verificação.
- `--isolated`: o perfil do navegador fica em memória, então nenhum cookie ou storage é mantido entre sessões.
- `--output-dir`: onde o servidor grava os próprios arquivos. Sem ela, cada navegação deixa arquivos em `.playwright-mcp/` na raiz do repositório. O `init` acrescenta `.fabwright/playwright-mcp/` ao `.gitignore`. Um caminho relativo é resolvido a partir da pasta em que o Claude Code roda, então inicie o Claude Code na raiz do repositório, ou use um caminho absoluto.
- Mantenha o nome `playwright`. A lista de ferramentas do verifier usa ferramentas `mcp__playwright__…`, então com outro nome ele não encontra navegador e reporta `blocked`.
- `@latest` acompanha as novas versões do servidor. O Fabwright foi testado com `@playwright/mcp@0.0.87`; fixe essa versão se uma mais nova se comportar mal.

A flag `--allowed-origins` do próprio servidor não é uma barreira de segurança, como diz a ajuda dele. O Fabwright limita a navegação com o próprio guard ([Segurança](security.pt-br.md#navegador-verifier)).

### Páginas que exigem login

O navegador do verifier não é o seu: a sessão do seu navegador não é herdada. O Fabwright nunca passa uma senha ao verifier, e recusa uma conta de teste colada na conversa, porque ela ficaria no transcript da sessão (ADR-0025). Há duas formas de dar uma sessão ao verifier. Nas duas, use uma conta de teste com dados descartáveis, nunca a conta de um usuário real.

**Segredos preenchidos pelo servidor (recomendado).** O verifier faz login pelo seu formulário, digitando só os *nomes* dos segredos. O servidor Playwright MCP troca cada nome pelo valor, e o valor não aparece nem nas chamadas de ferramenta do verifier nem no que o servidor devolve (ADR-0029). Você configura uma vez, e nada expira. O `/fabwright:init --verifier` faz os passos 1 a 3 por você ([Configurando tudo de uma vez](#configurando-tudo-de-uma-vez)); à mão:

1. Escreva a conta de teste num arquivo dotenv. O caminho abaixo já fica fora do git depois do `init` e é protegido pelo `security.protectedPaths` padrão (`**/secrets/**`), então os agentes não conseguem lê-lo:

   ```bash
   mkdir -p .fabwright/playwright-mcp/secrets
   printf 'TEST_USER_EMAIL=qa@example.com\nTEST_USER_PASSWORD=troque-me\n' > .fabwright/playwright-mcp/secrets/verifier.env
   ```

   Edite os valores no seu editor, não na conversa. Crie o arquivo antes do passo 2: o servidor não sobe se ele não existir.
2. Acrescente `--secrets` ao servidor. Se ele já estiver instalado, remova antes com `claude mcp remove playwright`:

   ```bash
   claude mcp add playwright -- npx @playwright/mcp@latest --headless --isolated --output-dir .fabwright/playwright-mcp --secrets .fabwright/playwright-mcp/secrets/verifier.env
   ```
3. Liste os nomes, nunca os valores, em `.fabwright/config.json`:

   ```json
   "verification": { "secretNames": ["TEST_USER_EMAIL", "TEST_USER_PASSWORD"] }
   ```
4. Reinicie o Claude Code.

Um hook só deixa o verifier digitar num campo rotulado como senha quando o texto é exatamente um desses nomes. O plano registra os passos de login (o caminho, qual nome vai em qual campo, o botão) e uma verificação de login. O verifier faz login no começo de cada execução, o que gasta umas quatro chamadas ao navegador do `callBudget`. O servidor esconde os valores no texto que devolve, mas não nas screenshots: uma página que mostra o email da conta também o mostra na screenshot.

Isso não funciona para logins que o verifier não consegue digitar: 2FA, SSO ou login em outro site.

**Uma sessão salva (storage state).** Para esses casos, faça login à mão uma vez e dê ao servidor a sessão salva:

```bash
npx playwright codegen --save-storage=.fabwright/playwright-mcp/secrets/storage-state.json http://localhost:3000/login
```

Faça login na janela que ele abre e feche-a. Acrescente `--storage-state .fabwright/playwright-mcp/secrets/storage-state.json` junto com `--isolated` nos argumentos do servidor e reinicie o Claude Code. O arquivo funciona como uma senha: mantenha-o fora do git (o caminho acima já fica). Quando a sessão expira, o verifier reporta `blocked` ("preflight: not signed in"), e você a salva de novo.

Quando um plano tem critérios em páginas com login, a aprovação do plano pergunta qual destas você quer: segredos, um storage state, levar os critérios para uma página pública ou para um teste, ou nenhum verifier para eles. O plano então registra uma verificação de login, uma página que só mostra algo com o usuário logado, que o verifier abre antes dos critérios.

### Configurando

```json
"verification": {
  "baseUrl": "http://localhost:3000",
  "allowedOrigins": ["http://localhost:*", "http://127.0.0.1:*"],
  "callBudget": 30,
  "secretNames": []
}
```

- `baseUrl`: onde o seu app roda. Se não estiver definida, o orquestrador pergunta junto com a aprovação do plano ou, no QUICK, quando estiver para rodar o verifier.
- `allowedOrigins`: as origens que o verifier pode abrir, no formato `scheme://host`, com porta opcional ou `*` para qualquer porta. O padrão permite só loopback. A `baseUrl` precisa casar com uma delas, senão a config é recusada. Acrescente um host de staging só se os dados dele forem descartáveis.
- `callBudget`: aproximadamente quantas chamadas ao navegador uma execução pode fazer (5–200). Passado o limite, os critérios restantes ficam `not_verifiable`.
- `secretNames`: os nomes dos segredos do arquivo `--secrets` do servidor que o verifier pode digitar num campo de login ([Páginas que exigem login](#páginas-que-exigem-login)). Letras maiúsculas, dígitos e sublinhado, de 3 a 64 caracteres, no máximo 10. Nunca os valores.
- Para desligar o verifier: `"roles": { "verifier": { "enabled": false } }`.

### Rodando o app

O Fabwright nunca inicia o seu app. Suba o servidor de desenvolvimento você mesmo antes de o workflow chegar a integrating; o plano diz quando ele é necessário. Se o app não responder, a execução fica `blocked`. O orquestrador então pede que você suba o app e rode o verifier de novo, ou que siga sem verificação, o que exige a sua aprovação.

Use dados locais ou descartáveis. Quando um passo envia um formulário ou cria um item, a alteração é real.

**Um servidor de desenvolvimento rodando do mesmo checkout** serve a saída de build desse checkout (`.next/`, `dist/`). Um build de produção ali a substitui, e o servidor de desenvolvimento passa a responder 404 para os scripts. Por isso, quando o verifier roda, o Fabwright roda `build` e `e2e` depois dele, e as outras verificações finais antes. Antes de cada execução, o verifier faz um preflight curto: a página renderiza sem falhas ao carregar scripts e, para páginas com login, a verificação de login passa. Se falhar, a execução fica `blocked` com o motivo, e depois de duas execuções seguidas que não observaram nada o orquestrador para e pergunta o que você quer fazer.

### O que você recebe

- A nota `.fabwright/workflows/<id>/evidence/V<n>.md` e, para cada critério, `evidence/V<n>/<slug>.md` (o snapshot da página) e `<slug>.png` (o screenshot). Eles ficam em `.fabwright/workflows/`, que não é commitado por padrão.
- Um critério `observed` é reportado como `met`, com a evidência.
- Um critério `not_observed` abre uma issue e bloqueia a conclusão. Ou ele é corrigido, e o verifier roda de novo depois da correção, ou você o aceita como risco.
- Erros de console e requisições com falha que o verifier viu são listados como pistas para investigar, não como achados.

## Regras de mesclagem

- Objetos são mesclados chave a chave.
- Arrays e escalares substituem o default. Por exemplo, definir `protectedPaths` substitui a lista padrão inteira.

Verificações semânticas:
- `fullSpec > standard`;
- todo papel habilitado tem um agente;
- pelo menos um revisor está habilitado;
- as listas de validação citam tipos conhecidos.
