[English](README.md) · **Português (Brasil)**

# fabwright: plugin Fabwright para o Claude Code

Classifica pedidos de desenvolvimento em workflows **QUICK**, **STANDARD** ou **FULL-SPEC** e os executa com estado rastreado e validado em `.fabwright/`, dentro do seu repositório.

Instale a partir do GitHub (ou passe o caminho de um clone local para `marketplace add`):

```bash
claude plugin marketplace add leoarkiteto/fabwright
claude plugin install fabwright@fabwright
```

- `/fabwright:init`: configuração opcional por repositório (config, `.gitignore`, permissões, regras). Escreve apenas o que você aprovar, e `--remove` desfaz. `--verifier` configura as verificações no navegador.
- `/fabwright:start <pedido>`: classifica o pedido e executa o workflow correspondente (`--mode` para forçar um, `--follows <workflow>:I1,I2` para corrigir issues de um workflow anterior, `--ref <ticket>` para a branch e o PR).
- `/fabwright:resume [workflow-id] [resposta]`: continua um workflow pausado ou interrompido.
- `/fabwright:status [workflow-id]`: lista os workflows e o próximo passo de cada um ativo, e as issues não resolvidas de todos os workflows. Somente leitura.
- `/fabwright:deliver [workflow-id]`: transforma um workflow concluído em uma branch, um commit, um push e um pull request em rascunho (gh ou glab), depois que você aprova o plano.
- `/fabwright:archive [workflow-id...]`: move workflows concluídos ou cancelados para `.fabwright/workflows/.archive/`, restaura um, ou os apaga de vez depois que você confirma.

Requer Node.js ≥ 18 (ferramentas determinísticas de estado, expostas como `fabwright-state` no `PATH` do Bash). A documentação completa, os contratos e as decisões de design ficam no repositório do kit, em `docs/` (os guias têm versão em português: `docs/guide/*.pt-br.md`).

## Permissões

Workflows que delegam para workers precisam de duas regras de permissão (allow) nas configurações do projeto, porque a pré-aprovação no nível da skill termina quando os subagentes retornam (ADR-0010):

```json
{ "permissions": { "allow": ["Bash(fabwright-state *)", "Edit(/.fabwright/**)"] } }
```

O `fabwright-state` só escreve estado validado de workflow em `.fabwright/`, e também serve os procedimentos do plugin (`fabwright-state guide`). Sem essas regras, o Claude Code pergunta toda vez.

As integrações opcionais precisam de acessos próprios:
- Se você configurar o `/grill-with-docs` para o discovery, ele lê seus arquivos de formato de onde está instalado (por exemplo `~/.claude/skills/domain-modeling/`) e escreve `GLOSSARY.md` e `docs/adr/`. Para uma instalação no escopo do usuário, o `/fabwright:init` oferece o componente opcional `discovery-permissions`, que adiciona `Read(~/.claude/skills/domain-modeling/**)`.
- O `speckit-specify` do Spec Kit escreve `specs/` e `.specify/feature.json`.

## Hooks de segurança

Enquanto um workflow está ativo, os hooks do plugin negam o seguinte, na sessão principal e nos workers, com um motivo que o modelo precisa relatar:
- `git push` (a menos que `security.allowGitPush` esteja ativo; force pushes são sempre negados);
- comandos git destrutivos e `rm`, `sudo`;
- publicação de pacotes, push de containers, deploys e alterações de cluster ou infraestrutura;
- comandos destrutivos de banco de dados;
- arquivos que correspondem a `security.protectedPaths` (`.env`, chaves, `secrets/`, …);
- edições diretas nos manifests de workflow e no arquivo do pedido, e edições de `.fabwright/config.json`;
- ferramentas de navegador para qualquer um além do verifier, páginas fora de `verification.allowedOrigins`, digitação em campos de senha, token ou código de uso único, e um brief do verifier que leve credenciais.

Cada nova sessão também recebe um aviso curto listando os workflows que podem ser retomados. Após uma edição, os hooks validam `.fabwright/config.json` e os manifests. Quando um worker ou reviewer começa, um hook lhe entrega o contrato; quando termina, um hook confere o relatório JSON dele e, se o `fabwright-state` fosse rejeitá-lo, devolve-o uma vez para correção. Em repositórios sem `.fabwright/`, os hooks não fazem nada. Cada hook pode ser desligado em `hooks`, no `.fabwright/config.json`, exceto um: quando o Claude alega a sua aprovação (`fabwright-state … --user-approved`, `deliver --approve`), o Claude Code pede que você confirme. A primeira validação em um checkout também pergunta assim e lista os comandos (ADR-0034).

Os guards são uma rede de proteção de melhor esforço, não um sandbox. Coloque limites rígidos em `permissions.deny`. Veja `docs/contracts/hooks.md` e o ADR-0011.

Status: beta (a release está no README do kit; os critérios para a 1.0 estão em docs/final-report.md). Os três modos estão implementados e cada um foi exercitado de ponta a ponta em sessões reais. Uma pequena suíte de evals comportamentais fica em `evals/` (veja docs/guide/testing.pt-br.md no kit).
