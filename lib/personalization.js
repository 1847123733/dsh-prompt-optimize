import z from '@deepseek-ai/schemastery'

export const customInstructionsSchema = z.string().default('').volatile()

export function registerPersonalizationSettings(ctx, config) {
  const namespace = ctx.fiber?.entry?.options.id
  if (!namespace || !ctx.settings?.update || !config.customInstructions) return null

  ctx.effect(() => ctx.settings.configure({ auto: false }))
  ctx.on('settings/document-updated', (changedNamespace) => {
    if (changedNamespace === namespace) ctx.emit('system-prompt/change')
  })

  return {
    get: () => ({ customInstructions: config.customInstructions.get() }),
    replace: (value) => ctx.settings.update(namespace, value),
  }
}
