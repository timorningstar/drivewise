import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Buffer} from 'node:buffer'
import {parseDiagnosticSample} from './diagnostic-sample.js'
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
test('sample snapshot keeps only displayed fields, handles Unicode and never returns a live grant or request id',()=>{
 const sample={customer:'Sample García',vehicle:'2015 Example Van',vin:'SAMPLE',mileage:'0',details:'Inspect brakes',token:'must-not-be-used',id:'real-request'}
 assert.deepEqual(parseDiagnosticSample(encode(sample)),{repair:{customer:sample.customer,vehicle:sample.vehicle,vin:sample.vin,mileage:'0',details:sample.details}})
})
test('sample snapshot rejects corrupt, incomplete and excessive input',()=>{
 for(const value of [null,'bad-data',encode({customer:'Sample'}),'a'.repeat(14001)])assert.equal(parseDiagnosticSample(value),null)
})
