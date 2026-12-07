/**
 * connectors/shared.mjs — Shared validation helper for all omnichannel connectors.
 */

export function validateFields(meta, config = {}) {
  const cfg = config && typeof config === 'object' ? config : {};
  const missing = [];
  const warnings = [];

  for (const field of meta.fields || []) {
    const val = String(cfg[field.key] ?? '').trim();
    if (field.required && !val) {
      missing.push({ key: field.key, label: field.label });
    }
  }

  if (meta.rules?.warning) {
    warnings.push(meta.rules.warning);
  }

  const ok = missing.length === 0;
  return {
    ok,
    channel: meta.id,
    channelName: meta.name,
    missing,
    warnings,
    message: ok
      ? `Cấu hình ${meta.name} hợp lệ (đã đủ ${meta.fields.filter(f => f.required).length} trường bắt buộc — sẵn sàng chế độ giả lập).`
      : `Cấu hình ${meta.name} còn thiếu: ${missing.map(m => m.label).join(', ')}.`
  };
}
