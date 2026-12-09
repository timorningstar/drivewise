import {volunteerHoursSummary,volunteerHoursLabel,volunteerYearRange} from './volunteer-hours'

export default function VolunteerHours({repairs,range,onChange}){
 const summary=volunteerHoursSummary(repairs,range)
 const months=new Map()
 for(const row of summary.rows){const month=row.date.slice(0,7);if(!months.has(month))months.set(month,{hours:0,recorded:0,missing:0});const value=months.get(month);if(row.hours===null)value.missing++;else{value.hours+=row.hours;value.recorded++}}
 return <section className="panel" aria-label="Volunteer hours report">
  <h2>Volunteer hours</h2>
  <p>DriveWise mechanic hours recorded on vehicle repairs, including work in progress. These hours are separate from Program Metrics, Housing and Work Orders.</p>
  <fieldset className="repair-date-range"><legend>Date range</legend><div className="field-grid">
   <label>From<input type="date" required value={range.from} onChange={e=>onChange({...range,from:e.target.value})}/></label>
   <label>Through<input type="date" required value={range.through} onChange={e=>onChange({...range,through:e.target.value})}/></label>
   <button type="button" onClick={()=>onChange(volunteerYearRange())}>Current year</button>
  </div></fieldset>
  {!summary.valid?<p role="alert" className="error-message">Enter valid From and Through dates, with From on or before Through.</p>:<>
   <p><strong>{volunteerHoursLabel(summary)}</strong>{summary.recorded?' volunteer hours':''} · {summary.recorded} repairs with hours recorded · {summary.missing} repairs missing hours.</p>
   <p>Completed work uses the completion date; older completed records and work in progress use the repair date. Both range dates are included. Missing hours are not treated as zero. Enter hours through the existing mechanic workflow; this report is read-only.</p>
   {summary.undated>0&&<p>{summary.undated} vehicle repair records have no usable date and are excluded from date totals.</p>}
   <h3>Monthly totals</h3>
   {months.size?<div className="volunteer-hours-table"><table className="schedule-table"><thead><tr><th>Month</th><th>Hours</th><th>Repairs with hours</th><th>Missing hours</th></tr></thead><tbody>{[...months].map(([month,value])=><tr key={month}><td>{new Date(month+'-01T12:00:00Z').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})}</td><td>{value.recorded?(Math.round(value.hours*100)/100).toLocaleString():'Not recorded'}</td><td>{value.recorded}</td><td>{value.missing}</td></tr>)}</tbody></table></div>:<p>No vehicle repairs in this date range.</p>}
   <h3>Repair details</h3>
   <div className="volunteer-hours-table"><table className="schedule-table"><thead><tr><th>Date</th><th>Owner / vehicle</th><th>Status</th><th>Hours</th></tr></thead><tbody>{summary.rows.map(({repair,date,hours,completed})=><tr key={repair.id}><td>{date}</td><td>{repair.ownerName||'Not recorded'}<br/>{[repair.year,repair.make,repair.model].filter(Boolean).join(' ')}</td><td>{completed?'Completed':'In progress'}</td><td>{hours===null?'Not recorded':hours.toLocaleString()}</td></tr>)}</tbody></table></div>
  </>}
 </section>
}
