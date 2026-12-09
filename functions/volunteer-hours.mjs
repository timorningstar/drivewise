import {vehicleRepairRecord,vehicleRepairComplete,repairCompletionDate} from './drivewise-dashboard.mjs'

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

export function volunteerHoursAggregate(repairs,range,settings={}){
 const summary=volunteerHoursSummary(repairs,range,settings),groups=new Map()
 for(const row of summary.rows){const month=row.date.slice(0,7);if(!groups.has(month))groups.set(month,{month,total:0,recorded:0,estimated:0,missing:0,diagnosticHours:0,repairHours:0});const group=groups.get(month);if(row.hours===null)group.missing++;else{group.total+=row.hours;group[row.kind==='diagnostic'?'diagnosticHours':'repairHours']+=row.hours;if(row.estimated)group.estimated++;else group.recorded++;}}
 return {from:range.from,through:range.through,total:summary.hours,recorded:summary.recorded,estimated:summary.estimated,missing:summary.missing,undated:summary.undated,defaultHours:summary.defaultHours,scope:'DriveWise',dateBasis:'Diagnostic appointment date; repair completion/legacy repair date',months:[...groups.values()].sort((a,b)=>b.month.localeCompare(a.month)).map(row=>({...row,total:Math.round(row.total*100)/100,diagnosticHours:Math.round(row.diagnosticHours*100)/100,repairHours:Math.round(row.repairHours*100)/100}))}
}
