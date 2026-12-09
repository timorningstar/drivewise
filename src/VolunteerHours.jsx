import {volunteerHoursSummary,volunteerHoursLabel,volunteerYearRange} from './volunteer-hours'

export default function VolunteerHours({repairs,range,onChange,settings={}}){
 const summary=volunteerHoursSummary(repairs,range,settings),months=new Map()
 for(const row of summary.rows){const month=row.date.slice(0,7);if(!months.has(month))months.set(month,{repair:0,diagnostic:0,recorded:0,estimated:0,missing:0});const value=months.get(month);if(row.hours===null)value.missing++;else{value[row.kind]+=row.hours;value.recorded++;if(row.estimated)value.estimated++}}
 const rounded=value=>(Math.round(value*100)/100).toLocaleString()
 return <section className="panel" aria-label="Volunteer hours report">
  <h2>Volunteer hours</h2>
  <p>DriveWise repair hours plus diagnostic appointment hours. These hours are separate from Program Metrics, Housing and Work Orders.</p>
  <fieldset className="repair-date-range"><legend>Date range</legend><div className="field-grid">
   <label>From<input type="date" required value={range.from} onChange={e=>onChange({...range,from:e.target.value})}/></label>
   <label>Through<input type="date" required value={range.through} onChange={e=>onChange({...range,through:e.target.value})}/></label>
   <button type="button" onClick={()=>onChange(volunteerYearRange())}>Current year</button>
  </div></fieldset>
  {!summary.valid?<p role="alert" className="error-message">Enter valid From and Through dates, with From on or before Through.</p>:<>
   <p><strong>{volunteerHoursLabel(summary)}</strong>{summary.recorded||summary.estimated?' volunteer hours':''} · {summary.recorded} actual entries · {summary.estimated} diagnostic appointments using the default · {summary.missing} repairs missing hours.</p>
   <p>Each dated diagnostic appointment uses {summary.defaultHours} hours from Setup unless different diagnostic hours are entered, including 0. Default-based hours are estimates; scheduled future appointments within this range are included. Changing the Setup default recalculates these estimates; entered diagnostic hours stay unchanged. Diagnostic hours use the appointment date.</p>
   <p>Repair hours use the completion date; older completed records and work in progress use the repair date. Repair hours exclude diagnostic time. Both range dates are included; missing repair hours are not treated as zero. Enter time through diagnostic results or the existing mechanic workflow; this report is read-only.</p>
   {summary.undated>0&&<p>{summary.undated} diagnostic or repair entries have no usable date and are excluded from date totals.</p>}
   <h3>Monthly totals</h3>
   {months.size?<div className="volunteer-hours-table"><table className="schedule-table"><thead><tr><th>Month</th><th>Diagnostic hours</th><th>Repair hours</th><th>Total hours</th><th>Default appointments</th><th>Missing repair hours</th></tr></thead><tbody>{[...months].map(([month,value])=><tr key={month}><td>{new Date(month+'-01T12:00:00Z').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})}</td><td>{rounded(value.diagnostic)}</td><td>{summary.rows.some(r=>r.date.startsWith(month)&&r.kind==='repair'&&r.hours!==null)?rounded(value.repair):value.missing?'Not recorded':'—'}</td><td>{value.recorded?rounded(value.repair+value.diagnostic):'Not recorded'}</td><td>{value.estimated}</td><td>{value.missing}</td></tr>)}</tbody></table></div>:<p>No diagnostic appointments or vehicle repairs in this date range.</p>}
   <h3>Entry details</h3>
   <div className="volunteer-hours-table"><table className="schedule-table"><thead><tr><th>Date</th><th>Owner / vehicle</th><th>Activity</th><th>Hours</th></tr></thead><tbody>{summary.rows.map(({repair,date,hours,kind,estimated})=><tr key={repair.id+'-'+kind}><td>{date}</td><td>{repair.ownerName||'Not recorded'}<br/>{[repair.year,repair.make,repair.model].filter(Boolean).join(' ')}</td><td>{kind==='diagnostic'?(estimated?'Diagnostics · Setup default':'Diagnostics · actual entered'):'Repair work'}</td><td>{hours===null?'Not recorded':hours.toLocaleString()}</td></tr>)}</tbody></table></div>
  </>}
 </section>
}
