[English](customize.md) · **Português (Brasil)**

# Personalize o Fabwright

O Fabwright não tem um sistema próprio de addons. Você acrescenta, troca ou desliga partes dele em `.fabwright/config.json`, e o estende com agentes e skills comuns do Claude Code. Todas as chaves estão descritas em [Configuração](configuration.pt-br.md).

| Eu quero… | Use |
|---|---|
| ensinar aos workers como este repositório faz as coisas | [`CLAUDE.md` e skills do projeto](#ensine-as-suas-convenções) |
| acrescentar um especialista, como um worker de dados ou mobile | [um papel de worker customizado](#acrescente-um-worker) |
| usar o meu agente no lugar de um worker embutido | [`roles.<nome>.agent`](#troque-um-worker-embutido) |
| deixar de usar um worker, o verifier ou os pesquisadores | [`roles.<nome>.enabled`](#desligue-partes) |
| ter mais ou menos revisões | [`review`](#desligue-partes) |
| compartilhar agentes entre repositórios | [um plugin seu](#compartilhe-entre-repositórios) |

Depois de uma mudança, rode `fabwright-state config`. Ele mostra a configuração em vigor e os erros, se houver. Enquanto um workflow roda, o modelo não pode editar o `.fabwright/config.json`; por isso, personalize entre um workflow e outro.

## Ensine as suas convenções

Comece por aqui: a maior parte da personalização não precisa de um papel novo. Os workers seguem o `CLAUDE.md` e as regras que valem para o código que alteram, e leem as skills de `.claude/skills/` que tratam dele. Veja [As convenções e skills do seu repositório](usage.pt-br.md#as-convenções-e-skills-do-seu-repositório).

Acrescente um papel só quando o trabalho precisar de outro limite de atuação, outras ferramentas ou outro modelo.

## Acrescente um worker

**1. Crie o agente**, por exemplo `.claude/agents/data-worker.md`:

```markdown
---
name: data-worker
description: Worker for data pipelines and warehouse models. Only for tasks dispatched by the Fabwright orchestrator with a task brief.
tools: Read, Grep, Glob, Edit, Write, Bash
model: sonnet
---

You are the **data-worker**.

**You own:** dbt models, pipeline code and their tests.

**You must not:** run a pipeline against a real warehouse, or change application code.

Follow the Fabwright **Worker Contract** exactly. If your context does not already hold it, run `fabwright-state guide agents/worker-contract` before doing anything else. The task brief you were given is your whole assignment.
```

Mantenha o último parágrafo: o contrato define o relatório que o Fabwright aceita. Não dê ao agente a ferramenta `Agent`; workers não delegam.

**2. Registre o papel** em `.fabwright/config.json`:

```json
{
  "schemaVersion": 1,
  "roles": {
    "data-worker": {
      "agent": "data-worker",
      "kind": "worker",
      "model": "efficient",
      "description": "dbt models, data pipelines and their tests. Not application code or its database migrations."
    }
  }
}
```

- `agent` é o nome do agente como o Claude Code o lista. Um agente que vem de um plugin é `<plugin>:<agente>`.
- `kind` precisa ser `worker` em um papel que recebe tarefas.
- `description` (até 300 caracteres) é o que o orquestrador lê para escolher o papel de cada tarefa. Diga o que o papel cobre e, onde ele fica próximo de outro papel, o que ele não cobre.
- `model` e `effort` são opcionais ([Configuração](configuration.pt-br.md#alterações-comuns)).

**3. Abra uma nova sessão do Claude Code**, para o agente novo ser carregado, e rode `fabwright-state config`. O Fabwright confere os campos do papel, não se o agente existe.

Em STANDARD e FULL-SPEC, o plano que você aprova mostra o papel de cada tarefa. É ali que você confere se o seu worker foi escolhido e pede a mudança se não foi. Em QUICK, o orquestrador normalmente escreve o código ele mesmo.

Um worker customizado recebe o mesmo tratamento de um embutido: o contrato ao iniciar, a conferência do relatório, as novas tentativas, os guards e a revisão independente.

## Troque um worker embutido

Aponte o papel para o seu agente. O resto do papel mantém os defaults:

```json
"roles": { "backend-worker": { "agent": "api-specialist" } }
```

Se o seu agente cobre algo diferente do embutido, sobrescreva também a `description`.

## Desligue partes

| Parte | Configuração | O que acontece |
|---|---|---|
| Um worker | `"roles": { "devops-worker": { "enabled": false } }` | Um plano que dá uma tarefa a ele é rejeitado, e o orquestrador escolhe outro papel |
| O verifier | `"roles": { "verifier": { "enabled": false } }` | O app rodando não é conferido no navegador |
| Os pesquisadores | o mesmo, para `research-worker` ou `design-worker` | Sem notas de pesquisa ou de design; o orquestrador diz o que fica sem verificação, ou pede imagens do design |
| Uma revisão | `"review": { "architecture": { "standard": "never" } }` | Essa revisão deixa de ser exigida nesse modo |
| A rodada extra para achados opcionais | `"review": { "fixNonRequired": "never" }` | Os achados opcionais viram issues de follow-up |
| Um hook | `"hooks": { "postEditFormat": false }` | Veja [hooks e segurança](configuration.pt-br.md#alterações-comuns) antes de desligar um guard |

Para ter menos revisões, mude `review`, não o `enabled` do revisor. Se uma revisão ainda for exigida e o revisor dela estiver desligado, o workflow não consegue concluir a revisão.

## Compartilhe entre repositórios

Coloque os agentes em um [plugin do Claude Code](https://code.claude.com/docs/en/plugins) seu e instale-o ao lado do Fabwright. Cada repositório então liga o que precisa em `roles`, com o nome completo do agente:

```json
"roles": {
  "data-worker": { "agent": "acme-data:data-worker", "kind": "worker", "description": "dbt models and data pipelines." }
}
```

Instalar o plugin não muda o Fabwright; quem muda é a entrada em `roles`. Remover a entrada remove o papel.

## Limites

- **Só dá para acrescentar workers.** O schema aceita papéis customizados de `reviewer` e `researcher`, mas os workflows chamam os embutidos pelo nome, então um papel extra nunca é usado. Você pode trocar os agentes deles, como em um worker, se o seu devolver o mesmo relatório ou a mesma nota.
- **Os modos e suas etapas são fixos.** Você pode mudar quando cada modo se aplica (`classification`) e quais revisões e verificações ele exige, mas não criar uma etapa ou um modo.
- **A máquina de estados, a validação do plano e o formato dos relatórios não podem ser desligados.** Pelo menos um papel de revisor precisa continuar ligado.
