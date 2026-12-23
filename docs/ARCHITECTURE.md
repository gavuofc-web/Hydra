# Arquitetura do VELTRI BOT

## Visão geral

O projeto é um bot Discord em TypeScript ESM (`NodeNext`, tipagem estrita), organizado em camadas com dependências explícitas. Todo o estado de negócio fica no SQLite. A IA é um serviço opcional isolado atrás de uma engine central.

```text
src/index.ts          → dotenv, valida env, cria runtime, registra eventos, login, shutdown
src/app.ts            → wiring (AppContext, Client, InteractionRouter)
src/app-context.ts    → interface central com todos os serviços
src/events/           → ready (registro de comandos), interactionCreate, messageCreate, guildMemberAdd
src/interactions/     → roteador de comandos/botões/selects/modais e handlers
src/commands/         → definições slash e execução
src/components/v2/    → painéis nativos Components V2
src/modules/sales/    → catálogo, clientes, tickets, pedidos, pagamentos
src/modules/automod/  → detectores determinísticos, config, moderação e serviço
src/ai/               → engine, perfis, providers, saúde/circuit breaker
src/services/         → configuração por guild, logs, permissões
src/database/         → SQLite, migrations versionadas e transações
```

## Decisões centrais

- **Sem dependência de SDK de IA**: os adapters usam `fetch` nativo com `AbortSignal.timeout`, permitindo injeção de `fetchImpl` em testes.
- **Seleção de IA pelo usuário**: não existe provedor/modelo padrão. Um provedor só fica habilitado se tiver chave no `.env`; um perfil só tem candidatos se `AI_PROFILE_<NOME>` for definido. Modelos não são escolhidos automaticamente.
- **Chaves nunca persistem**: o banco guarda apenas configuração de provedores/perfis sem chaves e metadados de saúde. O logger redige segredos registrados.
- **IA não decide preço nem punição**:
  - `order_summarizer` gera resumo/requisitos do briefing; o resumo passa por Zod e o preço final só muda via equipe.
  - `automod_analyzer` apenas sinaliza `alerta_para_revisao`; nunca chama timeout/ban.
  - `embed_generator` só propõe descrição de catálogo; preços não são tocados.
  - `sales_assistant` é um rascunho textual limitado, sem poder sobre dados do pedido.
- **Preços em centavos inteiros** (`INTEGER` no SQLite), com helpers de conversão/formatação BRL em `src/utils/format.ts`.
- **Componentes V2 reais**: containers, texto e action rows com `MessageFlags.IsComponentsV2`; nenhum embed tradicional é usado.

## Persistência (`SQLite`)

- Engine `better-sqlite3`, modo WAL e `foreign_keys = ON`.
- Migrations em `src/database/migrations`, controladas pela tabela `schema_migrations`. A migration `001_initial` cria:
  - `guild_settings` (chave/valor por guild, ex.: canal de painel/log, categoria de tickets)
  - `clients` (cliente Discord único por guild)
  - `services` (catálogo com preço mínimo/máximo em centavos e `active`)
  - `tickets` (um ticket aberto por dono via índice único parcial)
  - `orders` (status, briefing, preço final, atribuição, entrega/conclusão)
  - `order_history` (auditoria de cada ação)
  - `payments` (valor, método, referência, ator)
  - `automod_configs` (módulos, limites e canal de logs)
  - `automod_violations` (regra, severidade, ação, trecho e metadados)
  - `system_logs` (log operacional/auditoria)
  - `ai_providers` e `ai_profiles` (configuração sem segredos + saúde)
- Transações são expostas por `Database.transaction` e usadas em operações compostas (pedidos, pagamentos, config).

## VELTRI SALES

### Fluxo principal

1. Administrador publica `/painel-vendas` → `buildSalesPanel` com select de serviços ativos e botão de pedidos.
2. Usuário escolhe o serviço no select → botões `sales:open-ticket:<serviceId>`.
3. Abrir ticket:
   - valida serviço ativo;
   - cria canal privado em categoria configurada (ou cria a categoria), com permissões para cliente, bot e cargos de staff;
   - registra cliente, ticket e pedido (`aguardando_detalhes`) em transação;
   - se o registro falhar, o canal criado é removido;
   - envia introdução V2 no ticket com botão de briefing.
4. Botão de briefing abre modal (`sales:briefing-modal:<orderId>`) com descrição, referências e prazo.
5. Envio do modal:
   - grava briefing e move para `aguardando_orcamento`;
   - chama `ctx.ai.summarizeOrder` (perfil `order_summarizer`); se a IA falhar/estiver ausente, usa `deterministicOrderSummary`;
   - publica/atualiza a mensagem-resumo no ticket com botões de equipe;
   - o resumo nunca define preço.
6. Equipe atua pelos botões ou por `/pedido`:
   - assumir → `em_atendimento` (atribuição única);
   - definir preço → `aguardando_pagamento`;
   - registrar pagamento (parcial ou total) → `pago` apenas quando quitado;
   - entregar (nota obrigatória) → `entregue`;
   - concluir → `concluido`;
   - cancelar → `cancelado`.
7. Cada ação grava `order_history` e log no `LoggingService`; o resumo no ticket é atualizado.

### Regras de transição

- Pedidos terminais (`concluido`, `cancelado`) não mudam mais.
- Briefing só pode ser preenchido antes do orçamento/pagamento.
- Preço final só antes de pagamento e nunca menor que o já pago.
- Pagamento exige `aguardando_pagamento`, não excede o restante e quita o pedido quando soma o preço.
- `pago` não é definido manualmente sem pagamento integral.
- `entregue` exige `pago` e nota; `concluido` exige `entregue`.

### Catálogo

- Semeado automaticamente por guild na primeira leitura (`ensureDefaults`): Banner para Discord (500–1000), Foto de perfil (500–800), Logo simples (1000–1500), Pacote básico (1500–2000). Novos produtos começam ativos, visíveis e disponíveis para compra.
- Controles persistentes em `services`: `active` (ativação legada do catálogo), `is_visible` (exibição no painel público) e `available_for_purchase` (novas compras). Visibilidade e disponibilidade para compra são independentes: um produto pode ficar visível no catálogo administrativo e ainda assim indisponível para compra; o painel público oculta produtos não compráveis e o atendimento bloqueia seleção/abertura de novo ticket revalidando o estado no banco.
- Ocultar/mostrar e disponibilizar/desativar compras pelo editor salvam imediatamente no SQLite, preservam pedidos, pagamentos e histórico existentes, e atualizam a mensagem pública do painel quando ela existe.
- Editável por `/catalogo preco|descricao|ativar|desativar`; o último serviço ativo não pode ser desativado.
- `/catalogo gerar-descricao` usa o perfil `embed_generator` e aplica apenas a descrição validada.

## VELTRI AUTOMOD

### Pipeline de mensagem (`messageCreate`)

1. Ignora DMs, bots, mensagens de membros isentos (dono, bots, Administrator, ManageGuild, ManageMessages, cargos `STAFF_ROLE_IDS`/administradores) ou guild com Automod desativado.
2. Avalia regras determinísticas:
   - **anti-invite** (tem prioridade sobre link) → detecta `discord.gg`, `discord.com/invite`, `discordapp.com/invite`, `discord.me`, entre outros;
   - **anti-link** → URLs/domínios fora de convites, ignorando e-mails;
   - **anti-mention** → menções de usuário/cargo; `@everyone`/`@here` contam como 3 e geram severidade alta;
   - **anti-spam** → mensagens normalizadas repetidas em janela configurável;
   - **anti-flood** → volume total de mensagens por canal/usuário na janela.
3. Se houver violações, `ModerationService` remove a mensagem e aplica a punição gradual conforme infrações **determinísticas de mensagem** nas últimas 24h:
   1. `aviso` (sem timeout);
   2. `timeout_5m`;
   3. `timeout_30m`;
   4. `timeout_2h`.
4. Se `ai_analysis` estiver ativo e `hasSuspiciousHints` indicar ≥2 indícios (palavras como nitro/grátis/clique/login/urgente etc.), agenda análise assíncrona com cooldown de 2 min por usuário. Se a IA responder `suspicious: true`, grava violação `analise_ia` com ação `alerta_para_revisao` e `metadata.punished = false`. Falha de IA é apenas logada em `debug`.

### Anti-raid (`guildMemberAdd`)

- Conta entradas por janela (`raid_joins`/`raid_window_seconds`). Ao atingir o limite, ativa o modo raid, que permanece por `max(4 × janela, 60s)`.
- Entradas seguintes durante o raid com conta mais nova que `raid_min_account_age_days` recebem quarentena (timeout de 10 min).
- Detectores mantêm estado em memória por processo; configuração e violações ficam no SQLite.

### Configuração e logs

- `AutomodConfigService` faz upsert de módulos/limites, valida intervalos e sincroniza `log_channel_id` com `guild_settings`.
- `LoggingService` persiste em `system_logs` e, se houver canal configurado, envia um container V2 (com fallback textual se o canal não aceitar Components V2).

## VELTRI AI

### Engine (`src/ai/engine/ai-engine.ts`)

- `AiRouter` resolve os candidatos do perfil na ordem configurada.
- `FallbackManager` executa até `AI_MAX_ATTEMPTS`, registrando tentativas (`success`, `failed`, `skipped`) com categoria e latência.
- `ProviderHealthRegistry` + `CircuitBreaker` controlam por provedor:
  - falhas consecutivas abrem o circuito por `AI_CIRCUIT_OPEN_MS`;
  - `auth`/`credits`/`rate_limit` entram em cooldown (com `Retry-After` quando presente);
  - `bad_request` não conta para abrir o circuito;
  - half-open permite uma tentativa de sondagem.
- `onHealthUpdate` persiste a saúde via `AiStateRepository` (sem segredos). `AiRouter` mantém a saúde por provedor compartilhada entre perfis.
- Respostas são validadas com `parseJsonFromModelText` + schema Zod do perfil. Conteúdo fora do schema é tratado como `invalid_response` e cai para o próximo candidato.
- `testProfile` faz uma chamada mínima ao primeiro candidato disponível usando o prompt/schema do perfil; `listModels` consulta `GET /models` de um provedor habilitado.

### Perfis e prompts

- `src/ai/profiles/order-summarizer.ts`: resumo estruturado (summary, requirements, flags), instruído a nunca alterar preços e a tratar o briefing como dado não confiável.
- `automod-analyzer.ts`: classifica suspeita/severidade/confiança/categorias/motivo; instruído a não punir e tratar a mensagem como dado não confiável.
- `embed-generator.ts`: título e descrição sem valores monetários.
- `sales-assistant.ts`: rascunho de resposta ao cliente com limite de 1600 caracteres e sem alterar preços/status.

### Sem IA configurada

- `getStatus()` reporta provedores `disabled`/`not_configured` e perfis indisponíveis.
- `summarizeOrder` lança `AiUnavailableError`; o handler de briefing captura e usa o resumo determinístico (`ai_summary_provider = 'deterministico (sem IA)'`).
- Automod segue com regras determinísticas; comandos `/ia` mostram o diagnóstico e instruções.

## Permissões

- **Admin**: permissão `Administrator` ou `ManageGuild` do Discord, ou cargo em `ADMIN_ROLE_IDS`.
- **Staff**: admin ou cargo em `STAFF_ROLE_IDS`.
- Comandos administrativos: `/painel-vendas`, `/catalogo`, `/painel-automod`, `/automod`, `/ia`.
- Comandos de equipe: `/pedido`. Botões de equipe no ticket revalidam `requireStaff`.
- Exceções: ações fora de servidor retornam erro efêmero em Components V2.

## Erros, logs e encerramento

- Erros de domínio (`ValidationError`, `ConflictError`, `NotFoundError`, `PermissionDeniedError`, `AiProviderError`, `AiUnavailableError`) são convertidos em containers V2 de erro pelo roteador.
- `Interactions` são sempre respondidas ephemeramente por padrão (`replyV2`), tratando `deferReply`/`replied`/`update`.
- `src/index.ts` valida o ambiente antes de criar o runtime, registra segredos no logger, fecha cliente e banco em `SIGINT`/`SIGTERM`, e captura rejeições/exceções não tratadas.
- Comandos são registrados no `ClientReady`: no guild de `GUILD_ID` quando definido, senão globalmente.
