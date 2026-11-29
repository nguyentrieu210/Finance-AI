import type { Config } from '../financial/financeClient';

export type PolicyChange = { section: string; key: string; before: string | null; after: string | null };

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return '{' + Object.keys(obj).sort().map(k => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}

function entries(config: Config): Map<string, { section: string; key: string; value: string }> {
  const result = new Map<string, { section: string; key: string; value: string }>();
  const add = (section: string, key: string, value: unknown) => {
    const id = JSON.stringify([section, key]);
    if (result.has(id)) throw new Error('Cấu hình có khóa trùng: ' + key);
    result.set(id, { section, key, value: canonical(value) });
  };
  add('Hiệu lực', 'Từ ngày', config.effective_from);
  add('Hiệu lực', 'Đến trước ngày', config.effective_to);
  add('Chính sách', 'Trạng thái', config.state);
  add('Chính sách', 'Tên', config.name);
  add('Chính sách', 'Đủ cấu hình trọng yếu', config.criticality_complete);
  for (const clause of config.clauses) {
    // Cloned versions have new clause UUIDs; compare stable key and source text/page.
    add('Điều khoản', clause.key, { excerpt: clause.excerpt, page: clause.page });
  }
  for (const item of config.checklist) {
    add('Checklist', item.document_kind, { clause: item.clause_key, mandatory: item.mandatory });
  }
  for (const field of config.critical_fields) {
    add('Trọng yếu', field.field_path, field.clause_key);
  }
  const gate = config.finance_gate;
  if (gate) {
    const { resource_kinds, line_match, ...rest } = gate;
    add('Cổng tài chính', 'Cấu hình', {
      ...rest,
      resource_kinds: [...resource_kinds].sort(),
      line_match: line_match ? {
        ...line_match,
        conversions: [...line_match.conversions].sort((a,b) => canonical(a).localeCompare(canonical(b))),
      } : null,
    });
  }
  return result;
}

// Read-only structural comparison, not simulation or a publication decision.
export function comparePolicies(before: Config, after: Config): PolicyChange[] {
  if (!before.company_id || !before.dossier_kind || before.company_id !== after.company_id || before.dossier_kind !== after.dossier_kind) {
    throw new Error('Chỉ so sánh chính sách cùng công ty và loại hồ sơ.');
  }
  const a = entries(before), b = entries(after);
  return [...new Set([...a.keys(), ...b.keys()])].sort().flatMap(id => {
    const old = a.get(id), next = b.get(id);
    if (old?.value === next?.value) return [];
    const entry = (old ?? next)!;
    return [{ section: entry.section, key: entry.key, before: old?.value ?? null, after: next?.value ?? null }];
  });
}
