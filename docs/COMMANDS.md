# Comandos e interações

Todos os comandos são de servidor (`setDMPermission(false)`). Respostas usam **Components V2** (containers, texto e action rows), nunca embeds tradicionais. Erros de permissão/validação são respondidos de forma efêmera.

## Permissões

| Nível | Quem se qualifica |
| --- | --- |
| **Administrador** | Permissão `Administrator` ou `ManageGuild` do Discord, ou cargo listado em `ADMIN_ROLE_IDS`. |
| **Equipe** | Administrador ou cargo listado em `STAFF_ROLE_IDS`. |

Cargos são configurados no `.env` por IDs separados por vírgula ou espaço.

## Comandos

### `/painel-vendas`

**Permissão:** Administrador.

Publica o painel VELTRI SALES no canal atual ou no canal informado.

| Opção | Tipo | Obrigatória | Descrição |
| --- | --- | --- | --- |
| `canal` | Canal de texto/anúncio | Não | Destino do painel (padrão: canal atual). |

- Cria o catálogo inicial no servidor se ainda não existir.
- O painel contém um select com os serviços ativos e botões de abertura de ticket/pedidos.
- Salva o canal e a mensagem do painel em `guild_settings` e registra log.

### `/editar-painel-vendas`

**Permissão:** Administrador ou `OWNER_ID`.

Abre o editor Components V2 do painel de vendas, com rascunho em memória e pré-visualização antes de publicar.

- **Editar textos:** título, descrição principal, apresentação, rodapé e mensagem exibida após abrir ticket.
- **Personalizar aparência:** cor de destaque, imagem principal, thumbnail, banner, ícone e organização dos campos.
- **Gerenciar produtos:** lista todos os produtos com status **🟢 visível** ou **⚪ oculto** e **🟢 compra disponível** ou **🔴 compra desativada**, além de nome exibido, descrição, preço, imagem, categoria e ordem. Os botões **Ocultar produto** e **Mostrar produto novamente** exigem confirmação e salvam `services.is_visible` no SQLite imediatamente. Na visualização do produto, o status **Disponível para compra: Sim/Não** é controlado pelos botões **Disponibilizar para compra** e **Desativar compras**, que salvam `services.available_for_purchase` imediatamente e atualizam o painel público. Visibilidade e disponibilidade para compra são controles independentes: um produto visível pode estar indisponível para compra, e nada é excluído nem interrompe pedidos em andamento. Alterações de texto/preço no rascunho só chegam ao catálogo real com **Aplicar ao catálogo real**.
- **Editar botões:** textos/emojis dos botões, placeholder do seletor e mensagem exibida ao escolher um serviço.
- **Visualizar painel:** mostra a pré-visualização usando a mesma estrutura do painel real, sem publicar.
- **Salvar alterações:** persiste no SQLite e edita a mensagem original do painel. Se ela não existir mais, recria o painel no canal configurado.
- **Restaurar padrão:** devolve o rascunho aos valores padrão da VELTRI.

### `/automod`

**Permissão:** Administrador.

| Subcomando | Opções | Descrição |
| --- | --- | --- |
| `status` | — | Mostra o painel com configuração, módulos, limites e estatísticas. |
| `logs` | `limite` (1–25, padrão 10) | Lista violações recentes com data, regra, severidade, ação, usuário e trecho. Informa se o modo raid está ativo. |
| `configurar` | `modulo`, `ativo` | Ativa ou desativa um módulo (`anti_spam`, `anti_flood`, `anti_raid`, `anti_link`, `anti_invite`, `anti_mention`, `ai_analysis`). |
| `limite` | `chave`, `valor` | Ajusta um limite numérico conforme faixa permitida (ex.: `spam_count` 2–30). |
| `canal` | `canal` (opcional) | Define o canal de logs de moderação/sistema. Omitir remove o canal. |


## Componentes do painel VELTRI SALES

| Custom ID | Ação |
| --- | --- |
| `sales:select-service` | Select de serviço; exibe botão para abrir ticket do serviço selecionado. |
| `sales:open-ticket:<serviceId>` | Cria ticket privado + cliente + pedido. |
| `sales:my-orders` | Lista pedidos do usuário. |
| `sales:briefing:<orderId>` | Abre o modal de briefing. |
| `sales:briefing-modal:<orderId>` | Salva briefing, gera resumo (IA ou determinístico) e publica o resumo com botões de equipe. |
| `sales:staff-assume:<orderId>` | Equipe assume o pedido. |
| `sales:staff-price:<orderId>` / `sales:staff-price-modal:<orderId>` | Abre modal e define preço final. |
| `sales:staff-pay:<orderId>` / `sales:staff-pay-modal:<orderId>` | Abre modal e registra pagamento. |
| `sales:staff-deliver:<orderId>` / `sales:staff-deliver-modal:<orderId>` | Abre modal e marca entrega com nota. |
| `sales:staff-complete:<orderId>` | Equipe marca como concluído. |
| `sales:staff-cancel:<orderId>` | Equipe cancela o pedido. |
| `sales:close-ticket:<ticketId>` | Fecha o ticket/canal. |

## Componentes do painel VELTRI AUTOMOD

| Custom ID | Ação |
| --- | --- |
| `automod:toggle-enabled` | Liga/desliga o Automod no servidor. |
| `automod:toggle-module` | Select que alterna um módulo. |
| `automod:logs` | Mostra as 10 violações mais recentes. |
| `automod:refresh` | Atualiza o painel. |

## Componentes do painel VELTRI AI

| Custom ID | Ação |
| --- | --- |
| `ai:refresh` | Atualiza o painel de status da IA. |

## Fluxo de atendimento (resumo)

```text
/painel-vendas
  └─ select serviço → abrir ticket
       ├─ canal privado + pedido #N (aguardando_detalhes)
       └─ preencher briefing (modal)
            └─ resumo (IA ou determinístico) → aguardando_orcamento
                 ├─ assumir → em_atendimento
                 ├─ definir preço → aguardando_pagamento
                 ├─ registrar pagamento (quita) → pago
                 ├─ entregar (nota) → entregue
                 └─ concluir → concluido
```

## Registro de comandos

- Com `GUILD_ID` definido, os comandos são registrados nesse servidor no evento `ClientReady` (propagação imediata).
- Sem `GUILD_ID`, são registrados globalmente (pode levar até 1 hora para aparecer).
- Erros de registro são logados sem derrubar o bot; o login continua ativo.
