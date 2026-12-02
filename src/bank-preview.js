import {movementRow} from './movement-row.js';
import {localDate} from './dates.js';
import {setupWallet,setupCredit,cardMovements} from './bank-overview.js';
import {categories,categoryFor} from './finance.js';
import {setupFinanceReport} from './finance-report.js';

const el=id=>document.getElementById(id);
const date=value=>value.split('-').reverse().join('/');
const amount=(value,currency)=>/^[A-Z]{3}$/.test(currency)
  ? new Intl.NumberFormat('pt-BR',{style:'currency',currency}).format(value)
  : value.toLocaleString('pt-BR');

export function setupBankPreview(client,currentSession) {
  const report=setupFinanceReport(client,currentSession);
  const status=el('bank-status');
  const list=el('bank-movements'),results=el('bank-results');
  const more=el('bank-more'),filter=el('bank-filter'),institution=el('bank-institution'),search=el('bank-search');
  let snapshot=null,shown=30,visibleDays=7,controller,attempted=null,lastAttempt=0,archived=null,loading=false;
  const kind=el('account-kind'), account=el('account-ref');
  const wallet=setupWallet();
  function populateAccounts(){
    const old=account.value;
    account.replaceChildren(new Option('Todos',''));
    for(const a of snapshot?.accounts||[]){
      if(institution.value && institution.value!==a.bank)continue;
      if(kind.value && kind.value!==(a.type==='CREDIT'?'Cartão':'Conta'))continue;
      account.add(new Option(a.bank+' · '+a.name,a.ref));
    }
    if([...account.options].some(o=>o.value===old))account.value=old;
  }
  function render() {
    const query=search.value.trim().toLocaleLowerCase('pt-BR');
    const today=localDate(), cutoff=new Date(Date.parse(today+'T00:00:00Z')-(visibleDays-1)*86400000).toISOString().slice(0,10);
    const available=(snapshot?.movements||[]).filter(row=>
      (!kind.value || row.account===kind.value) && (!account.value || row.accountRef===account.value) && (!filter.value || row.direction===filter.value) && (!institution.value || row.bank===institution.value) &&
      [row.description,categories[categoryFor(row)]].join(' ').toLocaleLowerCase('pt-BR').includes(query));
    const rows=available.filter(row=>row.date>=cutoff && row.date<=today);
    el('statement-range').textContent='Últimos '+visibleDays+' dias · conta e cartão de crédito';
    list.replaceChildren();
    for(const row of rows.slice(0,shown)){
      list.append(movementRow(row,amount));
    }
    if(!rows.length){const empty=document.createElement('li');empty.textContent='Nenhuma movimentação nesta seleção.';list.append(empty);}
    more.hidden=shown>=rows.length && !available.some(row=>row.date<cutoff);
  }
  const invoiceMonth=el('invoice-month');
  const renderCredit=setupCredit(amount);
  let selectedPeriod='', currentPage='';
  let history = null;
  const historyStatus=el('invoice-history-status');

  async function loadInstallmentHistory() {
    if (currentPage !== 'banks' || !snapshot?.to || currentSession() === null) return;
    const month = snapshot.to.slice(0,7);
    if (history?.month !== month) history={month, rows:new Map(),loading:false,lastAttempt:0};
    const batch = history;
    const session = currentSession();
    if (batch.loading || Date.now()-batch.lastAttempt < 300000) return;
    const [year,number] = month.split('-').map(Number);
    // The archive uses purchase dates, which can precede the invoice month.
    const months = Array.from({length:12},(_,i) =>
      new Date(Date.UTC(year,number-2-i,1)).toISOString().slice(0,7)).filter(key=>!batch.rows.has(key));
    if (!months.length) return;
    batch.loading=true;
    batch.lastAttempt=Date.now();
    historyStatus.textContent='Conferindo parcelas no histórico…';
    for (let start=0;start<months.length;start+=3) {
      if (batch!==history || session!==currentSession()) return;
      await Promise.all(months.slice(start,start+3).map(async key=>{
        try {
          const {data,error}=await client.rpc('bolso_finance_period',{p_month:key});
          if (!error && Array.isArray(data?.rows)) {
            batch.rows.set(key,data.rows.filter(row=>row.account==='Cartão' && row.accountRef && !row.absent && row.date?.slice(0,7)===key));
          }
        } catch { /* Missing months can be retried with the next preview. */ }
      }));
    }
    if (batch!==history || session!==currentSession()) return;
    batch.loading=false;
    historyStatus.textContent=months.some(key=>!batch.rows.has(key)) ? 'Parte do histórico está indisponível. A estimativa usa as parcelas já recebidas.' : '';
    renderBills();
  }
  function renderBills(){
    const periods=new Set([localDate().slice(0,7)]);
    const cardRows=cardMovements(snapshot);
    const data=snapshot && history && history.month===snapshot.to?.slice(0,7)
      ? {...snapshot,cardRows:[...cardRows,...Array.from(history.rows.values()).flat().filter(row=>row.date<snapshot.from)]} : snapshot;
    for(const row of cardMovements(data))if(row.account==='Cartão')periods.add(row.billPeriod || row.date.slice(0,7));
    for(const bill of snapshot?.bills || [])periods.add(bill.dueDate.slice(0,7));
    if(selectedPeriod)periods.add(selectedPeriod);
    invoiceMonth.replaceChildren(new Option('Ciclos atuais',''));
    for(const period of [...periods].sort().reverse()){
      const label=new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(period+'-01T12:00:00Z'));
      invoiceMonth.add(new Option(label,period));
    }
    invoiceMonth.value=selectedPeriod;
    const card=snapshot?.accounts?.find(a=>a.ref===account.value && a.type==='CREDIT');
    renderCredit(data,institution.value,card?.ref||'',selectedPeriod,localDate().slice(0,7));
  }
  invoiceMonth.addEventListener('change',()=>{selectedPeriod=invoiceMonth.value;renderBills();});
  function pane(name){
    for(const view of ['statement','limits']) el(view+'-pane').hidden=view!==name;
    document.querySelectorAll('[data-bank-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.bankView===name)));
  }
  document.querySelectorAll('[data-bank-view]').forEach(b=>b.addEventListener('click',()=>pane(b.dataset.bankView)));
  document.querySelectorAll('[data-bank]').forEach(chip=>chip.addEventListener('click',()=>{
    institution.value=chip.dataset.bank;institution.dispatchEvent(new Event('change'));
  }));
  institution.addEventListener('change',()=>document.querySelectorAll('[data-bank]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.bank===institution.value))));
  for(const field of [filter,institution,account,kind,search])field.addEventListener(field===search?'input':'change',()=>{if(field===institution || field===kind)populateAccounts();shown=30;visibleDays=7;render();renderBills();});
  more.addEventListener('click',()=>{shown+=30;visibleDays+=7;render();});
  function clear(){
    history=null;currentPage='';historyStatus.textContent='';
    selectedPeriod='';
    controller?.abort();snapshot=null;attempted=null;lastAttempt=0;archived=null;kind.value='';populateAccounts();wallet(null,'');shown=30;filter.value='';institution.value='';search.value='';
    list.replaceChildren();status.textContent='';results.hidden=true;loading=false;
    document.querySelectorAll('[data-bank]').forEach(b=>b.setAttribute('aria-pressed',String(!b.dataset.bank)));pane('statement');renderBills();report.clear();
  }
  clear();
  async function refresh(){
    const session=currentSession();
    if(session===null || loading)return;
    attempted=session;lastAttempt=Date.now();wallet(snapshot,'Consultando saldo…');
    controller=new AbortController();loading=true;status.textContent='Consultando os bancos…';
    try{
      const {data,error}=await client.functions.invoke('bank-preview',{body:{},signal:controller.signal});
      if(error){
        const payload=await error.context?.json?.().catch(()=>null);
        const messages={
          access:'Entre com a conta titular e confirme a verificação em duas etapas.',
          connection:'Confira no Meu Pluggy se as duas conexões estão autorizadas.',
          wait:'Já existe uma consulta recente. Aguarde dois minutos e tente novamente.',
          setup:'Confira a configuração da função e do banco no Supabase.',
          provider:'A Pluggy recusou a consulta. Confira as credenciais e as conexões.',
          limit:'O volume ultrapassou o limite da prévia. A consulta ficou incompleta.',
        };
        throw Error(messages[payload?.error]||'Prévia indisponível. Confira a conexão e a publicação da função bank-preview.');
      }
      if(currentSession()!==session)return;
      snapshot=data;void loadInstallmentHistory();wallet(data);populateAccounts();shown=30;visibleDays=7;render();renderBills();results.hidden=false;
      status.textContent=date(data.from)+' a '+date(data.to)+' · '+data.movements.length+' movimentações · Consulta em '+new Date(data.fetchedAt).toLocaleString('pt-BR');
      if(data.version!==2)status.textContent+=' · Atualize a função bank-preview para guardar o histórico e consultar faturas.';
      if(data.version===2 && archived!==data.fetchedAt){
        const {error:archiveError}=await client.rpc('bolso_finance_archive',{p_fetched_at:data.fetchedAt});
        if(currentSession()!==session)return;
        if(archiveError)status.textContent+=' · Histórico aguardando sincronização. Nova tentativa automática.';
        else {archived=data.fetchedAt;report.invalidate();}
      }
    }catch(error){if(currentSession()===session){snapshot=null;wallet(null,'Saldo indisponível. Tentaremos novamente automaticamente.');populateAccounts();results.hidden=true;list.replaceChildren();renderBills();status.textContent=error.message;}}
    finally{if(currentSession()===session)loading=false;}
  }
  document.addEventListener('finance-view',({detail})=>{
    currentPage=detail.page;void loadInstallmentHistory();
    const session=currentSession();
    if(session!==null && ['overview','banks'].includes(detail.page))autoRefresh();
  });
  function autoRefresh(){if(document.visibilityState!=='hidden' && currentSession()!==null && (attempted!==currentSession() || Date.now()-lastAttempt>=300000))void refresh();}
  setInterval(autoRefresh,30000);
  document.addEventListener('visibilitychange',autoRefresh);
  window.addEventListener('online',autoRefresh);
  window.addEventListener('focus',autoRefresh);
  return clear;
}
