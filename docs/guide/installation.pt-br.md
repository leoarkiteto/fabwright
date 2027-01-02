[English](installation.md) · **Português (Brasil)**

# Instalação

O kit tem duas camadas (contrato: [installation.md](../contracts/installation.md), em inglês).

1. **O plugin.** O gerenciador de plugins do Claude Code o instala, atualiza e remove. Ele não escreve nada nos seus repositórios.
2. **A integração com o repositório** (opcional, por repositório). O `/fabwright:init` a adiciona, com a sua aprovação para cada arquivo.

## 1. Instale o plugin

```bash
claude plugin marketplace add leoarkiteto/fabwright             # a partir do GitHub
# ou de um clone local:  claude plugin marketplace add /caminho/para/fabwright
claude plugin install fabwright@fabwright             # adicione --scope project para compartilhar com o repositório
```

Instalar a partir do GitHub usa suas credenciais do git. Se o repositório for privado, cada pessoa precisa de acesso de leitura a ele.

Para conferir: `claude plugin list` mostra `fabwright`, e `/fabwright:start` aparece no menu de slash commands.

**Requisitos:**
- Claude Code ≥ 2.1.323, como o manifesto do plugin declara: os hooks SubagentStart e SubagentStop precisam dela. Os evals precisam de ≥ 2.1.269.
- Node.js ≥ 18 no `PATH`. As ferramentas em `bin/` e os hooks do plugin rodam com `node`.

O plugin funciona sem o `init`: ele usa os defaults e cria `.fabwright/workflows/` no primeiro workflow.

### Integrações opcionais

| Integração | Usada para | Instalação |
|---|---|---|
| `/grill-with-docs` | outra forma de conduzir o discovery do FULL-SPEC, no lugar da entrevista própria; precisa de `discovery.provider: "grill-with-docs"` | `claude plugin install mattpocock-skills@claude-plugins-official`, ou `npx skills add mattpocock/skills` |
| GitHub Spec Kit 1.x | especificação do FULL-SPEC (`speckit-specify`, `clarify`, `plan`) | `specify init --here --integration claude` no repositório |

O Fabwright nunca as instala por conta própria, e o `fabwright-state providers` mostra o que ele usa. Nenhuma é necessária: o FULL-SPEC tem sua própria entrevista, que também mantém o `GLOSSARY.md` e os ADRs, e seus próprios templates de spec.

## 2. Configure um repositório: `/fabwright:init`

Execute `/fabwright:init` dentro do Claude Code, no repositório alvo. Ele:

1. **Inspeciona** o repositório, somente leitura: estado do git, candidatos a comandos de validação em `package.json`, `Makefile`, `pyproject.toml`, `Cargo.toml` e `go.mod`, configurações e regras existentes, Spec Kit, glossário e ADRs.
2. **Pergunta** quais componentes você quer e onde ficam as regras de permissão.
3. **Mostra um plano** com uma prévia de cada mudança e um hash do plano.
4. **Não escreve nada até você aprovar.** Depois aplica exatamente aquele plano (`fabwright-install apply --plan-hash …`, que recusa se algo mudou desde então).
5. **Verifica:**
   - se a config é válida;
   - se os arquivos de configuração são lidos sem erro;
   - se os hooks ficam em silêncio para um comando inofensivo;
   - se o recibo é válido.

| Componente | Arquivo | Padrão |
|---|---|---|
| `config` | `.fabwright/config.json`: versão do schema mais os comandos de validação que você confirmou | recomendado |
| `gitignore-block` | bloco marcado no `.gitignore` ignorando `.fabwright/workflows/` | recomendado |
| `settings-permissions` | adiciona `Bash(fabwright-state *)` e `Edit(/.fabwright/**)` a `permissions.allow`, e `Bash(fabwright-state deliver *--approve*)` e `Bash(fabwright-state *--user-approved*)` a `permissions.ask`, em `.claude/settings.local.json` (ou `.claude/settings.json`) | recomendado |
| `settings-permissions` com regras de deny | adiciona `Read(./.env)`, `Read(./.env.*)`, `Read(./**/*.pem)`, `Read(./**/*.key)`, `Read(./**/secrets/**)` e `Bash(git push *)` a `permissions.deny`. Elas valem em **todas** as sessões | opcional |
| `discovery-permissions` | adiciona `Read(~/.claude/skills/domain-modeling/**)` ao mesmo arquivo de configurações, para que o `/grill-with-docs` leia seus arquivos de formato (`GLOSSARY-FORMAT.md`, `ADR-FORMAT.md`) sem perguntar. Somente leitura; escrever `GLOSSARY.md` e `docs/adr/` ainda pede permissão. É ignorado quando a skill está no repositório (nenhuma regra necessária) ou não está em `~/.claude/skills/` | opcional; só é útil com `discovery.provider: "grill-with-docs"` e a skill instalada no escopo do usuário |
| `rules` | `.claude/rules/fabwright-workflow.md`: instruções permanentes curtas | opcional |
| `claude-md-block` | bloco marcado no `CLAUDE.md` | opcional; prefira `rules` |

**Por que as regras de allow.** Uma skill pré-aprova suas ferramentas apenas no próprio turno, e essa aprovação termina quando os workers delegados retornam. Sem as duas regras, o Claude Code pergunta toda vez que o orquestrador registra um resultado (ADR-0010). As duas regras são restritas:
- o `fabwright-state` só escreve estado validado em `.fabwright/`;
- a regra de edição cobre apenas `.fabwright/`.

**Por que as regras de ask.** O único comando do `fabwright-state` que vai além do seu checkout é o `deliver --approve`, que faz commit, push e abre um pull request. O Claude Code confere as regras de ask antes das de allow, então pergunta antes de esse comando rodar mesmo com `Bash(fabwright-state *)` liberado (ADR-0033). A segunda regra cobre o `--user-approved`, a flag com que o Claude diz que você aprovou algo, como aceitar um risco ou apagar um workflow (ADR-0034). Se você configurou o repositório antes de essa regra existir, execute `/fabwright:init` de novo.

O que o `init` registra: `.fabwright/install.json`, um recibo com o hash de cada arquivo, bloco ou conjunto de entradas que ele possui.

Os mesmos passos funcionam a partir de um shell:

```bash
fabwright-install inspect
fabwright-install plan --components config,gitignore-block,settings-permissions --test "npm test"
fabwright-install apply --plan-hash <hash> --components config,gitignore-block,settings-permissions --test "npm test"
fabwright-install status
```

**Verificações no navegador.** Se o seu repositório é um app web, o `/fabwright:init --verifier` configura o verifier: a URL do app, um arquivo para uma conta de teste e o servidor Playwright MCP, em um único plano aprovado. O `init` oferece isso quando encontra o servidor ([Configuração](configuration.pt-br.md#configurando-tudo-de-uma-vez)).

(O `fabwright-install` está no `PATH` dentro do Claude Code. Em um terminal, use `<diretório do plugin>/bin/fabwright-install`.)

## 3. Adoção pelo time

Faça commit de `.fabwright/config.json`, além de `.claude/settings.json` e `.claude/rules/fabwright-workflow.md` se você os escolheu. Para oferecer o plugin a todos que abrirem o repositório, adicione isto ao `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "fabwright": { "source": { "source": "github", "repo": "leoarkiteto/fabwright" } }
  },
  "enabledPlugins": { "fabwright@fabwright": true }
}
```

- A chave do marketplace é o `name` em `.claude-plugin/marketplace.json`.
- O `extraKnownMarketplaces` passa a valer depois que um colaborador aceita o diálogo de confiança da pasta.
- Cada colaborador ainda instala o plugin uma vez: `claude plugin install fabwright@fabwright --scope project`.
- Cada colaborador aprova os comandos de validação uma vez, na primeira execução em seu checkout (ADR-0034).

Esses formatos vêm da documentação do Claude Code em 2026-11-10. O kit ainda não exercitou uma adoção pelo time.

## 4. Atualização

- **Plugin:** `claude plugin update fabwright@fabwright` (ou a atualização automática do marketplace).
- **Integração com o repositório:** execute `/fabwright:init` de novo.
  - Conteúdo do Fabwright não modificado é atualizado quando a versão do kit mudou. Arquivos ausentes são oferecidos para recriação.
  - Qualquer coisa que você editou é reportada como `user-modified` e deixada como está.

### A partir da 0.7 ou anterior (AI Software Factory Kit)

Até a 0.7.0-beta o kit se chamava AI Software Factory Kit: plugin `factory`, marketplace `ai-software-factory-kit`, estado em `.factory/`. Desde a 0.8.0-beta ele é o Fabwright (ADR-0021).

1. Troque o plugin: `claude plugin uninstall factory`, depois adicione o marketplace de novo e rode `claude plugin install fabwright@fabwright` (seção 1). O GitHub redireciona a URL antiga do repositório.
2. Em cada repositório, rode `/fabwright:init`. Ele encontra o `.factory/` antigo e primeiro mostra um plano de migração (`fabwright-install migrate`). Nada é gravado antes da sua aprovação.
   - `.factory/` vira `.fabwright/`, com os workflows. Caminhos antigos e nomes de agentes `factory:` dentro dele são reescritos, então um workflow pausado continua com `/fabwright:resume`.
   - Os blocos antigos do `.gitignore` e do `CLAUDE.md`, o arquivo de regras antigo e as duas regras de permissão antigas são removidos se você não os editou. Em seguida o `init` os instala de novo com os nomes novos.
   - O que você editou fica onde está e é reportado, para você remover à mão.
3. Se você compartilhou `.claude/settings.json` ou `enabledPlugins` com o time, atualize os nomes do plugin e do marketplace lá também.

## 5. Remoção

- `/fabwright:init --remove` (ou `fabwright-install remove`) mostra um plano de remoção e então apaga apenas o conteúdo do Fabwright que está intacto:
  - arquivos inteiros que o Fabwright criou;
  - seus blocos marcados;
  - as entradas de permissão que ela adicionou.

  Suas edições, suas próprias entradas de permissão e `.fabwright/workflows/` permanecem.
- Depois, `claude plugin uninstall fabwright`.
