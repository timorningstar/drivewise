import {vehicleRepairRecord,vehicleRepairComplete,repairCompletionDate} from './drivewise-dashboard.js'

export function volunteerYearRange(now=new Date()){
 const year=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric'}).format(now)
 return {from:year+'-01-01',through:year+'-12-31'}
}
export function volunteerHoursSummary(repairs,range){
 const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value
 const valid=validDate(range.from)&&validDate(range.through)&&range.from<=range.through
 const rows=[],seen=new Set();let undated=0
 for(const repair of repairs){
  if(!vehicleRepairRecord(repair)||seen.has(repair.id))continue
  seen.add(repair.id)
  const date=repairCompletionDate(repair)
  if(!validDate(date)){undated++;continue}
  if(!valid||date<range.from||date>range.through)continue
  const value=repair.mechanic?.approxHours
  rows.push({repair,date,hours:typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null,completed:vehicleRepairComplete(repair)})
 }
 rows.sort((a,b)=>b.date.localeCompare(a.date)||String(a.repair.id).localeCompare(String(b.repair.id)))
 const recorded=rows.filter(row=>row.hours!==null)
 return {valid,rows,hours:Math.round(recorded.reduce((total,row)=>total+row.hours,0)*100)/100,recorded:recorded.length,missing:rows.length-recorded.length,undated}
}
export function volunteerHoursLabel(summary){return !summary.valid?'Choose dates':summary.recorded?summary.hours.toLocaleString('en-US',{maximumFractionDigits:2}):summary.rows.length?'Not recorded':'0'}
