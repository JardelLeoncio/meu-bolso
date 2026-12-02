import {movementRow} from './movement-row.js';
import {categories,categoryFor} from './finance.js';
const el=id=>document.getElementById(id);
const brl=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n);
const valid=Number.isFinite;
export function setupWallet() {
  let accounts=null, concealed=false;
  const sum=values=>values.reduce((n,v)=>n+Math.round(v*100),0)/100;
  function render(){
    const banks=(accounts||[]).filter(a=>a.type==='BANK' && a.currency==='BRL');
    const complete=banks.length>0 && banks.every(a=>valid(a.balance));
    const format=n=>concealed?'••••':valid(n)?brl(n):'—';
    el('available-total').textContent=format(complete?sum(banks.map(a=>a.balance)):null);
    const strip=el('available-banks');strip.replaceChildren();
    for(const institution of [...new Set(banks.map(a=>a.bank))]){
      const values=banks.filter(a=>a.bank===institution).map(a=>a.balance);
      const span=document.createElement('span');
      span.textContent=institution+' '+format(values.every(valid)?sum(values):null);strip.append(span);
    }
    const pots=banks.map(a=>a.reserved ?? a.savings).filter(valid);
    el('pot-line').hidden=!pots.length;
    el('pot-total').textContent=pots.length?format(sum(pots)):'';
    el('wallet-eye').setAttribute('aria-pressed',String(concealed));
    el('wallet-eye').setAttribute('aria-label',concealed?'Mostrar valores do saldo':'Ocultar valores do saldo');
  }
  el('wallet-eye').addEventListener('click',()=>{concealed=!concealed;render();});
  return (data,message)=>{
    accounts=data?.accounts || null;render();
    el('wallet-status').textContent=message || (accounts?'Consulta em '+new Date(data.fetchedAt).toLocaleString('pt-BR'):'Saldos ainda não informados nesta consulta.');
  };
}

function billControl(tile,bill,card) {
  if(!/^[a-f0-9]{64}$/.test(bill.ref) || bill.currency!=='BRL' || !(bill.amount>0 && bill.amount<=1e9))return;
  const month=bill.dueDate.slice(0,7), id='bill-'+bill.ref;
  const linked=doc=>Object.values(doc.months).some(items=>items.some(row=>row.id===id));
  const data=window.Bolso.get();
  if(linked(data)){const note=document.createElement('small');note.textContent='Vinculada em Despesas';tile.append(note);return;}
  const action=document.createElement('details'),summary=document.createElement('summary');
  summary.textContent='Vincular em Despesas';action.append(summary);
  const select=document.createElement('select');
  select.setAttribute('aria-label','Lançamento para esta fatura');
  select.add(new Option('Escolha um lançamento',''));
  for(const row of data.months[month]||[]){
    if(row.id.startsWith('bill-'))continue;
    select.add(new Option(row.name+' · '+brl(row.amount),row.id));
  }
  select.add(new Option('Criar despesa variável','!new'));
  const button=document.createElement('button');button.type='button';button.textContent='Confirmar';button.disabled=true;
  select.onchange=()=>{button.disabled=!select.value;};
  const feedback=document.createElement('small');feedback.setAttribute('role','status');
  button.onclick=()=>{
    const doc=window.Bolso.get();
    if(linked(doc)){feedback.textContent='Esta fatura já tem um lançamento.';return;}
    const rows=doc.months[month] ||= [];
    if(select.value==='!new'){
      rows.push({id,name:'Fatura '+card.bank+' · '+card.name,amount:bill.amount,type:'variable',category:'Cartão de crédito',status:'pending',dueDate:bill.dueDate,paidDate:null});
    }else{
      const row=rows.find(x=>x.id===select.value && !x.id.startsWith('bill-'));
      if(!row){feedback.textContent='O lançamento mudou. Reabra a fatura.';return;}
      row.id=id;
    }
    try{window.Bolso.commit(doc);window.Bolso.set(doc);action.replaceWith(document.createTextNode('Vinculada em Despesas'));}
    catch{feedback.textContent='Confira a conexão e aguarde a sincronização.';}
  };
  action.append(select,button,feedback);tile.append(action);
}

function shiftPeriod(period, delta) {
  const date = new Date(period + '-01T12:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0,7);
}

function installmentOf(row) {
  const description = row.description || '';
  const label = row.installment || description.match(/\bparc(?:ela)?\.?\s*(\d{1,2}\s*\/\s*\d{1,2})\b/i)?.[1]
    || description.match(/\p{L}(\d{2}\/\d{2})\s*$/u)?.[1];
  const match = label?.match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (!match) return null;
  const number = Number(match[1]), count = Number(match[2]);
  return number > 0 && number <= count ? {number,count} : null;
}

function merchant(row) {
  return (row.description || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/(?:parc(?:ela)?\.?\s*)?\d{1,2}\s*\/\s*\d{1,2}/gi,'').replace(/[^a-z0-9]/g,'');
}

// Match one charge per plan. Providers can truncate merchant names differently
// and distribute rounding cents across installments.
function matchCharge(pool, candidate) {
  const name = merchant(candidate);
  const part = installmentOf(candidate);
  let best = -1, score = Infinity;
  for (const [index,row] of pool.entries()) {
    const other = merchant(row), otherPart = installmentOf(row);
    if (!name || !other || !part) continue;
    if (otherPart && (otherPart.number !== part.number || otherPart.count !== part.count)) continue;
    const cents = Math.abs(Math.round(row.amount*100) - Math.round(candidate.amount*100));
    const exact = name === other;
    const prefix = Math.min(name.length,other.length) >= 8 && (name.startsWith(other) || other.startsWith(name));
    if (!exact && !(prefix && otherPart && cents <= 5)) continue;
    if (otherPart ? cents > 5 : cents !== 0) continue;
    const rank = (otherPart ? 0 : 1e10) + (exact ? 0 : 1e9) + cents;
    if (rank < score) { best = index; score = rank; }
  }
  if (best < 0) return false;
  pool.splice(best,1);
  return true;
}

function projectedParts(rows, offset, sourceCycle) {
  const result = [];
  for (const row of rows) {
    const part = installmentOf(row);
    if (!part || !merchant(row) || row.direction !== 'Saída') continue;
    const number = part.number + offset;
    if (number < 1 || number > part.count) continue;
    result.push({...row, sourceCycle, sourceInstallment:part.number + '/' + part.count, installment:number + '/' + part.count});
  }
  return result;
}

function remainingInstallments(previous, current, following, period) {
  const before = projectedParts(previous,1,shiftPeriod(period,-1)), after = projectedParts(following,-1,shiftPeriod(period,1));
  const unmatchedBefore = [...before];
  const candidates = [...before,...after.filter(row => !matchCharge(unmatchedBefore,row))];
  const actual = current.filter(row => row.direction === 'Saída');
  return candidates.filter(row => !matchCharge(actual,row));
}

// Bank-linked purchases belong to their confirmed invoice. An explicit forecast
// can identify a separate open cycle for the same card and month.
export function invoicesFor(card, bills, movements, period, archived = []) {
  const ownBills = new Map(bills
    .filter(bill => bill.cardRef === card.ref && bill.currency === card.currency)
    .map(bill => [bill.ref, bill]));
  const selected = [...ownBills.values()].filter(bill => bill.dueDate.slice(0,7) === period);
  const closed = selected.length ? {
    bills:selected,
    amount:selected.reduce((sum,bill) => sum + Math.round(bill.amount * 100),0) / 100,
    items:[],
    inferred:false
  } : null;
  const open = {bills:[], amount:0, items:[], inferred:false};
  const seen = new Set();
  const priorItems = [], followingItems = [];
  const nextMonth = shiftPeriod(period,1);
  const previousMonth = shiftPeriod(period,-1);
  const closedMonths = new Set([...ownBills.values()].map(bill => bill.dueDate.slice(0,7)));
  for (const row of movements) {
    if (row.accountRef !== card.ref || row.currency !== card.currency || !valid(row.amount) || categoryFor(row) === 'bill') continue;
    if (!['Entrada','Saída'].includes(row.direction) || (row.ref && seen.has(row.ref))) continue;
    if (row.ref) seen.add(row.ref);

    const linked = row.billRef && ownBills.get(row.billRef);
    if (row.billRef && !linked) continue;
    const inferred = !linked && !row.billPeriod;
    let month = linked ? linked.dueDate.slice(0,7) : row.billPeriod || row.date?.slice(0,7);
    if (inferred && row.pending && month && closedMonths.has(month)) month = shiftPeriod(month,1);
    if (month === previousMonth) priorItems.push(row);
    if (month === nextMonth) followingItems.push(row);
    if (month !== period) continue;

    const target = linked || (inferred && closed && !row.pending) ? closed : open;
    target.items.push(row);
    target.inferred ||= inferred;
    if (target === open) open.amount += Math.round(row.amount * 100) * (row.direction === 'Entrada' ? -1 : 1);
  }
  open.amount /= 100;
  for (const invoice of [closed,open]) {
    invoice?.items.sort((a,b) => b.date.localeCompare(a.date));
  }
  if (card.bank === 'Mercado Pago' && !closed && open.items.length) {
    const archivedRefs = new Set(archived.map(row => row.ref));
    const liveOnly = priorItems.filter(row => !archivedRefs.has(row.ref));
    for (const row of archived) {
      if (!row.ref || seen.has(row.ref) || row.absent || row.accountRef !== card.ref ||
          row.currency !== card.currency || row.direction !== 'Saída' || !valid(row.amount) || categoryFor(row) === 'bill') continue;
      const cycle = row.billRef ? ownBills.get(row.billRef)?.dueDate.slice(0,7) : row.billPeriod;
      if (cycle !== previousMonth) continue;
      seen.add(row.ref);
      if (installmentOf(row) && !matchCharge(liveOnly,row)) priorItems.push(row);
    }
  }
  const canEstimate = card.bank !== 'Mercado Pago' || open.items.length || card.openDueDate?.slice(0,7) === period || closedMonths.has(previousMonth);
  open.expected = !closed && canEstimate ? remainingInstallments(priorItems,open.items,followingItems,period) : [];
  if (open.expected.length) {
    const projectedCents = open.expected.reduce((sum,row) => sum + Math.round(row.amount*100),0);
    open.estimate = (Math.round(open.amount*100) + projectedCents) / 100;
  }
  if (!open.items.length) open.amount = null;
  return {closed, open:open.items.length || open.expected.length || (!closed && closedMonths.has(previousMonth)) ? open : null};
}

export function cardMovements(snapshot) {
  return snapshot?.cardRows || [...(snapshot?.earlierCardRows || []),...(snapshot?.movements || []),...(snapshot?.cycleRows || [])];
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function invoiceNote(invoice, group, period) {
  if (group === 'open') {
    const month = new Intl.DateTimeFormat('pt-BR',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(period+'-01T12:00:00Z'));
    if (invoice.expected.length) return month + ' · Estimativa com parcelas';
    return month + (invoice.items.length ? ' · Parcial' : ' · Aguardando lançamentos');
  }
  return 'Vencimento ' + invoice.bills.map(bill => bill.dueDate.split('-').reverse().join('/')).join(', ');
}

function invoiceRow(card, value, note) {
  const row = element('button','invoice-row');
  row.type = 'button';
  const initials = card.bank === 'Itaú' ? 'IT' : card.bank === 'Mercado Pago' ? 'MP' : card.bank.slice(0,2).toUpperCase();
  const mark = element('span',initials === 'MP' ? 'invoice-mark invoice-mark-mp' : 'invoice-mark',initials);
  mark.setAttribute('aria-hidden','true');
  const identity = element('span','invoice-identity');
  identity.append(element('strong','',card.bank),element('small','',card.name + ' · ' + note));
  const arrow = element('span','invoice-arrow','›');
  arrow.setAttribute('aria-hidden','true');
  row.append(mark,identity,element('strong','invoice-value',value),arrow);
  return row;
}

export function setupCredit(format) {
  const overview = el('invoice-summary');
  const detail = el('invoice-detail');
  const back = el('invoice-back');
  const limits = el('limits-list');
  const groups = {open:el('invoice-open'), closed:el('invoice-closed')};
  let active = null;
  let rows = new Map();
  let renderedDetail = '';

  function closeDetail(restoreFocus) {
    const origin = active && rows.get(active.key);
    active = null;
    renderedDetail = '';
    detail.hidden = true;
    overview.hidden = false;
    el('invoice-line-items').replaceChildren();
    el('invoice-link').replaceChildren();
    el('invoice-expected').replaceChildren();
    el('invoice-card-title').textContent = '';
    el('invoice-card-value').textContent = '';
    el('invoice-card-status').textContent = '';
    el('invoice-card-note').textContent = '';
    if (restoreFocus) origin?.focus();
  }

  function showDetail(entry) {
    const {card, invoice, group, value, note} = entry;
    const signature = JSON.stringify([active.key, active.period, card, invoice]);
    if (signature !== renderedDetail) {
      renderedDetail = signature;
      el('invoice-card-title').textContent = card.bank + ' · ' + card.name;
      el('invoice-card-value').textContent = value;
      el('invoice-card-status').textContent = group === 'open' ? 'Fatura em andamento' : 'Fatura fechada';
      el('invoice-card-note').textContent = [note, invoice.inferred ? 'Alguns lançamentos foram agrupados pela data.' : ''].filter(Boolean).join(' · ');
      const link = el('invoice-link');
      link.replaceChildren();
      for (const bill of invoice.bills) billControl(link,bill,card);
      el('invoice-line-items').replaceChildren(...invoice.items.map(row => movementRow(row,format,'Confirmado')));
      el('invoice-no-items').hidden = invoice.items.length > 0;
      const expected = el('invoice-expected');
      expected.replaceChildren();
      if (invoice.expected?.length) {
        expected.append(element('strong','','Parcelas a confirmar'));
        expected.append(element('p','','Lançamentos recebidos: ' + format(invoice.amount ?? 0,card.currency) + '. A estimativa inclui as parcelas abaixo, identificadas na fatura anterior ou na seguinte.'));
        for (const part of invoice.expected) {
          const [year,month] = part.sourceCycle.split('-');
          const source = 'Base: parcela ' + part.sourceInstallment + ' de ' + month + '/' + year;
          expected.append(element('p','',part.description + ' · Parcela ' + part.installment + ' · ' + format(part.amount,card.currency) + ' · ' + categories[categoryFor(part)] + ' · ' + source));
        }
      }
    }
    overview.hidden = true;
    detail.hidden = false;
  }

  back.addEventListener('click',() => closeDetail(true));

  return (snapshot, bank, accountRef, period, currentMonth) => {
    const accounts = (snapshot?.accounts || []).filter(card =>
      card.type === 'CREDIT');
    const movements = cardMovements(snapshot);
    const byGroup = {open:[], closed:[]};
    const entries = new Map();
    rows = new Map();
    limits.replaceChildren();

    for (const card of accounts) {
      const selected = period || currentMonth;
      const bills = snapshot.bills || [];
      const closedThisMonth = bills.some(bill=>bill.cardRef===card.ref && bill.currency===card.currency && bill.dueDate.slice(0,7)===currentMonth);
      const activeCycle = closedThisMonth ? shiftPeriod(currentMonth,1) : currentMonth;
      const previousRows = cycle => cycle===activeCycle && card.bank==='Mercado Pago' ? snapshot.previousInvoiceRows : undefined;
      const current = invoicesFor(card,bills,movements,selected,previousRows(selected));
      const nextCycle = !period && current.closed ? shiftPeriod(selected,1) : selected;
      let open = current.open;
      if (nextCycle !== selected) {
        const next = invoicesFor(card,bills,movements,nextCycle,previousRows(nextCycle));
        open = next.closed ? null : next.open;
      }
      const cycles = [
        {group:'closed',invoice:current.closed,cycle:selected},
        {group:'open',invoice:open,cycle:nextCycle},
      ];
      for (const {group,invoice,cycle} of cycles) {
        if (!invoice) continue;
        const key = group + '/' + card.ref + '/' + cycle;
        const amount = invoice.estimate ?? invoice.amount;
        const value = valid(amount) ? format(amount,card.currency) : 'A confirmar';
        const note = invoiceNote(invoice,group,cycle);
        const entry = {card, invoice, group, value, note};
        const row = invoiceRow(card,value,note);
        row.addEventListener('click',() => {
          active = {key, period};
          showDetail(entry);
          back.focus();
        });
        entries.set(key,entry);
        rows.set(key,row);
        byGroup[group].push(row);
      }

      if ((bank && card.bank !== bank) || (accountRef && card.ref !== accountRef)) continue;
      const line = element('article');
      line.append(element('b','',card.bank + ' · ' + card.name));
      for (const [label,n] of [['Limite total',card.limit],['Disponível',card.available]]) {
        line.append(element('p','',label + ' · ' + (valid(n) ? format(n,card.currency) : 'Não informado')));
      }
      limits.append(line);
    }

    for (const group of ['open','closed']) {
      groups[group].replaceChildren(...byGroup[group]);
      groups[group].closest('section').hidden = byGroup[group].length === 0;
    }
    const status = el('invoice-status');
    status.replaceChildren();
    if (!entries.size) {
      const message = !snapshot ? 'Aguardando a consulta bancária.' :
        accounts.length ? 'Nenhuma fatura informada para este mês.' : 'Nenhum cartão nesta seleção.';
      status.append(element('p','tiny-note',message));
    }
    for (const message of snapshot?.billNotes || []) {
      status.append(element('p','tiny-note',message));
    }
    if (!limits.childElementCount) {
      limits.textContent = snapshot ? 'Limites não informados nesta consulta.' : 'Aguardando a consulta bancária.';
    }

    const current = active?.period === period && entries.get(active.key);
    if (current) showDetail(current);
    else closeDetail(false);
  };
}
