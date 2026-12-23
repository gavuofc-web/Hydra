import { ButtonBuilder, ButtonStyle, ContainerBuilder } from 'discord.js';
import type { AiStatusSnapshot } from '../../ai/engine/ai.types.js';
import { BRAND, COLORS } from '../../config/constants.js';
import { formatDuration } from '../../utils/format.js';
import { actionRow, separator, text } from './shared.js';

const STATE_LABEL: Record<string, string> = {
  disabled: '⚪ desativado',
  not_configured: '⚪ sem chave',
  unknown: '⚫ sem chamadas',
  healthy: '🟢 saudável',
  degraded: '🟡 degradado',
  cooldown: '🟠 em cooldown',
  circuit_open: '🔴 circuit breaker aberto',
};

const PROVIDER_LABELS: Record<string, string> = {
  gemini: 'Google Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
};

const PROFILE_LABELS: Record<string, string> = {
  automod_analyzer: 'Analisador do Automod',
  embed_generator: 'Gerador de catálogo',
};

export function buildAiStatusPanel(snapshot: AiStatusSnapshot): ContainerBuilder {
  const providerLines = snapshot.providers.map((provider) => {
    const calls = `${provider.successes}/${provider.totalRequests} com sucesso`;
    const latency = provider.lastLatencyMs !== null ? ` • última latência ${formatDuration(provider.lastLatencyMs)}` : '';
    const error =
      provider.lastErrorCategory !== null
        ? `\n  último erro: \`${provider.lastErrorCategory}\`${provider.lastError ? ` — ${provider.lastError}` : ''}`
        : '';
    const cooldown =
      provider.cooldownUntil !== null && provider.state === 'cooldown' ? ' • em cooldown' : '';
    const label = PROVIDER_LABELS[provider.provider] ?? provider.provider;
    return `**${label}** (\`${provider.provider}\`) — ${STATE_LABEL[provider.state] ?? provider.state}\n  ${calls}${latency}${cooldown}${error}`;
  });

  const profileLines = snapshot.profiles.map((profile) => {
    const label = PROFILE_LABELS[profile.name] ?? profile.name;
    const chain =
      profile.candidates.length > 0
        ? profile.candidates.map((target) => `\`${target.provider}:${target.model}\``).join(' → ')
        : '_nenhum candidato configurado_';
    return `**${label}** (\`${profile.name}\`) — ${profile.available ? '🟢 disponível' : '⚪ indisponível'}\n  ${chain}`;
  });

  return new ContainerBuilder()
    .setAccentColor(COLORS.ai)
    .addTextDisplayComponents(
      text(
        [
          `# 🤖 ${BRAND.ai}`,
          'A seleção de provedores e modelos é feita exclusivamente pelas variáveis de ambiente (`AI_PROFILE_*` e chaves de API). Nenhum modelo é escolhido automaticamente.',
          `**Limites:** timeout ${formatDuration(snapshot.limits.timeoutMs)} • até ${snapshot.limits.maxAttempts} tentativas por requisição • circuit breaker após ${snapshot.limits.failureThreshold} falhas`,
        ].join('\n'),
      ),
    )
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(`**Provedores**\n${providerLines.join('\n')}`))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(`**Perfis**\n${profileLines.join('\n')}`))
    .addSeparatorComponents(separator())
    .addActionRowComponents(
      actionRow(
        new ButtonBuilder()
          .setCustomId('ai:refresh')
          .setLabel('Atualizar status')
          .setEmoji('🔄')
          .setStyle(ButtonStyle.Secondary),
      ),
    );
}
