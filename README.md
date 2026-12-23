# VELTRI BOT

Bot de Discord em **TypeScript** para vendas com tickets privados (**VELTRI SALES**), moderação automática (**VELTRI AUTOMOD**) e inteligência artificial multi-provedor (**VELTRI AI**), com persistência em SQLite e painéis nativos de **Components V2** (sem embeds tradicionais).

> A IA é totalmente opcional e controlada pelo `.env`. Sem provedor/modelo configurado, o bot continua funcionando: pedidos usam resumo determinístico, o Automod aplica apenas regras determinísticas e os comandos de IA informam que ela está indisponível.

## Recursos

### VELTRI SALES
- Catálogo inicial editável: Banner para Discord (R$ 5–10), Foto de perfil (R$ 5–8), Logo simples (R$ 10–15), Pacote básico (R$ 15–20).
- Painel V2 com select de serviços e abertura de ticket privado (canal + permissões por usuário/categoria).
- Briefing via modal, resumo por IA (perfil `order_summarizer`) com fallback determinístico.
- Preço final em centavos definido apenas pela equipe; histórico completo de status, pagamentos e entrega.
- Pagamentos parciais/totais, entrega e conclusão com validações de transição.
- A IA nunca altera preços nem inventa serviços: o briefing é tratado como dado não confiável e a resposta é validada por Zod.

### VELTRI AUTOMOD
- Regras determinísticas: anti-spam, anti-flood, anti-raid, anti-link, anti-convite e anti-mention (`@everyone/@here`).
- Análise de mensagens suspeitas por IA (opcional). A IA **apenas registra alerta para revisão**; nunca aplica punições.
- Punições graduais em 24h: 1ª aviso + remoção da mensagem, 2ª timeout 5 min, 3ª 30 min, 4ª+ 2 h.
- Anti-raid isola contas novas (timeout de 10 min) durante o modo raid.
- Isenção de staff/administradores/bots; logs em canal configurável e no banco.

### VELTRI AI
- Engine central com adapter **Google Gemini** (API nativa `generateContent`).
- Perfis: `sales_assistant`, `automod_analyzer`, `embed_generator`, `order_summarizer`.
- Timeout, circuit breaker, cooldown por categoria de erro, health check, persistência de saúde (sem segredos) e validação de resposta com Zod.

## Pré-requisitos

- Node.js **>= 20.18** (testado em ambiente com SQLite 3.54 via `better-sqlite3`).
- Um bot criado no Discord Developer Portal.
- Intents privilegiadas ativadas no portal: **Message Content** e **Server Members** (além de Server/Guilds).
- Opcional: chave de API do Google Gemini.

## Instalação

```bash
npm install
cp .env.example .env
# edite .env com DISCORD_TOKEN, CLIENT_ID, cargos etc.
npm run dev
```

### Scripts

| Script | Descrição |
| --- | --- |
| `npm run dev` | Executa em modo desenvolvimento com `tsx watch`. |
| `npm run build` | Compila TypeScript para `dist/`. |
| `npm run start` | Executa o build (`node dist/index.js`). |
| `npm run typecheck` | Checagem estrita de tipos sem emitir. |
| `npm test` | Executa a suíte Vitest. |

## Configuração mínima do `.env`

```dotenv
DISCORD_TOKEN=seu-token
CLIENT_ID=123456789012345678
GUILD_ID=123456789012345678          # opcional; registra comandos no servidor
ADMIN_ROLE_IDS=
STAFF_ROLE_IDS=
GEMINI_API_KEY=                      # vazio = provedor desativado
AI_PROFILE_ORDER_SUMMARIZER=          # vazio = perfil sem IA (fallback determinístico)
```

Veja todos os campos em [`.env.example`](.env.example), os provedores em [`docs/PROVIDERS.md`](docs/PROVIDERS.md) e os comandos em [`docs/COMMANDS.md`](docs/COMMANDS.md).

## Primeiros passos no Discord

1. Inicie o bot e aguarde o registro dos comandos (`/automod`, `/painel-vendas` e `/editar-painel-vendas`).
2. Um administrador publica os painéis:
   - `/painel-vendas canal:#vendas` — painel VELTRI SALES (também cria o catálogo inicial no servidor).
   - `/automod status` — abre o painel VELTRI AUTOMOD (o Automod inicia **desativado**; use `/automod configurar` ou os próprios botões do painel).
3. Use `/editar-painel-vendas` para personalizar textos, aparência, produtos e botões do painel de vendas diretamente pelo Discord, com pré-visualização antes de salvar. Em **Gerenciar produtos**, é possível ocultar/reexibir cada produto com confirmação e controlar separadamente se ele está disponível para compra. Ambos os estados ficam persistidos no SQLite (`services.is_visible` e `services.available_for_purchase`); produtos ocultos ou com compras desativadas não aparecem nem podem ser comprados no painel público, sem excluir o produto nem afetar pedidos existentes.
4. Configure cargos em `ADMIN_ROLE_IDS`/`STAFF_ROLE_IDS` ou use permissões nativas do Discord.
5. Opcionalmente configure IA em `.env` para habilitar resumos, descrições e análise do Automod.

## Estrutura do projeto

```text
src/
  index.ts                # entrypoint, shutdown e handlers de processo
  app.ts                  # wiring de dependências (AppContext, Client, Router)
  app-context.ts          # contrato central de serviços
  config/                 # env com Zod e constantes de domínio
  database/               # SQLite, migrations e transações
  ai/                     # engine, health/circuit breaker, providers e perfis
  modules/
    sales/                # catálogo, clientes, tickets, pedidos, pagamentos
    automod/              # detectores, config, moderação e serviço
  components/v2/          # painéis Components V2
  commands/               # comandos de barra (/painel-vendas, /editar-painel-vendas, /automod)
  events/                 # ready, interactionCreate, messageCreate, guildMemberAdd
  interactions/           # roteador, handlers e helpers V2/modais
  services/               # configuração, logs e permissões
  utils/                  # erros, formatação BRL, logger com redação de segredos
tests/                    # Vitest (SQLite :memory: e fetch fake)
docs/                     # arquitetura, provedores e comandos
```

## Documentação

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — camadas, fluxos, persistência e decisões.
- [`docs/PROVIDERS.md`](docs/PROVIDERS.md) — configuração do Google Gemini.
- [`docs/COMMANDS.md`](docs/COMMANDS.md) — comandos, permissões, botões e fluxos.
