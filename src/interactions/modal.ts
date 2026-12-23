import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ModalSubmitInteraction,
} from 'discord.js';
import { truncate } from '../utils/format.js';

export interface TextFieldOptions {
  label: string;
  description?: string;
  customId: string;
  style?: TextInputStyle;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  placeholder?: string;
  value?: string;
}

export function addTextField(modal: ModalBuilder, options: TextFieldOptions): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId(options.customId)
    .setStyle(options.style ?? TextInputStyle.Short)
    .setRequired(options.required ?? false);
  if (options.minLength !== undefined) input.setMinLength(options.minLength);
  if (options.maxLength !== undefined) input.setMaxLength(options.maxLength);
  if (options.placeholder) input.setPlaceholder(options.placeholder);
  if (options.value) input.setValue(truncate(options.value, options.maxLength ?? 4000));

  const label = new LabelBuilder().setLabel(truncate(options.label, 45)).setTextInputComponent(input);
  if (options.description) label.setDescription(truncate(options.description, 100));
  modal.addLabelComponents(label);
  return modal;
}

export function createModal(customId: string, title: string): ModalBuilder {
  return new ModalBuilder().setCustomId(customId).setTitle(truncate(title, 45));
}

export function readOptionalField(interaction: ModalSubmitInteraction, customId: string): string {
  try {
    return interaction.fields.getTextInputValue(customId).trim();
  } catch {
    return '';
  }
}

export function readRequiredField(interaction: ModalSubmitInteraction, customId: string, label: string): string {
  const value = readOptionalField(interaction, customId);
  if (!value) throw new Error(`O campo "${label}" é obrigatório.`);
  return value;
}
