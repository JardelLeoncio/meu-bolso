export function copyCandidates(months, target, type = 'all') {
  const accepts = row => type === 'all' || row.type === type;
  const source = Object.keys(months).filter(key => key < target && months[key].some(accepts)).sort().at(-1);
  if (!source) return {source:null, rows:[]};
  const key = row => row.type + '/' + row.name.trim().toLocaleLowerCase('pt-BR');
  const existing = new Set((months[target] || []).map(key));
  const rows = [];
  for (const row of months[source].filter(accepts)) {
    if (existing.has(key(row))) continue;
    existing.add(key(row));
    rows.push({...row, status:'pending', dueDate:null, paidDate:null});
  }
  return {source, rows};
}
