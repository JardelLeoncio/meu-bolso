import test from 'node:test';
import assert from 'node:assert/strict';
import {invoicesFor} from '../src/bank-overview.js';
const card={ref:'card',currency:'BRL',openBalance:9000};
const base={accountRef:'card',date:'2026-12-27',billPeriod:'2026-12',currency:'BRL',direction:'Saída',amount:45};
test('Fatura separa parcelas futuras, estornos, pagamentos e duplicatas sem usar limite utilizado',()=>{
 const purchase={...base,ref:'one'};
 const rows=[purchase,purchase,{...base,ref:'two',installment:'3/10',amount:120},
 {...base,ref:'credit',direction:'Entrada',amount:5},
 {...base,operation:'PAGAMENTO_FATURA',amount:400},
 {...base,billPeriod:'2027-01',amount:120},{...base,accountRef:'other',amount:100}];
 const {open:dec}=invoicesFor(card,[],rows,'2026-12');
 assert.equal(dec.amount,160);assert.equal(dec.items.length,3);
 assert.equal(invoicesFor(card,[],rows,'2027-01').open.amount,120);
 assert.equal(invoicesFor(card,[],rows,'2027-02').open,null);
});
test('Fatura fechada usa total do banco e referência da fatura antes da data da compra',()=>{
 const bills=[{ref:'bill',cardRef:'card',dueDate:'2027-01-05',amount:500,currency:'BRL'}];
 const rows=[{...base,billRef:'bill'},{...base,billRef:'missing'}];
 assert.equal(invoicesFor(card,bills,rows,'2026-12').open,null);
 const {closed:jan}=invoicesFor(card,bills,rows,'2027-01');
 assert.equal(jan.amount,500);assert.equal(jan.items.length,1);
});
test('Parcela futura sem forecast continua visível com agrupamento explicitamente aproximado',()=>{
 const row={...base,billPeriod:undefined,date:'2027-01-27',installment:'4/10',amount:120};
 const {open:invoice}=invoicesFor(card,[],[row],'2027-01');
 assert.equal(invoice.amount,120);assert.equal(invoice.inferred,true);
});

test('Fatura confirmada e previsão do mesmo mês mantêm totais e lançamentos separados',()=>{
 const bills=[{ref:'closed',cardRef:'card',dueDate:'2026-12-05',amount:200,currency:'BRL'}];
 const rows=[{...base,ref:'purchase',billRef:'closed',amount:200},{...base,ref:'forecast',amount:45}];
 const {closed,open}=invoicesFor(card,bills,rows,'2026-12');
 assert.equal(closed.amount,200);
 assert.deepEqual(closed.items.map(row=>row.ref),['purchase']);
 assert.equal(open.amount,45);
 assert.deepEqual(open.items.map(row=>row.ref),['forecast']);
});

test('Parcela anterior indica continuidade sem inflar a fatura; cobrança real substitui previsão',()=>{
 const prior={...base,ref:'prior',description:'Loja',installment:'2/5'};
 const rows=[prior];
 const jan=()=>invoicesFor(card,[],rows,'2027-01').open;
 assert.equal(jan().amount,null);
 assert.equal(jan().expected[0].installment,'3/5');
 rows.push({...prior,ref:'next',billPeriod:'2027-01',installment:'3/5'});
 assert.equal(jan().amount,45);
 assert.deepEqual(jan().expected,[]);
});
test('Compra pendente sem ciclo explícito após fatura informada entra no próximo ciclo como parcial',()=>{
 const bills=[{ref:'bill',cardRef:'card',currency:'BRL',dueDate:'2026-12-07',amount:200}];
 const rows=[{...base,pending:true,billPeriod:undefined,installment:'4/6'}];
 assert.equal(invoicesFor(card,bills,rows,'2026-12').closed.items.length,0);
 const {open}=invoicesFor(card,bills,rows,'2027-01');
 assert.equal(open.amount,45);assert.ok(open.inferred);
});

test('Próximo ciclo de um cartão fechado aparece mesmo antes do primeiro lançamento',()=>{
 const bill={ref:'bill',cardRef:'card',currency:'BRL',dueDate:'2026-12-07',amount:200};
 assert.equal(invoicesFor(card,[bill],[],'2027-01').open.amount,null);
 assert.equal(invoicesFor(card,[bill],[],'2027-02').open,null);
});
test('Parcela identificada no final do nome é reconciliada com a cobrança do mês seguinte',()=>{
 const prior={...base,description:'LOJA EXEMPLO02/06'};
 const next={...base,billPeriod:'2027-01',description:'LOJA EXEMPLO03/06'};
 assert.equal(invoicesFor(card,[],[prior],'2027-01').open.expected[0].installment,'3/6');
 assert.deepEqual(invoicesFor(card,[],[prior,next],'2027-01').open.expected,[]);
 assert.equal(invoicesFor(card,[],[{...prior,description:'COMPRA EM 02/06'}],'2027-01').open,null);
});
