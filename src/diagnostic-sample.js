// A sample contains only the displayed snapshot in the URL fragment, never a live grant.
// The fragment is not sent to Hosting or the diagnostic API.
export function parseDiagnosticSample(encoded){
 try{
  if(typeof encoded!=='string'||encoded.length>14000)return null
  const raw=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))))
  const limits={customer:150,vehicle:250,vin:30,mileage:30,details:6000},repair={}
  for(const [field,limit]of Object.entries(limits)){if(typeof raw[field]!=='string'||raw[field].length>limit)return null;repair[field]=raw[field]}
  if(!repair.customer||!repair.vehicle)return null
  return {repair}
 }catch{return null}
}
export function readDiagnosticSample(){
 const params=new URLSearchParams(window.location.hash.slice(1)),value=params.get('diagnostic-sample')
 if(value){const data=parseDiagnosticSample(value);if(data){sessionStorage.setItem('drivewise-diagnostic-sample',value);window.history.replaceState(null,'',window.location.pathname+'#diagnostic-sample')}return data||{error:true}}
 if(window.location.hash==='#diagnostic-sample')return parseDiagnosticSample(sessionStorage.getItem('drivewise-diagnostic-sample'))||{error:true}
 return null
}
