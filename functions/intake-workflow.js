const {diagnosticHoursPatch}=require('./diagnostic-hours');
const {applicationInput,applicationEmailLines}=require('./application-intake');
const {diagnosticBookingClosed}=require('./diagnostic-cutoff');
const PDFDocument=require('pdfkit');
const d=require('./intake-domain');
const {summarize,changeAccount}=require('./customer-account');
const origin='https://drivewise.web.app';
const decisionMessages={
 eligible:'Your DriveWise repair request is eligible for a diagnostic appointment. Our staff will contact you to arrange a time. This does not confirm an appointment or authorize repair work.',
 not_eligible:'Thank you for contacting Downtown Ministries DriveWise. After reviewing your application, we are unable to approve your repair request at this time. If you have questions, please contact our DriveWise team.'
};
const validEmail=value=>typeof value==='string'&&value.length<=254&&/^\S+@[^\s@]+\.[^\s@]+$/.test(value);
function customerMessage(input,decision){const value=input===undefined?decisionMessages[decision]:d.clean(input,6000);if(!value)d.fail('Enter the message to send to the customer.');return value;}

const {defaults,readSettings,validateSettings}=require('./notification-settings');
async function diagnosticPdf(repairs){return new Promise((resolve,reject)=>{const pdf=new PDFDocument({size:'LETTER',margin:42}),parts=[];pdf.on('data',part=>parts.push(part));pdf.on('end',()=>resolve(Buffer.concat(parts)));pdf.on('error',reject);repairs.forEach((r,index)=>{if(index)pdf.addPage();pdf.fontSize(19).text('DTM DriveWise — Diagnostic Form');pdf.moveDown();for(const [label,value] of [['Customer',r.ownerName],['Email',r.email],['Phone',r.phone],['Vehicle',[r.year,r.make,r.model].join(' ')],['VIN #',r.vin],['Mileage',r.mileage===undefined||r.mileage===null?'':String(r.mileage)],['DTM class attendance',r.classAttendance],['Diagnostic appointment',r.diagnostic?`${r.diagnostic.date} at ${r.diagnostic.time} (Indiana time)`:'Not scheduled'],['Repair requested',r.neededRepairs]]){pdf.font('Helvetica-Bold').text(label);pdf.font('Helvetica').text(value||'');pdf.moveDown(.5);}for(const title of ['Diagnostic notes','Parts ordered']){pdf.moveDown(.5);pdf.font('Helvetica-Bold').text(title);for(let n=0;n<5;n++){pdf.moveDown(1.8);pdf.moveTo(42,pdf.y).lineTo(570,pdf.y).strokeColor('#aaaaaa').stroke();}}});pdf.end();});}
function workflowService({db,stateRef,workCollection,links,diagnostics,fetcher=fetch,now=()=>new Date()}){
 const configRef=db.collection('drivewiseSettings').doc('workflow'),outbox=db.collection('drivewiseWorkflowNotifications');
 const timestamp=()=>new Date().toISOString();
 async function deliver(content){const endpoint='https://dtmapp.web.app/api/dtm-access/drivewise/mail';const identity=await fetcher('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience='+encodeURIComponent(endpoint)+'&format=full',{headers:{'Metadata-Flavor':'Google'},signal:AbortSignal.timeout(10000)});if(!identity.ok)throw Error('Identity unavailable');const result=await fetcher(endpoint,{method:'POST',headers:{Authorization:'Bearer '+await identity.text(),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({...content,id:"live-"+content.id}),signal:AbortSignal.timeout(60000)});if(!result.ok)throw Error('Sender unavailable');}
 async function config(){return readSettings((await configRef.get()).data());}
 function mail(tx,id,kind,repair,recipient,extra={}){tx.set(outbox.doc(id),{id,kind,repair,recipients:Array.isArray(recipient)?recipient:[recipient],createdAt:timestamp(),sentAt:null,attempts:0,...extra});}
 async function mutate(id,input,actor,change){d.operation(input.operationId);return db.runTransaction(async tx=>{const ref=stateRef(),snap=await tx.get(ref),state=snap.data()?.state;if(!state)d.fail('DriveWise is initializing. Refresh once.',503);const repair=state.repairs.find(r=>r.id===id);if(!repair)d.fail('Repair not found.',404);if((repair.workflowOperations||[]).includes(input.operationId))return repair;if(input.revision!==repair.revision)d.fail('This repair changed. Refresh before saving.',409);const next=await change(tx,repair,state);next.workflowOperations=[...(repair.workflowOperations||[]),input.operationId].slice(-250);state.repairs=state.repairs.map(r=>r.id===id?next:r);tx.set(ref,{state,updatedAt:new Date()},{merge:true});return next;});}
 return {
  config,
  async settings(input,actor){return db.runTransaction(async tx=>{const previous=readSettings((await tx.get(configRef)).data());const next=validateSettings(input,previous);tx.set(configRef,{...next,setupVersion:3,updatedBy:actor,updatedAt:timestamp()});return next;});},
  async snapshot(){const [settings,pending]=await Promise.all([config(),outbox.where('sentAt','==',null).limit(100).get()]);return {...settings,pending:pending.size,decisionMessages};},
  async submitApplication(input,actor){
   const {core,answers}=applicationInput(input),id=d.operation(input.operationId),settings=await config();
   const prepared=await db.runTransaction(async tx=>{
    const ref=stateRef(),eventRef=outbox.doc('pending-'+id),[snap,eventSnap]=await Promise.all([tx.get(ref),tx.get(eventRef)]);
    const state=snap.data()?.state;if(!state)d.fail('DriveWise is initializing. Refresh once.',503);
    let repair=state.repairs.find(r=>r.id===id),event=eventSnap.data();
    if(repair&&event?.sentAt)return {repair,sent:true};
    if(repair){
     if(!event?.emailOnlyPending)d.fail('This application has already been processed.',409);
     const changed=Object.keys(core).some(k=>core[k]!==repair[k]);
     if(changed){if(repair.workflowStatus!=='pending'||repair.eligibility)d.fail('Staff has started reviewing this request. Contact the Car Repair Requests team to correct its details.',409);repair=d.audit({...repair,...core},'Application details updated',actor,'Corrected before application email delivery');state.repairs=state.repairs.map(r=>r.id===id?repair:r);tx.set(ref,{state,updatedAt:new Date()},{merge:true});tx.update(eventRef,{repair});}
    }else{
     repair=d.audit({id,...core,recordType:'vehicle',repairDate:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Indiana/Indianapolis'}).format(new Date()),createdAt:timestamp(),workflowStatus:'pending',invoices:[],notes:'',workflowOperations:[id]},'Application received',actor,'Pending staff review');
     state.repairs=[repair,...state.repairs];tx.set(ref,{state,updatedAt:new Date()},{merge:true});
     event={id:'pending-'+id,kind:'pending',repair,recipients:settings.carRepairRequestEmails,createdAt:timestamp(),sentAt:null,attempts:0,emailOnlyPending:true};tx.create(eventRef,event);
    }
    return {repair,event:{...event,repair}};
   });
   if(prepared.sent)return prepared.repair;
   const content=await message(prepared.event);content.text+='\n\nAPPLICATION ANSWERS\n\n'+applicationEmailLines(answers);
   try{await deliver(content);await outbox.doc('pending-'+id).update({sentAt:timestamp(),emailOnlyPending:false,lastError:''});}
   catch{d.fail('Your request is saved, but its email could not be sent. Keep this page open and press Submit again. Your additional answers are not stored in the app.',503);}
   return prepared.repair;
  },
  async create(input,actor){const values=d.fields(input),id=d.operation(input.operationId),settings=await config();return db.runTransaction(async tx=>{const ref=stateRef(),snap=await tx.get(ref),state=snap.data()?.state;if(!state)d.fail('Test app is initializing. Refresh once.',503);const previous=state.repairs.find(r=>r.id===id);if(previous)return previous;const repair=d.audit({id,...values,recordType:'vehicle',repairDate:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Indiana/Indianapolis'}).format(new Date()),createdAt:timestamp(),workflowStatus:'pending',invoices:[],notes:'',workflowOperations:[id]},'Application received',actor,'Pending staff review');state.repairs=[repair,...state.repairs];tx.set(ref,{state,updatedAt:new Date()},{merge:true});mail(tx,'pending-'+id,'pending',repair,settings.carRepairRequestEmails);return repair;});},
  async edit(id,input,actor){const values=d.fields(input);return mutate(id,input,actor,async(_tx,r)=>d.audit({...r,...values},'Customer details updated',actor,'Contact, vehicle, class and repair details reviewed'));},
  async review(id,input,actor){
   if(!['eligible','not_eligible'].includes(input.decision))d.fail('Choose the staff eligibility decision.');
   const notes=d.clean(input.notes,3000);if(input.decision==='not_eligible'&&!notes)d.fail('Enter a reason for the eligibility decision.');
   const settings=await config();const notify=input.notifyCustomer===true;
   const body=notify?customerMessage(input.customerMessage,input.decision):'';
   return mutate(id,input,actor,async(tx,r)=>{
    const advanced=['live','complete'].includes(r.workflowStatus);if(advanced&&input.decision!=='eligible')d.fail('A live or completed repair cannot be denied here. Correct its existing eligible review without changing the decision.',409);
    if(notify&&!validEmail(r.email))d.fail('Save a valid customer email address first, or uncheck the email option.');
    const eligibility={decision:input.decision,notes,reviewedBy:actor,reviewedAt:timestamp(),reviewId:input.operationId};
    const reconsidering=r.eligibility?.decision==='not_eligible'&&input.decision==='eligible';
    const cancelDiagnostic=input.decision==='not_eligible'||reconsidering;
    let next=d.audit({...r,eligibility,
      eligibilityHistory:[...(r.eligibilityHistory||[]),{...eligibility,previousDecision:r.eligibility?.decision||null,previousDiagnostic:r.diagnostic||null}],
      ...(cancelDiagnostic?{diagnostic:null}:{}),
      workflowStatus:advanced||(r.workflowStatus==='awaiting_repair'&&input.decision==='eligible')?r.workflowStatus:input.decision==='not_eligible'?'not_eligible':!cancelDiagnostic&&r.diagnostic?'diagnostic_scheduled':'pending'
    },'Staff eligibility review',actor,`${input.decision==='eligible'?'Eligible':'Not eligible'}${notes?': '+notes:''}`);
    if(notify){const eventId='decision-'+input.operationId;mail(tx,eventId,'decision',next,r.email,{decision:input.decision,customerMessage:body,contactEmail:settings.contactEmail});next={...next,decisionEmail:{eventId,decision:input.decision,to:r.email,queuedAt:timestamp(),by:actor}};}
    return next;
   });
  },
  async decisionEmail(id,input,actor){
   const settings=await config();
   return mutate(id,input,actor,async(tx,r)=>{
    const decision=r.eligibility?.decision;if(!['eligible','not_eligible'].includes(decision))d.fail('Save an eligibility decision before emailing the customer.');
    if(!validEmail(r.email))d.fail('No valid customer email is saved. Add one under Customer and vehicle details first.');
    const body=customerMessage(input.customerMessage,decision),eventId='decision-'+input.operationId;
    mail(tx,eventId,'decision',r,r.email,{decision,customerMessage:body,contactEmail:settings.contactEmail});
    return d.audit({...r,decisionEmail:{eventId,decision,to:r.email,queuedAt:timestamp(),by:actor}},'Customer decision email queued',actor,'Current eligibility decision emailed to customer');
   });
  },

  async schedule(id,input,actor){return mutate(id,input,actor,async(tx,r,state)=>{const settings=readSettings((await tx.get(configRef)).data());const slot=d.appointment(input,settings);const changed=!r.diagnostic||r.diagnostic.date!==slot.date||r.diagnostic.time!==slot.time;if(changed&&(diagnosticBookingClosed(slot.date,now())||(r.diagnostic&&diagnosticBookingClosed(r.diagnostic.date,now()))))d.fail("Diagnostic booking closes Friday at 4:00 PM Indiana time. This appointment list is locked; choose a later diagnostic date for new bookings.",409);if(state.repairs.some(other=>other.id!==id&&other.diagnostic?.date===slot.date&&other.diagnostic?.time===slot.time&&!['not_eligible','cancelled'].includes(other.workflowStatus)&&other.eligibility?.decision!=='not_eligible'))d.fail('This diagnostic appointment is already booked. Refresh and choose another available time.',409);if(r.eligibility?.decision!=='eligible')d.fail('Staff must confirm customer eligibility before scheduling diagnostics.',409);return d.audit({...r,diagnostic:slot,...(changed?diagnosticHoursPatch(r,{diagnosticHours:null},actor,timestamp()):{}),workflowStatus:['live','complete','awaiting_repair'].includes(r.workflowStatus)?r.workflowStatus:'diagnostic_scheduled'},'Diagnostic scheduled',actor,`${slot.date} ${slot.time} Indiana time — arranged offline by staff`);});},
  async diagnostic(id,input,actor){const notes=d.clean(input.notes,6000),parts=d.clean(input.partsOrdered,6000);if(!notes)d.fail('Enter the diagnostic notes.');return mutate(id,input,actor,async(_tx,r)=>{if(r.eligibility?.decision!=='eligible'||!r.diagnostic)d.fail('Complete staff eligibility review and schedule diagnostics first.',409);return d.audit({...r,diagnosticNotes:notes,partsOrdered:parts,...diagnosticHoursPatch(r,input,actor,timestamp()),workflowStatus:['live','complete'].includes(r.workflowStatus)?r.workflowStatus:'awaiting_repair'},'Diagnostic results entered',actor,notes);});},
  async activate(id,input,actor){const settings=await config(),mechanic=settings.mechanics.find(m=>m.id===input.mechanicId&&m.active);if(!mechanic)d.fail('Choose an active mechanic.');const token=d.newToken(),key=d.hash(token),expiresAt=Date.now()+30*86400000;return mutate(id,input,actor,async(tx,r)=>{if(r.eligibility?.decision!=='eligible'||!r.diagnostic||!r.diagnosticNotes)d.fail('Complete eligibility review, diagnostic scheduling and diagnostic results before making a repair live.',409);const [account,work]=await Promise.all([tx.get(db.collection('drivewiseCustomerAccounts').doc(id)),tx.get(workCollection.doc(id))]);if(!Number.isSafeInteger(account.data()?.chargeCents))d.fail('Enter the agreed total charge before making this work order live. Payment receipt is not required.');if(work.data()?.completedAt)d.fail('This repair is already complete. Create a new application for additional repair work.');const next=d.audit({...r,assignedMechanic:mechanic,workflowStatus:'live'},'Work order live',actor,`Assigned to ${mechanic.name}`);tx.create(links.doc(key),{repairId:id,expiresAt,createdAt:timestamp(),createdBy:actor});tx.set(workCollection.doc(id),{...(work.data()||{}),linkHash:key,sharedAt:timestamp()});mail(tx,'assignment-'+input.operationId,'assignment',next,mechanic.email,{mechanicUrl:origin+'/#mechanic='+token,expiresAt,replyTo:settings.carRepairRequestEmails});return next;});},
  async completeDiagnostic(id,input,actor){
   const approxHours=d.hours(input.approxHours),name=d.clean(input.name,150),note=d.clean(input.note,6000);
   if(!name)d.fail('Enter the name of the person who did the repair.');const settings=await config();
   return mutate(id,input,actor,async(tx,r)=>{
    if(r.eligibility?.decision!=='eligible'||!r.diagnostic)d.fail('Complete staff eligibility review and diagnostic scheduling first.',409);
    const workRef=workCollection.doc(id),accountRef=db.collection('drivewiseCustomerAccounts').doc(id);
    const [work,account]=await Promise.all([tx.get(workRef),tx.get(accountRef)]);
    if(work.data()?.completedAt)d.fail('This repair is already complete.');
    let ledger=account.data();
    if(input.chargeAmount!==undefined)ledger=changeAccount(ledger,{action:'charge',amount:input.chargeAmount},actor,'').account;
    if(!Number.isSafeInteger(ledger?.chargeCents))d.fail('Enter the agreed charge, or explicitly choose no charge.');
    const payer=d.clean(input.payer||(ledger.chargeCents===0?r.payer||r.ownerName:''),150);
    if(!payer&&input.chargeAmount!==undefined)d.fail('Enter who pays for this repair.');
    const nextWork={...(work.data()||{}),completedAt:timestamp(),mechanicName:name,approxHours,linkHash:null,notes:[...(work.data()?.notes||[]),...(note?[{body:note,author:name,at:timestamp()}]:[])]};
    ledger=summarize(ledger,nextWork.completedAt);tx.set(workRef,nextWork);tx.set(accountRef,ledger);
    const event={id:'completion-'+id,kind:'completion',repairId:id,createdAt:timestamp(),workSnapshot:nextWork,accountSnapshot:ledger,recipients:settings.carRepairRequestEmails,sentAt:null,attempts:0};
    tx.create(db.collection('drivewiseNotifications').doc(event.id),event);
    return d.audit({...r,...diagnosticHoursPatch(r,input,actor,timestamp()),payer:payer||r.payer||r.ownerName,diagnosticNotes:input.notes===undefined?(r.diagnosticNotes||''):d.clean(input.notes,6000),partsOrdered:input.partsOrdered===undefined?(r.partsOrdered||''):d.clean(input.partsOrdered,6000),workflowStatus:'complete'},'Completed at diagnostics',actor,`${name}; payer: ${payer||r.payer||r.ownerName}; charge: $${(ledger.chargeCents/100).toFixed(2)}${note?'; '+note:''}`);
   });
  },

  async digest(dateValue){const settings=await config();const target=dateValue?d.date(dateValue):d.nextDiagnosticDay(settings.diagnosticDay);const state=(await stateRef().get()).data()?.state;const rows=(state?.repairs||[]).filter(r=>r.diagnostic?.date===target&&!['complete','cancelled','not_eligible'].includes(r.workflowStatus)).sort((a,b)=>a.diagnostic.time.localeCompare(b.diagnostic.time));if(!rows.length)return {queued:false,count:0,date:target};const deliveryMode=dateValue?'manual':'scheduled';const id='diagnostics-'+deliveryMode+'-'+target;const queued=await db.runTransaction(async tx=>{const old=await tx.get(outbox.doc(id));const legacy=deliveryMode==='manual'?await tx.get(outbox.doc('diagnostics-'+target)):null;if(old.exists||legacy?.exists)return false;tx.create(outbox.doc(id),{id,kind:'digest',deliveryMode,repairs:rows,date:target,recipients:[settings.diagnosticEmail],returnEmail:settings.contactEmail,createdAt:timestamp(),sentAt:null,attempts:0});return true;});return {queued,count:rows.length,date:target,deliveryMode};},
  async flush(limit=5){const pending=await outbox.where('sentAt','==',null).limit(100).get();let sent=0,attempted=0;for(const row of pending.docs){if(attempted>=limit)break;const event=await db.runTransaction(async tx=>{const latest=await tx.get(row.ref),value=latest.data();if(!value||value.emailOnlyPending||value.sentAt||(value.leaseUntil||0)>Date.now()||(value.nextAttempt||0)>Date.now())return null;tx.update(row.ref,{leaseUntil:Date.now()+180000,attempts:(value.attempts||0)+1});return value;});if(!event)continue;attempted++;try{
       if(event.kind==='decision'){
        const current=(await stateRef().get()).data()?.state?.repairs.find(r=>r.id===event.repair.id);
        if(!current||current.eligibility?.decision!==event.decision||current.eligibility?.reviewId!==event.repair.eligibility?.reviewId||current.decisionEmail?.eventId!==event.id){await row.ref.update({sentAt:timestamp(),cancelledAt:timestamp(),deliveryStatus:'superseded-not-sent',leaseUntil:0,lastError:''});continue;}
       }
       if(event.kind==='digest'){
        const current=(await stateRef().get()).data()?.state?.repairs||[];
        event.repairs=event.repairs.map(saved=>current.find(r=>r.id===saved.id&&r.diagnostic?.date===event.date&&!['not_eligible','complete','cancelled'].includes(r.workflowStatus)&&r.eligibility?.decision==='eligible')).filter(Boolean).sort((a,b)=>a.diagnostic.time.localeCompare(b.diagnostic.time));
        if(!event.repairs.length){await row.ref.update({sentAt:timestamp(),cancelledAt:timestamp(),deliveryStatus:'cancelled-no-appointments',leaseUntil:0,lastError:''});continue;}
        if(diagnostics){event.diagnosticForms=true;for(const repair of event.repairs){if(repair.workflowStatus==='diagnostic_scheduled'&&!repair.diagnosticNotes){const form=await diagnostics.emailForm(repair,event.id);repair.diagnosticUrl=form.url;repair.diagnosticPdf=form.bytes.toString('base64');}}}
       }
       if(event.kind==='assignment'&&!event.replyTo)event.replyTo=(await config()).carRepairRequestEmails;const content=await message(event);if(content.attachments.length>10){for(let i=0;i<content.attachments.length;i+=10)await deliver({...content,id:content.id+'-part-'+(Math.floor(i/10)+1),attachments:content.attachments.slice(i,i+10)});}else await deliver(content);await row.ref.update({sentAt:timestamp(),leaseUntil:0,lastError:''});sent++;}catch{await row.ref.update({leaseUntil:0,nextAttempt:Date.now()+900000,lastError:'Pending delivery; automatic retry.'});}}return {sent,attempted};},
  async pdf(id){const repair=(await stateRef().get()).data()?.state?.repairs.find(r=>r.id===id);if(!repair)d.fail('Repair not found.',404);if(repair.workflowStatus==='not_eligible'||repair.eligibility?.decision==='not_eligible')d.fail('A diagnostic PDF is not available for a denied request.',409);return diagnosticPdf([repair]);}
 };
}
async function message(event){const r=event.repair||{};let title,text,attachments=[];if(event.kind==='decision'){title=event.decision==='not_eligible'?'repair request decision':'repair request eligibility update';text=[`Hello ${r.ownerName||''},`,'',event.customerMessage,'',`Questions? Contact ${event.contactEmail||defaults.contactEmail}.`,'Downtown Ministries DriveWise'].join('\n');}else if(event.kind==='digest'){const date=new Date(d.date(event.date)+'T12:00:00Z');const weekday=new Intl.DateTimeFormat('en-US',{weekday:'long',timeZone:'UTC'}).format(date);title='DTM Car Diagnostic '+weekday;text=[new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'}).format(date),'',...event.repairs.flatMap(r=>[`${r.ownerName} — ${new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',timeZone:'UTC'}).format(new Date('2000-01-01T'+r.diagnostic.time+':00Z'))}`,...(r.diagnosticUrl?[`Enter diagnostic results (no sign-in required): ${r.diagnosticUrl}`,'Or fill the attached PDF, save it, and upload it through this same link.','Link closes after submission or 30 days.','']:event.diagnosticForms?['Diagnostic results already recorded; contact staff for corrections.','']:[])]),'','All appointment times are Indiana local time.'].join('\n');attachments=event.diagnosticForms?event.repairs.filter(r=>r.diagnosticPdf).map((r,i)=>({name:'DTM-diagnostic-'+event.date+'-'+String(r.ownerName||'customer').replace(/[^a-zA-Z0-9 -]/g,'').slice(0,60)+'-'+(i+1)+'.pdf',contentType:'application/pdf',contentBytes:r.diagnosticPdf})):[{name:'DTM-diagnostics-'+event.date+'.pdf',contentType:'application/pdf',contentBytes:(await diagnosticPdf(event.repairs)).toString('base64')}];}else{title=event.kind==='assignment'?'mechanic repair assignment':event.kind==='pending'?'PENDING request - staff eligibility review needed':'customer application copy';text=[...(event.kind==='pending'||event.kind==='application'?['Status: PENDING - awaiting staff eligibility review.','This is not a live repair work order. No mechanic has been assigned.','Next steps for staff:','1. Review customer eligibility.','2. Contact the customer offline to arrange a diagnostic appointment.','3. Enter the agreed diagnostic date and time in the app, using the schedule configured in Setup.','']:[]),`Customer: ${r.ownerName}`,`Email: ${r.email}`,`Phone: ${r.phone}`,`Vehicle: ${r.year} ${r.make} ${r.model}`,...(r.vin?[`VIN #: ${r.vin}`]:[]),...(r.mileage!==undefined&&r.mileage!==null?[`Mileage: ${r.mileage}`]:[]),...(event.kind==='assignment'?[]:[`DTM class attendance: ${r.classAttendance}`]),`Repair need: ${r.neededRepairs}`,...(event.mechanicUrl?['',`Mechanic work order: ${event.mechanicUrl}`,'No login required. Link expires after 30 days or immediately when repair is marked complete.']:[]),...(event.kind==='assignment'?[]:[`Review this pending request (DTM sign-in required): ${origin}/?application=${encodeURIComponent(r.id)}#dtm-hub`])].join('\n');}return {id:event.id,subject:(event.kind==='digest'?title:'DTM DriveWise — '+title).slice(0,200),text,recipients:event.recipients,...(event.kind==='assignment'&&event.replyTo?{replyTo:event.replyTo}:{}),attachments};}
module.exports={workflowService,diagnosticPdf,message,defaults,decisionMessages};
