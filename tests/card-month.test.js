import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceFor} from '../src/bank-overview.js';
const card={ref:'card',currency:'BRL',openBalance:9000};
const base={accountRef:'card',date:'2026-12-27',billPeriod:'2026-12',currency:'BRL',direction:'Saída',amount:45};
test('Fatura separa parcelas futuras, estornos, pagamentos e duplicatas sem usar limite utilizado',()=>{
 const purchase={...base,ref:'one'};
 const rows=[purchase,purchase,{...base,ref:'two',installment:'3/10',amount:120},
 {...base,ref:'credit',direction:'Entrada',amount:5},
 {...base,operation:'PAGAMENTO_FATURA',amount:400},
 {...base,billPeriod:'2027-01',amount:120},{...base,accountRef:'other',amount:100}];
 const dec=invoiceFor(card,[],rows,'2026-12');
 assert.equal(dec.amount,160);assert.equal(dec.items.length,3);assert.equal(dec.estimated,true);
 assert.equal(invoiceFor(card,[],rows,'2027-01').amount,120);
 assert.equal(invoiceFor(card,[],rows,'2027-02').amount,null);
});
test('Fatura fechada usa total do banco e referência da fatura antes da data da compra',()=>{
 const bills=[{ref:'bill',cardRef:'card',dueDate:'2027-01-05',amount:500,currency:'BRL'}];
 const rows=[{...base,billRef:'bill'},{...base,billRef:'missing'}];
 assert.equal(invoiceFor(card,bills,rows,'2026-12').amount,null);
 const jan=invoiceFor(card,bills,rows,'2027-01');
 assert.equal(jan.amount,500);assert.equal(jan.items.length,1);assert.equal(jan.estimated,false);
});
test('Parcela futura sem forecast continua visível com agrupamento explicitamente aproximado',()=>{
 const row={...base,billPeriod:undefined,date:'2027-01-27',installment:'4/10',amount:120};
 const invoice=invoiceFor(card,[],[row],'2027-01');
 assert.equal(invoice.amount,120);assert.equal(invoice.inferred,true);
});
