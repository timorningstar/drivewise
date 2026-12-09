const {diagnosticHours,diagnosticHoursPatch}=require('./diagnostic-hours');
const d=require('./intake-domain');
const {randomUUID}=require('node:crypto');
const {diagnosticForm,parseDiagnosticPdf,pdfBytes}=require('./diagnostic-pdf');
const origin='https://drivewise.web.app';
function diagnosticValues(input){
 const name=d.clean(input.name,151),notes=d.clean(input.notes,6001),partsOrdered=d.clean(input.partsOrdered,6001),noParts=input.noParts===true;
 if(!name||name.length>150)d.fail('Enter the name of the person completing diagnostics.');
 if(!notes||notes.length>6000)d.fail('Enter diagnostic findings, up to 6,000 characters.');
 if(partsOrdered.length>6000||(!noParts&&!partsOrdered))d.fail('List the parts ordered or needed, or confirm no parts are needed.');
 return {name,notes,partsOrdered,noParts,...(Object.hasOwn(input,'diagnosticHours')?{diagnosticHours:diagnosticHours(input.diagnosticHours,{optional:true})}:{})};
}
const available=r=>r&&r.recordType!=='shopSupply'&&!r.historicalComplete&&r.eligibility?.decision==='eligible'&&r.diagnostic&&['diagnostic_scheduled','awaiting_repair'].includes(r.workflowStatus);
const appointment=r=>JSON.stringify(r.diagnostic);
function diagnosticService({db,stateRef,saveFile,removeFile,now=Date.now}){
 const links=db.collection('drivewiseDiagnosticLinks'),deliveries=db.collection('drivewiseDiagnosticDeliveries'),work=db.collection('drivewiseDiagnosticWork'),previews=db.collection('drivewiseDiagnosticPreviews');
 const readRepair=async id=>(await stateRef().get()).data()?.state?.repairs.find(r=>r.id===id);
 async function access(token){
  if(!/^[a-f0-9]{64}$/.test(token||''))d.fail('This diagnostic link is invalid or expired.',410);
  const key=d.hash(token),link=(await links.doc(key).get()).data();
  if(!link||link.expiresAt<=now())d.fail('This diagnostic link has expired. Ask DTM for a new link.',410);
  const [repair,saved]=await Promise.all([readRepair(link.repairId),work.doc(link.repairId).get()]);
  if(saved.data()?.grant===key)d.fail('Diagnostic results have already been submitted. Staff can make corrections in DriveWise.',410);
  if(!available(repair))d.fail('This request is no longer accepting diagnostic responses. Contact DTM.',410);
  if(repair.revision!==link.revision||appointment(repair)!==link.appointment)d.fail('This request changed after the link was created. Ask DTM for a current diagnostic link.',409);
  return {key,link,repair};
 }
 async function issue(id,deliveryId){
  const token=d.newToken(),key=d.hash(token),expiresAt=now()+30*86400000;
  return db.runTransaction(async tx=>{
   const snap=await tx.get(stateRef()),r=snap.data()?.state?.repairs.find(r=>r.id===id);if(!available(r))d.fail('Only eligible scheduled requests awaiting a mechanic can receive diagnostic links.',409);
   const cache=deliveryId?deliveries.doc(d.hash(deliveryId+':'+id+':'+r.revision)):null;
   const old=cache?(await tx.get(cache)).data():null;if(old&&old.expiresAt>now())return old;
   const result={url:origin+'/#diagnostic='+token,key,expiresAt,repairId:id,revision:r.revision};
   tx.create(links.doc(key),{repairId:id,revision:r.revision,appointment:appointment(r),expiresAt,createdAt:new Date(now()).toISOString()});if(cache)tx.set(cache,result);return result;
  });
 }
 const publicRepair=r=>({id:r.id,customer:r.ownerName,vehicle:[r.year,r.make,r.model].filter(Boolean).join(' '),vin:r.vin||'',mileage:r.mileage??'',phone:r.phone||'',appointment:r.diagnostic,details:r.neededRepairs});
 return {
  issue,
  async view(token){const {repair,link}=await access(token);return {repair:publicRepair(repair),revision:repair.revision,expiresAt:link.expiresAt};},
  async pdf(token){const grant=await access(token);return diagnosticForm(grant.repair,{url:origin+'/#diagnostic='+token,key:grant.key});},
  async emailForm(repair,deliveryId){const grant=await issue(repair.id,deliveryId),r=await readRepair(repair.id);return {...grant,bytes:await diagnosticForm(r,{url:grant.url,key:grant.key})};},
  async preview(token,input){
   const grant=await access(token),bytes=pdfBytes(input.data),parsed=await parseDiagnosticPdf(bytes);
   if(parsed.requestId!==grant.repair.id||parsed.grant!==grant.key)d.fail('This PDF belongs to a different request or link. Download this request’s PDF and try again.');
   const values=diagnosticValues(parsed),id=d.newToken();
   // Retain validated fields briefly, never the uploaded PDF's executable content.
   await previews.doc(d.hash(id)).set({grant:grant.key,repairId:grant.repair.id,revision:grant.repair.revision,values,sourceHash:d.hash(bytes),expiresAt:now()+20*60000});
   return {previewId:id,values};
  },
  async submit(token,input){
   d.operation(input.operationId);
   if(!/^[a-f0-9]{64}$/.test(token||''))d.fail('This diagnostic link is invalid or expired.',410);
   const key=d.hash(token),oldLink=(await links.doc(key).get()).data(),previous=oldLink?(await work.doc(oldLink.repairId).get()).data():null;
   if(!oldLink||oldLink.expiresAt<=now())d.fail('This diagnostic link is invalid or expired.',410);
   if(previous?.operationId===input.operationId&&previous.grant===key)return {ok:true,submitted:true};
   const grant=await access(token);if(input.revision!==grant.repair.revision)d.fail('The diagnostic form changed. Refresh before submitting.',409);
   let values,source='online',sourceHash='';
   if(input.previewId){if(!/^[a-f0-9]{64}$/.test(input.previewId))d.fail('Upload and review the PDF again.');const staged=(await previews.doc(d.hash(input.previewId)).get()).data();if(!staged||staged.expiresAt<=now()||staged.grant!==key||staged.revision!==grant.repair.revision)d.fail('The PDF preview expired or changed. Upload the saved PDF again.',409);values=diagnosticValues(staged.values);source='fillable-pdf';sourceHash=staged.sourceHash;}
   else values=diagnosticValues(input);
   if(input.confirmed!==true)d.fail('Review the diagnostic responses and confirm before submitting.');
   const bytes=await diagnosticForm(grant.repair,{values}),file=await saveFile(grant.repair.id,{id:randomUUID(),bytes,type:'application/pdf',name:'Completed diagnostic results.pdf'});
   let committed=false,keepFile=false;
   try{
    keepFile=await db.runTransaction(async tx=>{
     const [snap,currentLink,workSnap]=await Promise.all([tx.get(stateRef()),tx.get(links.doc(key)),tx.get(work.doc(grant.repair.id))]);
     const state=snap.data()?.state,r=state?.repairs.find(r=>r.id===grant.repair.id),link=currentLink.data(),old=workSnap.data();
     if(old?.operationId===input.operationId&&old.grant===key)return false;
     if(!link||link.expiresAt<=now()||!available(r))d.fail('This request is no longer accepting diagnostic responses.',410);
     if(r.revision!==link.revision||r.revision!==input.revision||appointment(r)!==link.appointment)d.fail('Staff changed this request. Ask for a current diagnostic link before submitting.',409);
     const next=d.audit({...r,...diagnosticHoursPatch(r,values,values.name,new Date(now()).toISOString()),diagnosticNotes:values.notes,partsOrdered:values.noParts?'No parts needed'+(values.partsOrdered?' - '+values.partsOrdered:''):values.partsOrdered,diagnosticPerson:values.name,...(r.diagnosticSubmission?{diagnosticSubmissionHistory:[...(r.diagnosticSubmissionHistory||[]),r.diagnosticSubmission]}:{}),diagnosticSubmission:{at:new Date(now()).toISOString(),by:values.name,source,file,sourceHash,...(values.diagnosticHours!==undefined?{diagnosticHours:values.diagnosticHours}:{})},workflowStatus:'awaiting_repair'},'Diagnostic results submitted',values.name,source==='fillable-pdf'?'Confirmed results from saved fillable PDF':'Confirmed results entered through diagnostic link');
     state.repairs=state.repairs.map(row=>row.id===r.id?next:row);tx.set(stateRef(),{state,updatedAt:new Date()},{merge:true});tx.set(work.doc(r.id),{operationId:input.operationId,grant:key,submittedAt:new Date(now()).toISOString(),source,file});return true;
    });committed=true;
   }catch(error){
    // A lost transaction acknowledgement must not delete a committed diagnostic PDF.
    const check=(await work.doc(grant.repair.id).get()).data();if(check?.operationId===input.operationId&&check.grant===key){committed=true;keepFile=check.file?.storagePath===file.storagePath;}
    if(!committed){await removeFile(file).catch(()=>{});throw error;}
   }
   if(committed&&!keepFile)await removeFile(file).catch(()=>{});
   return {ok:true,submitted:true};
  }
 };
}
module.exports={diagnosticService,diagnosticValues,available};
