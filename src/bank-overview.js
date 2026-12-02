import {movementRow} from './movement-row.js';
import {categoryFor} from './finance.js';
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

// A bill ID takes precedence over the forecast. Transaction date is only a fallback.
export function invoiceFor(card, bills, movements, period) {
  const ownBills = bills.filter(b => b.cardRef === card.ref && b.currency === card.currency);
  const selected = ownBills.filter(b => b.dueDate.slice(0,7) === period);
  const seen = new Set();
  let inferred = false;
  const items = movements.filter(row => {
    if (row.accountRef !== card.ref || row.currency !== card.currency || !valid(row.amount) || categoryFor(row) === 'bill') return false;
    if (!['Entrada','Saída'].includes(row.direction)) return false;
    if (row.ref && seen.has(row.ref)) return false;
    if (row.ref) seen.add(row.ref);
    const linked = row.billRef && ownBills.find(b => b.ref === row.billRef);
    // An unresolved bill link cannot safely be assigned to another invoice.
    if (row.billRef && !linked) return false;
    const month = linked ? linked.dueDate.slice(0,7) : row.billPeriod || row.date?.slice(0,7);
    if (month !== period) return false;
    if (!linked && !row.billPeriod) inferred = true;
    return true;
  }).sort((a,b) => b.date.localeCompare(a.date));
  const subtotal = items.reduce((sum,row) => sum + Math.round(row.amount*100)*(row.direction === 'Entrada' ? -1 : 1),0)/100;
  return {items, bills:selected, inferred, amount:selected.length ? selected.reduce((n,b)=>n+Math.round(b.amount*100),0)/100 : items.length ? subtotal : null,
    estimated:!selected.length};
}

export function cardMovements(snapshot) {
  return snapshot?.cardRows || [...(snapshot?.earlierCardRows || []),...(snapshot?.movements || []),...(snapshot?.cycleRows || [])];
}

export function renderCredit(snapshot, bank, accountRef, format, period) {
  const bills=el('finance-bills'),limits=el('limits-list');
  bills.replaceChildren();limits.replaceChildren();
  if(!snapshot){bills.textContent=limits.textContent='Aguardando a consulta bancária.';return;}
  const accounts=(snapshot.accounts || []).filter(a=>a.type==='CREDIT' && (!bank || a.bank===bank) && (!accountRef || a.ref===accountRef));
  for(const card of accounts){
    const current=invoiceFor(card,snapshot.bills || [],cardMovements(snapshot),period);
    const group=document.createElement('article');group.className='invoice-group';
    const tile=document.createElement('div');tile.className='plastic-card'+(card.bank==='Mercado Pago'?' mp':'');
    const name=document.createElement('b'),label=document.createElement('small'),value=document.createElement('strong'),note=document.createElement('small');
    name.textContent=card.bank+' · '+card.name;
    label.textContent=current.estimated?'Fatura em andamento':'Fatura fechada';
    value.textContent=valid(current.amount)?format(current.amount,card.currency):'—';
    note.textContent=current.estimated ? (current.items.length ? 'Parcial dos lançamentos disponíveis' : 'Nenhum lançamento informado para este mês.') : 'Total informado pelo banco';
    if(current.inferred && current.estimated)note.textContent+=' · Agrupado pela data: o banco não informou o ciclo.';
    if(current.bills.length)note.textContent+=' · Vencimento '+current.bills.map(b=>b.dueDate.split('-').reverse().join('/')).join(', ');
    tile.append(name,label,value,note);group.append(tile);
    for(const bill of current.bills)billControl(group,bill,card);
    const list=document.createElement('ul');list.className='movement-list';
    for(const row of current.items)list.append(movementRow(row,format,'Confirmado'));
    if(current.items.length)group.append(list);
    bills.append(group);
    const line=document.createElement('article'),title=document.createElement('b');title.textContent=name.textContent;line.append(title);
    for(const [field,n] of [['Limite total',card.limit],['Disponível',card.available]]){
      const p=document.createElement('p');p.textContent=field+' · '+(valid(n)?format(n,card.currency):'Não informado');line.append(p);
    }
    limits.append(line);
  }
  for(const message of snapshot.billNotes || []){
    if(bank && !message.startsWith(bank+' · '))continue;
    const note=document.createElement('p');note.className='tiny-note';note.textContent=message;bills.append(note);
  }
  if(!bills.childElementCount)bills.textContent='Nenhum cartão nesta seleção.';
  if(!limits.childElementCount)limits.textContent='Limites não informados nesta consulta.';
}
