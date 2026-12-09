const fail=message=>{throw Object.assign(Error(message),{statusCode:400});};
function diagnosticHours(value,{optional=false}={}){
 if(optional&&(value===null||value===undefined||String(value).trim()===''))return null;
 const text=String(value??'').trim();
 if(!/^\d{1,2}(\.\d{1,2})?$/.test(text)||Number(text)>24)fail('Enter diagnostic hours from 0 to 24, with up to two decimal places.');
 return Number(text);
}
function diagnosticHoursPatch(repair,input,by,at){
 if(!Object.hasOwn(input,'diagnosticHours'))return {};
 const value=diagnosticHours(input.diagnosticHours,{optional:true}),previous=repair.diagnosticHours??null;
 return {diagnosticHours:value,...(value!==previous?{diagnosticHoursHistory:[...(repair.diagnosticHoursHistory||[]),{from:previous,to:value,by,at,date:repair.diagnostic?.date||''}]}:{})};
}
module.exports={diagnosticHours,diagnosticHoursPatch};
