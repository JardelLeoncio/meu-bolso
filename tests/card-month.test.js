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

test('Parcela futura revela parcela anterior, sem duplicar nomes abreviados e diferenças de centavos',()=>{
 const row=(ref,description,installment,amount,billPeriod)=>({...base,ref,description,installment,amount,billPeriod});
 const before=row('before','Oficina Modelo','1/5',40,'2026-11');
 const after=row('after','Oficina Model','3/5',39.99,'2027-01');
 const unrelated=row('other','Outra loja','1/3',70,'2027-01');
 const actual=row('actual','Oficina Modelo','2/5',40.01,'2026-12');
 const oneOff=row('cash','Outra compra',null,12,'2026-12');
 for (const evidence of [[after],[before,after]]) {
   const {open}=invoicesFor(card,[],[...evidence,oneOff,unrelated],'2026-12');
   assert.equal(open.expected.length,1);
   assert.equal(open.expected[0].installment,'2/5');
   assert.equal(open.amount,12);
   assert.equal(open.estimate,12+open.expected[0].amount);
   const updated=invoicesFor(card,[],[...evidence,oneOff,unrelated,actual],'2026-12').open;
   assert.equal(updated.amount,52.01);
   assert.equal(updated.estimate,undefined);
   assert.deepEqual(updated.expected,[]);
 }
 const bills=[{ref:'closed',cardRef:'card',dueDate:'2026-12-07',amount:85,currency:'BRL'}];
 const {closed,open}=invoicesFor(card,bills,[after],'2026-12');
 assert.equal(closed.amount,85);
 assert.equal(open,null);
});
test('Duas compras do mesmo estabelecimento são reconciliadas individualmente',()=>{
 const part={...base,description:'Loja fictícia',installment:'2/5',billPeriod:'2027-01'};
 const rows=[{...part,ref:'a'},{...part,ref:'b',amount:90},
   {...base,ref:'real',description:'Loja fictícia',installment:'1/5',amount:90}];
 const {open}=invoicesFor(card,[],rows,'2026-12');
 assert.deepEqual(open.expected.map(row=>row.amount),[45]);
 assert.equal(open.estimate,135);
});

test('A última parcela aparece com base no histórico mesmo sem compra no ciclo seguinte',()=>{
 const purchase=(ref,period,installment,amount)=>({...base,ref,date:period+'-08',billPeriod:period,installment,amount,description:'Loja de teste'});
 const fourth=purchase('a','2026-10','4/6',30);
 const fifth=purchase('b','2026-11','5/6',30.01);
 const last=purchase('c','2026-12','6/6',30.02);
 const invoice=(rows,month='2026-12')=>invoicesFor(card,[],rows,month).open;
 assert.equal(invoice([fourth]),null);
 for(const rows of [[fifth],[fourth,fifth],[fifth,fourth,fifth]]) {
   const prediction=invoice(rows);
   assert.deepEqual(prediction.expected.map(row=>row.installment),['6/6']);
   assert.equal(prediction.estimate,rows.includes(fifth)?30.01:30);
   assert.equal(prediction.expected[0].sourceCycle,rows.includes(fifth)?'2026-11':'2026-10');
   assert.equal(invoice(rows,'2027-01'),null);
   const confirmed=invoice([...rows,last]);
   assert.equal(confirmed.amount,30.02);
   assert.deepEqual(confirmed.expected,[]);
 }
});
test('Uma compra registrada em outubro pode servir de base na fatura fechada de novembro',()=>{
 const bill={ref:'nov',cardRef:'card',dueDate:'2026-11-08',currency:'BRL',amount:180};
 const prior={...base,date:'2026-10-15',billPeriod:undefined,billRef:'nov',description:'Loja',installment:'5/6'};
 const {open}=invoicesFor(card,[bill],[prior],'2026-12');
 assert.equal(open.expected[0].sourceCycle,'2026-11');
 assert.equal(open.expected[0].installment,'6/6');
 assert.equal(invoicesFor(card,[bill],[prior],'2027-01').open,null);
});

test('Mercado Pago completa só as duas parcelas vizinhas ausentes e mantém a cobrança real',()=>{
 const mp={...card,bank:'Mercado Pago'};
 const item=(ref,cycle,description,installment,amount)=>({...base,ref,billPeriod:cycle,description,installment,amount});
 const current=item('real','2026-12','Material de teste','2/3',25);
 const before=item('hist','2026-11','Loja final','5/6',40);
 const next=item('next','2027-01','Loja próxima','3/4',50);
 const represented=item('known','2026-11','Material de teste','1/3',25);
 const archive=[before,represented,{...before,ref:'older',description:'Fora do ciclo',billPeriod:'2026-10'},
   {...before,ref:'ended',installment:'6/6'},{...before,ref:'uncertain',billPeriod:undefined},
   {...before,ref:'other-card',accountRef:'unrelated'}, {...before,ref:'missing',absent:true}];
 const {open}=invoicesFor(mp,[],[current,next],'2026-12',archive);
 assert.equal(open.amount,25);
 assert.equal(open.estimate,115);
 assert.deepEqual(open.expected.map(row=>row.installment),['6/6','2/4']);
 const liveBefore={...before,ref:'live'};
 assert.equal(invoicesFor(mp,[],[current,next,liveBefore],'2026-12',archive).open.estimate,115);
 assert.equal(invoicesFor(mp,[],[],'2026-12',archive).open,null);
 const itau=invoicesFor({...card,bank:'Itaú'},[],[current,next],'2026-12',archive);
 assert.deepEqual(itau,invoicesFor({...card,bank:'Itaú'},[],[current,next],'2026-12'));
 const confirmed=item('new','2026-12','Loja final','6/6',40);
 const updated=invoicesFor(mp,[],[current,next,confirmed],'2026-12',archive).open;
 assert.deepEqual(updated.expected.map(row=>row.installment),['2/4']);
 assert.equal(updated.estimate,115);
});
