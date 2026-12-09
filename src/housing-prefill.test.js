import test from 'node:test';import assert from 'node:assert/strict';import {readHousingPrefill} from './housing-prefill.js';
test('Housing fragment accepts bounded editable name/service fields only; no care, identity or submission control',()=>{
 const hash='#apply&housing='+encodeURIComponent(JSON.stringify({firstName:' Sample ',lastName:'Resident',neededRepairs:'Oil change',residentId:'PRIVATE',careNotes:'PRIVATE',operationId:'FORGED',challenge:'FORGED',email:'PRIVATE',submit:true}));
 assert.deepEqual(readHousingPrefill(hash),{firstName:'Sample',lastName:'Resident',neededRepairs:'Oil change'});
 for(const raw of ['#apply','#mechanic&housing=anything','#apply&housing=%bad','#apply&housing=null','#apply&housing=[]','#apply&housing='+encodeURIComponent(JSON.stringify({firstName:'a'.repeat(9000)}))])assert.deepEqual(readHousingPrefill(raw),{});
 assert.equal(readHousingPrefill('#apply&housing='+encodeURIComponent(JSON.stringify({lastName:'a'.repeat(100)}))).lastName.length,75);
});
