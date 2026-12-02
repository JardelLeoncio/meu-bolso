import test from 'node:test';
import assert from 'node:assert/strict';
import {copyCandidates} from '../src/expense-copy.js';
test('Cópia permite fixas, variáveis ou ambas, sem duplicatas e sem pagamentos anteriores',()=>{
 const fixed={name:'Internet',type:'fixed',amount:100,status:'paid',paidDate:'2026-11-02',dueDate:'2026-11-05'};
 const variable={...fixed,name:'Energia',type:'variable',amount:80};
 const months={'2026-11':[fixed,variable], '2026-12':[{...fixed,name:' INTERNET '}]};
 const before=JSON.stringify(months);
 assert.equal(copyCandidates(months,'2026-12','fixed').rows.length,0);
 const rows=copyCandidates(months,'2026-12','variable').rows;
 assert.equal(rows.length,1);assert.equal(rows[0].amount,80);assert.equal(rows[0].status,'pending');
 assert.equal(rows[0].paidDate,null);assert.equal(rows[0].dueDate,'2026-12-05');
 assert.deepEqual(copyCandidates(months,'2026-12').rows,rows);
 assert.equal(JSON.stringify(months),before);
 assert.equal(copyCandidates(months,'2026-10').source,null);
});

test('Dia 31 passa ao último dia válido de fevereiro e ausência de data é preservada',()=>{
 const rows=[{name:'A',type:'fixed',dueDate:'2028-01-31'},{name:'B',type:'variable',dueDate:null}];
 assert.deepEqual(copyCandidates({'2028-01':rows},'2028-02').rows.map(r=>r.dueDate),['2028-02-29',null]);
});
