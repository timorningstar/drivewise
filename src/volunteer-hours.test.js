import test from 'node:test'
import assert from 'node:assert/strict'
import {volunteerHoursSummary,volunteerHoursLabel,volunteerYearRange} from './volunteer-hours.js'
const range={from:'2026-01-01',through:'2026-12-31'}
test('volunteer total counts recorded vehicle work once, including live work, and retains missing versus zero',()=>{
 const repairs=[{id:'a',repairDate:'2026-02-01',mechanic:{completedAt:'2026-03-01T18:00:00Z',approxHours:1.25}},{id:'b',workflowStatus:'live',repairDate:'2026-12-31',mechanic:{approxHours:2.5}},{id:'c',historicalComplete:true,repairDate:'2026-01-01'},{id:'d',historicalComplete:true,repairDate:'2026-05-01',mechanic:{approxHours:0}},{id:'s',recordType:'shopSupply',repairDate:'2026-06-01',mechanic:{approxHours:99}},{id:'p',workflowStatus:'pending',repairDate:'2026-06-01'},{id:'x',historicalComplete:true,repairDate:'2025-12-31',mechanic:{approxHours:88}},{id:'u',historicalComplete:true},{id:'bad',repairDate:'2026-06-01',mechanic:{approxHours:-3}}]
 const before=JSON.stringify(repairs),s=volunteerHoursSummary([...repairs,repairs[0]],range)
 assert.equal(s.hours,3.75);assert.equal(s.recorded,3);assert.equal(s.missing,2);assert.equal(s.undated,1);assert.equal(s.rows[0].repair.id,'b');assert.equal(s.rows.find(r=>r.repair.id==='a').date,'2026-03-01');assert.equal(volunteerHoursLabel(s),'3.75');assert.equal(JSON.stringify(repairs),before)
 const missing=volunteerHoursSummary([repairs[2]],range);assert.equal(volunteerHoursLabel(missing),'Not recorded');assert.equal(volunteerHoursLabel(volunteerHoursSummary([repairs[3]],range)),'0');assert.equal(volunteerHoursLabel(volunteerHoursSummary([],range)),'0')
})
test('volunteer ranges honor Eastern year, inclusive dates and invalid ranges without counting undated work',()=>{
 assert.deepEqual(volunteerYearRange(new Date('2027-01-01T02:00:00Z')),range)
 const repairs=[{id:'a',repairDate:'2026-01-01',mechanic:{approxHours:1}},{id:'b',repairDate:'2026-12-31',mechanic:{approxHours:.1}},{id:'c',repairDate:'2026-12-31',mechanic:{approxHours:.2}}]
 assert.equal(volunteerHoursSummary(repairs,range).hours,1.3)
 assert.equal(volunteerHoursSummary(repairs,{from:'2026-12-31',through:'2026-12-31'}).hours,.3)
 for(const bad of [{from:'',through:'2026-12-31'},{from:'2026-12-31',through:'2026-01-01'},{from:'2026-02-30',through:'2026-12-31'}]){const s=volunteerHoursSummary(repairs,bad);assert.equal(s.valid,false);assert.equal(s.rows.length,0);assert.equal(volunteerHoursLabel(s),'Choose dates')}
})
