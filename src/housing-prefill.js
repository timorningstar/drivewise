// Only an editable name and vehicle service description may arrive from Housing.
// Fragment values are not sent to Hosting; the application clears them on load.
export function readHousingPrefill(hash){
 if(typeof hash!=='string'||hash.length>16000||!hash.startsWith('#apply&'))return {};
 try{
  const raw=new URLSearchParams(hash.slice(1)).get('housing');if(!raw||raw.length>8000)return {};
  const value=JSON.parse(raw);if(!value||Array.isArray(value)||typeof value!=='object')return {};
  return Object.fromEntries([['firstName',74],['lastName',75],['neededRepairs',2000]].filter(([key])=>typeof value[key]==='string').map(([key,max])=>[key,value[key].trim().slice(0,max)]));
 }catch{return {};}
}
