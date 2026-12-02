import {validDate} from './dates.js';

export function copyCandidates(months, target, type = 'all') {
  const accepts = row => type === 'all' || row.type === type;
  const source = Object.keys(months).filter(key => key < target && months[key].some(accepts)).sort().at(-1);
  if (!source) return {source:null, rows:[]};
  const key = row => row.type + '/' + row.name.trim().toLocaleLowerCase('pt-BR');
  const existing = new Set((months[target] || []).map(key));
  const rows = [];
  const [year, month] = target.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (const row of months[source].filter(accepts)) {
    if (existing.has(key(row))) continue;
    existing.add(key(row));
    const day = validDate(row.dueDate) ? Math.min(Number(row.dueDate.slice(-2)), lastDay) : null;
    const dueDate = day ? target + '-' + String(day).padStart(2,'0') : null;
    rows.push({...row, status:'pending', dueDate, paidDate:null});
  }
  return {source, rows};
}
