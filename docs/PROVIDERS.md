# Provedores de IA

O VELTRI BOT suporta um único provedor: **Google Gemini** (API nativa `generateContent`). **Nada é ativado automaticamente**: o provedor fica desativado sem chave e perfis sem `AI_PROFILE_*` ficam sem candidatos.

## Variáveis comuns

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `AI_TIMEOUT_MS` | `20000` | Timeout por requisição (1000–120000). |
| `AI_MAX_ATTEMPTS` | `1` | Máximo de candidatos tentados por requisição (1–6). Com um único provedor, este valor limita o número de tentativas no mesmo provedor. |
| `AI_CIRCUIT_FAILURE_THRESHOLD` | `3` | Falhas consecutivas para abrir o circuit breaker (1–20). |
| `AI_CIRCUIT_OPEN_MS` | `60000` | Tempo em circuito aberto antes de permitir sondagem half-open. |
| `AI_RATE_LIMIT_COOLDOWN_MS` | `30000` | Cooldown após HTTP 429 (respeita `Retry-After` se maior). |
| `AI_CREDITS_COOLDOWN_MS` | `300000` | Cooldown após falta de créditos/cota (402/403/sem quota). |
| `AI_AUTH_COOLDOWN_MS` | `300000` | Cooldown após erro de autenticação (401/403). |

## Google Gemini

- **Base URL padrão:** `https://generativelanguage.googleapis.com/v1beta`
- **Variáveis:** `GEMINI_BASE_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL`
- **Autenticação:** header `x-goog-api-key` (a chave não é enviada na URL).
- **Rotas:** `POST /models/{modelo}:generateContent`, `GET /models`.
- **Modelo:** definido no perfil como `gemini:ID_DO_MODELO`. `GEMINI_MODEL` é um modelo padrão opcional usado apenas quando a requisição não informa um; não há modelo embutido no código. Consulte os disponíveis com `/ia modelos provedor:gemini`.
- Referência: <https://ai.google.dev/api/generate-content>

Exemplo:

```dotenv
GEMINI_BASE_URL=https://generativelanguage.googleapis.com/v1beta
GEMINI_API_KEY=...
GEMINI_MODEL=SEU_MODELO_GEMINI
AI_PROFILE_ORDER_SUMMARIZER=gemini:SEU_MODELO_GEMINI
```

## Perfis

Cada perfil aceita o formato `gemini:ID_DO_MODELO`. O mesmo provedor não pode aparecer duas vezes no mesmo perfil (com um único provedor, isso significa que apenas uma entrada `gemini:` por perfil é válida).

| Variável | Perfil | Uso |
| --- | --- | --- |
| `AI_PROFILE_SALES_ASSISTANT` | `sales_assistant` | Gera rascunho textual de resposta ao cliente sem alterar preço/status. Exposto pela engine e por `/ia testar`; não há botão de envio automático no ticket nesta versão. |
| `AI_PROFILE_AUTOMOD_ANALYZER` | `automod_analyzer` | Sinaliza mensagens suspeitas para revisão humana; nunca pune. |
| `AI_PROFILE_EMBED_GENERATOR` | `embed_generator` | Gera título/descrição de serviço em `/catalogo gerar-descricao`. |
| `AI_PROFILE_ORDER_SUMMARIZER` | `order_summarizer` | Resume o briefing do pedido no ticket; fallback determinístico sem IA. |

Exemplo nos quatro perfis:

```dotenv
AI_PROFILE_SALES_ASSISTANT=gemini:SEU_MODELO_GEMINI
AI_PROFILE_AUTOMOD_ANALYZER=gemini:SEU_MODELO_GEMINI
AI_PROFILE_EMBED_GENERATOR=gemini:SEU_MODELO_GEMINI
AI_PROFILE_ORDER_SUMMARIZER=gemini:SEU_MODELO_GEMINI
```

- Sem variável preenchida, o perfil fica indisponível e o bot usa fallback determinístico/regras locais.
- Se o Gemini não tiver chave, ele é ignorado por estar desativado.
- Formatar errado (sem `:`, provedor desconhecido, modelo vazio ou provedor repetido) interrompe a inicialização com erro de configuração explícito.
- Se o Gemini falhar, a engine lança `AiUnavailableError` controlado, sem derrubar o bot. O bot continua funcionando com mecanismos locais determinísticos quando possível.

## Resiliência, privacidade e diagnóstico

- **Tentativas**: até `AI_MAX_ATTEMPTS` tentativas no provedor Gemini, respeitando cooldown e circuit breaker.
- **Classificação de erros**: `auth`, `credits`, `rate_limit`, `timeout`, `unavailable`, `bad_request`, `invalid_response`, `not_configured`.
- **Validação**: respostas dos perfis são JSON validado por Zod; texto fora do contrato é rejeitado.
- **Privacidade**: chaves ficam somente em memória/ambiente e são redigidas em logs e mensagens de erro. O SQLite guarda apenas `enabled`/base URL e metadados de saúde.
- **Diagnóstico no Discord** (administradores):
  - `/ia status` — painel V2 com saúde do provedor e disponibilidade dos perfis.
  - `/ia modelos` — cadeias configuradas; `/ia modelos provedor:gemini` consulta `GET /models` ao vivo.
  - `/ia testar perfil:<nome>` — chamada real mínima com validação do schema do perfil.

### Observação sobre `sales_assistant`

O perfil existe na engine, no schema, no prompt e em `/ia testar`. Nesta versão não há botão no ticket que envie respostas automáticas ao cliente; o atendimento no ticket continua manual e o assistente fica disponível para teste/uso programático.
