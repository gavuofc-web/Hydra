import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { AppContext } from '../../app-context.js';
import type { CommandModule } from '../types.js';
import { AI_PROFILES, AI_PROVIDERS, type AiProfileName, type AiProviderName } from '../../ai/engine/ai.types.js';
import { AiProviderError } from '../../ai/providers/provider.interface.js';
import { AiUnavailableError } from '../../ai/health/fallback-manager.js';
import { COLORS } from '../../config/constants.js';
import { buildAiStatusPanel, errorContainer, infoContainer } from '../../components/v2/index.js';
import { replyV2 } from '../../interactions/helpers.js';
import { redactText } from '../../utils/logger.js';
import { formatDuration, truncate } from '../../utils/format.js';
import { requireAdminMember, requireGuild } from '../helpers.js';

const PROFILE_LABELS: Record<AiProfileName, string> = {
  automod_analyzer: 'Analisador do Automod',
  embed_generator: 'Gerador de descrição de catálogo',
};

const PROVIDER_LABELS: Record<AiProviderName, string> = {
  gemini: 'Google Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
};

const data = new SlashCommandBuilder()
  .setName('ia')
  .setDescription('Consulta e testa a configuração de IA da VELTRI (administradores).')
  .setDMPermission(false)
  .addSubcommand((subcommand) => subcommand.setName('status').setDescription('Mostra saúde dos provedores e perfis configurados.'))
  .addSubcommand((subcommand) =>
    subcommand
      .setName('modelos')
      .setDescription('Mostra as cadeias configuradas e, opcionalmente, lista modelos ao vivo de um provedor.')
      .addStringOption((option) =>
        option
          .setName('provedor')
          .setDescription('Provedor para consultar GET /models (opcional)')
          .addChoices(...AI_PROVIDERS.map((provider) => ({ name: PROVIDER_LABELS[provider], value: provider }))),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('testar')
      .setDescription('Executa uma chamada real mínima para o perfil escolhido (consome cota do provedor).')
      .addStringOption((option) =>
        option
          .setName('perfil')
          .setDescription('Perfil de IA que será testado')
          .setRequired(true)
          .addChoices(...AI_PROFILES.map((profile) => ({ name: `${PROFILE_LABELS[profile]} (${profile})`, value: profile }))),
      ),
  );

export const aiCommand: CommandModule = {
  data,
  async execute(interaction, ctx: AppContext) {
    const guild = requireGuild(interaction);
    await requireAdminMember(interaction, ctx, guild);
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'status') {
      await replyV2(interaction, [buildAiStatusPanel(ctx.ai.getStatus())]);
      return;
    }

    if (subcommand === 'modelos') {
      const provider = interaction.options.getString('provedor') as AiProviderName | null;
      if (!provider) {
        const snapshot = ctx.ai.getStatus();
        const providerLines = snapshot.providers
          .map((item) => {
            const configured = item.configured ? '🟢 chave configurada' : '⚪ sem chave (desativado)';
            return `**${PROVIDER_LABELS[item.provider]}** (\`${item.provider}\`) — ${configured}\n  Base URL: \`${item.baseUrl}\``;
          })
          .join('\n');
        const profileLines = snapshot.profiles
          .map((profile) => {
            const chain =
              profile.candidates.length > 0
                ? profile.candidates.map((target) => `\`${target.provider}:${target.model}\``).join(' → ')
                : '_nenhum (defina AI_PROFILE_* no .env)_';
            return `**${PROFILE_LABELS[profile.name]}** (\`${profile.name}\`): ${chain}`;
          })
          .join('\n');
        await replyV2(interaction, [
          infoContainer(
            'Modelos e perfis de IA',
            [
              '**Provedores**',
              providerLines,
              '',
              '**Perfis (ordem = prioridade com fallback)**',
              profileLines,
              '',
              'Os modelos não são escolhidos automaticamente pelo bot. Para listar os modelos disponíveis em um provedor configurado, use `/ia modelos provedor:<nome>`.',
            ].join('\n'),
            COLORS.ai,
          ),
        ]);
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const models = await ctx.ai.listModels(provider);
        const shown = models.slice(0, 80);
        const body = [
          `**Provedor:** ${PROVIDER_LABELS[provider]} (\`${provider}\`) • ${models.length} modelo(s) retornado(s).`,
          '',
          shown.length > 0 ? shown.map((model) => `• \`${model}\``).join('\n') : '_O provedor retornou uma lista vazia._',
          models.length > shown.length ? `\n… e mais ${models.length - shown.length} modelo(s).` : '',
        ].join('\n');
        await replyV2(interaction, [infoContainer('Modelos disponíveis', body, COLORS.ai)]);
      } catch (error) {
        if (error instanceof AiProviderError) {
          await replyV2(interaction, [
            errorContainer(
              `Falha ao listar modelos de ${PROVIDER_LABELS[provider]}: \`${error.category}\` — ${truncate(redactText(error.message), 500)}`,
            ),
          ]);
          return;
        }
        throw error;
      }
      return;
    }

    if (subcommand === 'testar') {
      const profile = interaction.options.getString('perfil', true) as AiProfileName;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const result = await ctx.ai.testProfile(profile);
        const formatted =
          typeof result.data === 'string' ? result.data : JSON.stringify(result.data, null, 2);
        await replyV2(interaction, [
          infoContainer(
            'Teste de IA concluído',
            [
              `**Perfil:** \`${profile}\``,
              `**Provedor/modelo:** \`${result.provider}:${result.model}\``,
              `**Latência:** ${formatDuration(result.latencyMs)}`,
              ...(result.usage ? [`**Tokens:** ${result.usage.totalTokens || `${result.usage.promptTokens}+${result.usage.completionTokens}`}`] : []),
              '',
              '**Resposta validada:**',
              `\`\`\`\n${truncate(formatted, 2_500)}\n\`\`\``,
            ].join('\n'),
            COLORS.success,
          ),
        ]);
      } catch (error) {
        if (error instanceof AiUnavailableError) {
          const attemptLines =
            error.attempts.length > 0
              ? error.attempts
                  .map((attempt) => {
                    const category = attempt.category ? ` (${attempt.category})` : '';
                    const message = attempt.message ? ` — ${truncate(redactText(attempt.message), 160)}` : '';
                    const latency = attempt.latencyMs !== undefined ? ` • ${formatDuration(attempt.latencyMs)}` : '';
                    return `• \`${attempt.provider}:${attempt.model ?? '—'}\` → ${attempt.outcome}${category}${latency}${message}`;
                  })
                  .join('\n')
              : 'Nenhum candidato configurado para este perfil.';
          await replyV2(interaction, [
            errorContainer(
              [
                'A IA não conseguiu responder ao teste.',
                '',
                '**Tentativas:**',
                attemptLines,
                '',
                'Verifique `AI_PROFILE_*` e as chaves dos provedores no `.env`. Sem IA configurada, o restante do bot continua funcionando normalmente.',
              ].join('\n'),
            ),
          ]);
          return;
        }
        throw error;
      }
      return;
    }

    throw new Error('Subcomando de IA não reconhecido.');
  },
};
