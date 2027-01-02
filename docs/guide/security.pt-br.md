[English](security.md) · **Português (Brasil)**

# Segurança e limitações

## O que protege você, em ordem de força

1. **O sistema de permissões do Claude Code.**
   - O Fabwright nunca concede permissões a si mesmo.
   - Ela pede que você adicione exatamente duas regras de allow restritas (`Bash(fabwright-state *)`, `Edit(/.fabwright/**)`, ADR-0010), e duas regras de ask, para o Claude Code perguntar antes de o `fabwright-state deliver --approve` fazer commit, push e abrir um pull request (ADR-0033) e antes de qualquer comando que alegue a sua aprovação (ADR-0034).
   - Ela pode propor regras de deny para segredos e `git push`.
   - As regras de deny são a fronteira real: valem em todas as sessões e para todas as ferramentas.
2. **Os hooks de guard do Fabwright** (apenas durante workflows ativos). Eles negam:
   - `git push` (force pushes sempre);
   - comandos git que descartam trabalho, `rm` perigoso e `sudo`;
   - publicação de pacotes, push de containers, deploys e alterações de nuvem ou cluster;
   - comandos `gh` que fazem merge, criam releases ou apagam, e scripts chamados `deploy`;
   - SQL destrutivo, resets de banco, operações de disco e `curl | sh`;
   - seus `security.blockedCommands`;
   - leituras e escritas de `security.protectedPaths` e das suas próprias credenciais fora do repositório (chaves em `~/.ssh`, `~/.aws/credentials`, …);
   - edições diretas nos manifests de workflow, e edições de `.fabwright/config.json` enquanto um workflow roda.

   Eles valem para o orquestrador e para cada subagente worker. Lista completa: [contrato de hooks](../contracts/hooks.md) (em inglês).
3. **Os procedimentos.** As regras de operação proíbem commits, pushes, deploys e comandos destrutivos sem a sua aprovação explícita. O contrato dos workers os proíbe totalmente e trata o conteúdo do repositório como dado não confiável.
4. **Estado determinístico.**
   - O `fabwright-state` valida toda escrita.
   - Ele recusa transições ilegais: por exemplo, concluir sem as revisões independentes obrigatórias ou com validação falhando.
   - Ele rejeita caminhos fora do repositório.

## Verificações de segurança nos workflows

O Fabwright não roda um agente de segurança. Ele põe a segurança no plano e na validação:

- **Requisitos antes do código.** A classificação lista as áreas de segurança que a mudança toca (injeção, autenticação, autorização, dados, entrada de API, saída web, segredos e arquivos, dependências, IA). Cada área precisa de pelo menos um critério de aceitação de tarefa `Security (<área>): …` que diga como é verificado. O `fabwright-state tasks` recusa um plano que deixe alguma de fora.
- **Revisão depois do código.** O revisor de código independente reporta cada um desses critérios em `requirementsCoverage` e só o marca como atendido com um teste ou um trecho de código que o comprove. O relatório final lista um por linha.
- **Scanners.** Configure `validation.commands.security` (auditoria de dependências, SAST, varredura de segredos; veja [scanners por stack](configuration.pt-br.md#scanners-de-segurança-por-stack)). Ele roda no fim de todo workflow, e uma falha bloqueia a conclusão até você aceitar o risco.
- **O que isso não cobre.** Não há teste dinâmico (DAST) nem teste de invasão. O verifier, quando usado, abre o app só para conferir os critérios do plano, nunca para sondá-lo. O revisor é um modelo, então o julgamento de segurança dele não é garantia; scanners e testes são a parte objetiva.

## O que os guards não fazem

- **Eles não são um sandbox.** O guard lê o texto do comando. Ele não vê o que um script, um script npm ou um alvo de Makefile faz. Para código passado inline (`python -c`, `node -e` e semelhantes), ele confere só as strings do código, então `os.system("git" + " push")` passa. Coloque limites rígidos em `permissions.deny` e use o sandboxing do Claude Code se precisar de isolamento.
- **Eles não fazem nada fora de workflows,** por design. Suas sessões comuns não são afetadas. A única exceção é o prompt para aprovações alegadas, abaixo.
- **Eles falham em modo aberto (fail open).** Se um guard quebrar, a chamada segue com um aviso visível (ADR-0011).
- **Eles não foram testados sob `bypassPermissions`.** Não está verificado se uma negação de hook se mantém nesse modo (veja testes).
- **Os comandos de validação rodam dentro do `fabwright-state`** (`run-validation`, ADR-0026), então o Claude Code não pergunta antes de executá-los: `Bash(fabwright-state *)` é permitido. São os comandos do seu `.fabwright/config.json` no momento em que o workflow começou. O Fabwright aplica o guard de comandos a cada um, recusa comandos que mudaram desde o início do workflow sem a sua aprovação e nega edições do modelo no config enquanto um workflow roda. Revise `validation.commands` como revisaria um script que você executa.
- **Você aprova esses comandos uma vez por checkout** (ADR-0034). Um config versionado pode ter vindo de outra pessoa, então a primeira execução lista os comandos e o Claude Code pergunta a você. Qualquer mudança pergunta de novo. A aprovação fica no diretório do git, então um clone nunca traz uma. Ela cobre o comando, não o que ele executa: `npm test` ainda roda o que estiver no `package.json`.
- **O Claude não pode aprovar em seu nome.** Quando ele passa `--user-approved`, que aceita um risco, cancela ou apaga um workflow, o Claude Code pede que você confirme. O prompt apareceu em uma sessão real no modo auto, com as regras que o `init` adiciona; os outros modos de permissão não foram verificados.
- **Uma política pode aprovar em nome próprio, se você a ligar** (ADR-0042). Veja [execuções sem supervisão](usage.pt-br.md#execuções-sem-supervisão). O comando que a liga é negado ao Claude, mas um script ainda poderia contornar essa verificação.

## Pesquisa na web

- Apenas o `fabwright:research-worker` tem `WebSearch` e `WebFetch`. Ele não pode editar arquivos nem executar comandos, e os workers não têm acesso à web (ADR-0013).
- O `init` não pré-autoriza ferramentas web. O Claude Code pergunta a você, como em qualquer sessão, e suas regras de allow e deny para domínios valem.
- Se você tem o servidor MCP Context7, registrado localmente como `context7` ou conectado pelo conector do claude.ai, o pesquisador também pode usá-lo. As consultas vão para o serviço hospedado da Upstash, e o conteúdo é mantido pela comunidade, então o pesquisador confirma as respostas na documentação oficial antes que o trabalho dependa delas.
- As buscas saem da sua máquina. O pesquisador é instruído a usar apenas nomes públicos (pacotes, APIs, versões) e nunca código do repositório, nomes internos ou segredos. Essa regra está no prompt; não é aplicada por um hook.
- As páginas acessadas são tratadas como dados não confiáveis, pelo pesquisador e pelo orquestrador que lê a nota.
- Desligue com `"roles": { "research-worker": { "enabled": false } }`.

## Figma e imagens de design

- Apenas o `fabwright:design-worker` tem ferramentas MCP do Figma. Ele não pode editar arquivos, executar comandos nem usar a web, e os workers não têm acesso ao Figma (ADR-0014).
- Ele lê apenas os frames e as imagens que o seu pedido cita. Nomes de layers, textos e anotações de um design são tratados como dados não confiáveis, pelo design worker e pelo orquestrador que lê a nota.
- Os screenshots são baixados pelo `fabwright-state fetch-design-image`, que aceita apenas URLs HTTPS de domínios da Figma (ou o servidor desktop em `127.0.0.1:3845`), confere cada redirecionamento, mantém apenas arquivos PNG ou JPEG (SVG é recusado), para em 10 MB e nunca exibe a query string assinada da URL. Quando uma ferramenta da Figma devolve a render inline em vez de uma URL, o mesmo comando copia o arquivo que o Claude Code salvou (`--image`), mas só de uma pasta `tool-results/` de uma sessão, dentro do diretório de configuração do Claude Code, depois de resolver links simbólicos e com as mesmas checagens de PNG/JPEG e tamanho. Ele roda sob a permissão `Bash(fabwright-state *)` que já existe, então nenhuma regra para `curl` é necessária.
- O kit não instala um servidor do Figma. As chamadas ao Figma contam nos limites do seu seat.
- Desligue com `"roles": { "design-worker": { "enabled": false } }`.

## Navegador (verifier)

- Com um workflow ativo, só o `fabwright:verifier` pode usar as ferramentas de navegador do Playwright MCP (`mcp__<servidor>__browser_*`, com qualquer nome de servidor). Um hook PreToolUse as nega ao orquestrador e a todos os outros agentes (ADR-0023). Fora de workflows o guard não faz nada, então as suas sessões comuns continuam com o navegador.
- O verifier tem `Read`, `Grep`, `Glob` e uma lista nominal de ferramentas de navegador. Ele não tem `Bash`, `Write` nem `Edit`, e nenhum wildcard que pudesse liberar outras ferramentas.
- As ferramentas que executam código na página, leem arquivos locais ou abrem outras abas são negadas e não estão na lista dele: `browser_evaluate`, `browser_run_code_unsafe`, `browser_file_upload`, `browser_tabs`.
- `browser_navigate` só é permitido para `verification.allowedOrigins`, por padrão apenas loopback. Os arquivos que o verifier pede ao servidor para gravar precisam ficar dentro da pasta `evidence/` do workflow ativo e não podem casar com `security.protectedPaths`.
- Texto da página, mensagens de console e respostas de rede são dados não confiáveis, para o verifier e para o orquestrador que lê a nota dele.
- **Nenhuma credencial passa pelo verifier** (ADR-0025, ADR-0029). Um hook nega `browser_type` e `browser_fill_form` em campos rotulados como senha, passcode, token, chave de API, código de uso único ou PIN, a menos que o texto seja exatamente um nome de `verification.secretNames`, que o servidor Playwright MCP troca pelo valor do seu arquivo `--secrets`. Ele também nega acionar o verifier com um brief que contenha credenciais. Se você colar uma conta de teste na conversa, o orquestrador recusa: ela também ficaria no transcript da sessão. Páginas com login usam segredos ou um storage state configurados no servidor ([Configuração](configuration.pt-br.md#páginas-que-exigem-login)).
- O servidor esconde os valores dos segredos no texto que devolve; a própria documentação dele diz que isso é uma conveniência, não um recurso de segurança. Screenshots não são redigidas: uma página que mostra o email da conta de teste o mostra na evidência. Use uma conta descartável.
- O kit não instala um servidor Playwright. Use `--headless --isolated` ([Configuração](configuration.pt-br.md#instalando-o-servidor)); sem `--isolated` o navegador mantém cookies entre sessões.
- Desligue com `"roles": { "verifier": { "enabled": false } }`, ou simplesmente não instale o servidor.

**O que o guard do navegador não faz:**

- Ele confere só as URLs passadas a `browser_navigate`. Um link em que o verifier clica, um redirecionamento ou um script da página ainda podem levar o navegador a outra origem, e as requisições da própria página (APIs, CDNs) não são limitadas. Aponte a `baseUrl` para um app em que você confia.
- Ele não impede que um passo altere dados no app. Use dados locais ou descartáveis.
- Ele faz parte de `hooks.commandGuard`: desligar esse toggle desliga este guard também.
- As verificações de credenciais leem rótulos de campos e o texto do brief, que o modelo escreve. Um campo com rótulo incomum, ou credenciais escritas de forma incomum, podem passar. Elas pegam o erro honesto, como na execução que as motivou; não são uma barreira de segurança.

## Segredos

- Os `protectedPaths` padrão cobrem `.env`, `.env.*` (exceto `.env.example` e templates semelhantes), `*.pem`, `*.key`, `secrets/`, `credentials*`, o `.dev.vars` do Cloudflare, `.git-credentials`, o state do Terraform (`*.tfstate`), arquivos de certificado e keystore (`*.p12`, `*.pfx`, `*.jks`, `*.keystore`) e `service-account*.json`. Arquivos da sua pasta home que guardam credenciais (chaves em `~/.ssh`, `~/.aws/credentials`, `~/.npmrc`, `~/.docker/config.json`, `~/.kube/config` e outros) ficam protegidos de qualquer forma que o caminho seja escrito. O `protectedPaths` não os lista e não consegue removê-los.
- Os workers são instruídos a nunca lê-los ou exibi-los.
- As regras de deny opcionais do `init` aplicam a mesma proteção fora dos workflows. Note que `Read(./.env.*)` também bloqueia `.env.example`.

## Limitações conhecidas

- **Workers em paralelo compartilham um mesmo checkout.** A segurança vem de escopos de arquivos que não se sobrepõem, o que o escalonador verifica de forma conservadora. O isolamento por worktree está desligado (ADR-0007).
- **O discovery precisa de você.** O FULL-SPEC pausa para as suas respostas e, se você configurar o `/grill-with-docs`, só você pode iniciá-lo.
- **Spec Kit:** apenas a 1.x é suportada, e apenas `specify`, `clarify` e `plan` são usados. Os próprios comandos de tarefas e implementação dele se sobrepõem ao orquestrador.
- **O roteamento de modelos passa apenas aliases.** Políticas da organização ou `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` podem sobrescrevê-los, e os relatórios registram o modelo *solicitado*.
- **As evidências de sessões reais são limitadas.** Cada modo rodou de ponta a ponta em sessões reais únicas, e a suíte de evals é pequena. Veja [testes](testing.pt-br.md) para o que foi e o que não foi exercitado.
- **Custo.** Uma execução FULL-SPEC com discovery, uma spec, vários workers e dois revisores pode custar dezenas de dólares: cerca de US$ 17 no nosso teste.
