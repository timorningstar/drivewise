import {vehicleRepairRecord,vehicleRepairComplete,repairCompletionDate} from './drivewise-dashboard.js'

export function volunteerYearRange(now=new Date()){
 const year=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric'}).format(now)
 return {from:year+'-01-01',through:year+'-12-31'}
}
export function volunteerHoursSummary(repairs,range,settings={}){
 const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value
 const valid=validDate(range.from)&&validDate(range.through)&&range.from<=range.through
 const configured=settings.diagnosticDefaultHours,defaultHours=typeof configured==='number'&&Number.isFinite(configured)&&configured>=0&&configured<=24?configured:2
 const rows=[],seen=new Set();let undated=0
 for(const repair of repairs){
  if(repair.recordType==='shopSupply'||seen.has(repair.id))continue
  seen.add(repair.id)
  if(repair.diagnostic&&!['cancelled','not_eligible'].includes(repair.workflowStatus)&&repair.eligibility?.decision!=='not_eligible'){
   const date=repair.diagnostic.date,value=repair.diagnosticHours,actual=typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=24
   if(!validDate(date))undated++
   else if(valid&&date>=range.from&&date<=range.through)rows.push({repair,date,hours:actual?value:defaultHours,kind:'diagnostic',estimated:!actual,completed:false})
  }
  if(!vehicleRepairRecord(repair))continue
  const date=repairCompletionDate(repair)
  if(!validDate(date)){undated++;continue}
  if(!valid||date<range.from||date>range.through)continue
  const value=repair.mechanic?.approxHours
  rows.push({repair,date,kind:'repair',estimated:false,hours:typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null,completed:vehicleRepairComplete(repair)})
 }
 rows.sort((a,b)=>b.date.localeCompare(a.date)||String(a.repair.id).localeCompare(String(b.repair.id)))
 const known=rows.filter(row=>row.hours!==null),estimated=known.filter(row=>row.estimated).length
 return {valid,rows,hours:Math.round(known.reduce((total,row)=>total+row.hours,0)*100)/100,recorded:known.length-estimated,estimated,missing:rows.length-known.length,undated,defaultHours}
}
export function volunteerHoursLabel(summary){return !summary.valid?'Choose dates':(summary.recorded||summary.estimated)?summary.hours.toLocaleString('en-US',{maximumFractionDigits:2}):summary.rows.length?'Not recorded':'0'}
