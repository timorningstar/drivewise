const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {PDFDocument}=require('pdf-lib');
const {diagnosticService}=require('./diagnostics');
const {parseDiagnosticPdf}=require('./diagnostic-pdf');
const {message}=require('./intake-workflow');
function fixture(options={}){
 const repair={id:'sample-request',recordType:'vehicle',ownerName:'Sample Customer',year:'2015',make:'Example',model:'Van',vin:'SAMPLE123',mileage:123000,phone:'555-0100',email:'sample@example.test',neededRepairs:'Brake noise',revision:3,eligibility:{decision:'eligible'},diagnostic:{date:'2026-12-14',time:'15:30',timeZone:'America/Indiana/Indianapolis'},workflowStatus:'diagnostic_scheduled',payer:'Private billing data',workflowHistory:[]};
 const rows=new Map([['appState/drivewise',{state:{repairs:[repair,{...repair,id:'unrelated',ownerName:'Other Customer'}],paymentBatches:['preserved']}}]]),files=new Map();let time=Date.parse('2026-12-11T21:00:00Z'),serial=Promise.resolve();
 const clone=v=>v===undefined?undefined:structuredClone(v),doc=path=>({path,get:async()=>({exists:rows.has(path),data:()=>clone(rows.get(path))}),set:async v=>rows.set(path,clone(v))});
 const db={collection:name=>({doc:id=>doc(name+'/'+id)}),runTransaction:fn=>{const task=serial.then(async()=>{let writing=false;const writes=[];const result=await fn({get:ref=>{assert(!writing,'all reads must precede writes');return ref.get()},create:(ref,value)=>{writing=true;assert(!rows.has(ref.path));writes.push(()=>rows.set(ref.path,clone(value)))},set:(ref,value,opt)=>{writing=true;writes.push(()=>rows.set(ref.path,opt?.merge?{...rows.get(ref.path),...clone(value)}:clone(value)))}});writes.forEach(w=>w());return result});serial=task.catch(()=>{});return task}};
 const stateRef=()=>doc('appState/drivewise');
 const service=diagnosticService({db,stateRef,now:()=>time,saveFile:async(id,file)=>{const storagePath='drivewiseInvoices/'+id+'/'+file.id+'.pdf';files.set(storagePath,file.bytes);if(options.onSave)options.onSave(rows);return {storagePath,name:file.name,bucket:'private-test'}},removeFile:async file=>files.delete(file.storagePath)});
 return {service,rows,files,repair:()=>rows.get('appState/drivewise').state.repairs[0],change:fn=>fn(rows.get('appState/drivewise').state.repairs[0]),advance:days=>{time+=days*86400000}};
}
const token=grant=>grant.url.split('=')[1];
const input=()=>({operationId:randomUUID(),revision:3,name:'Sample Diagnostician',notes:'Inspected brakes',partsOrdered:'Front pads',noParts:false,confirmed:true});
async function filled(bytes,values={}){const doc=await PDFDocument.load(bytes),form=doc.getForm();form.getTextField('diagnostic_name').setText(values.name||'PDF Diagnostician');form.getTextField('diagnostic_notes').setText(values.notes||'Inspected brake pads');form.getTextField('diagnostic_parts').setText(values.partsOrdered||'Pads');return Buffer.from(await doc.save());}
test('diagnostic grant scopes view to one eligible request and invalidates on expiry, denial or changed appointment',async()=>{
 const f=fixture(),grant=await f.service.issue('sample-request','digest'),t=token(grant),view=await f.service.view(t);
 assert.equal(view.repair.customer,'Sample Customer');assert(!JSON.stringify(view).includes('Private billing'));assert(!JSON.stringify(view).includes('Other Customer'));
 assert.equal((await f.service.issue('sample-request','digest')).url,grant.url);
 await assert.rejects(f.service.view('bad'),{statusCode:410});f.change(r=>r.diagnostic.time='15:50');await assert.rejects(f.service.view(t),{statusCode:409});f.change(r=>r.workflowStatus='not_eligible');await assert.rejects(f.service.issue('sample-request'),{statusCode:409});
 const other=fixture(),g=await other.service.issue('sample-request');other.advance(31);await assert.rejects(other.service.view(token(g)),{statusCode:410});
});
test('online submission validates required fields, advances the existing request once and preserves finance and unrelated data',async()=>{
 const f=fixture(),t=token(await f.service.issue('sample-request')),original=structuredClone(f.rows.get('appState/drivewise').state.repairs[1]),v=input();
 for(const change of [{name:''},{notes:''},{partsOrdered:''},{confirmed:false},{revision:2}])await assert.rejects(f.service.submit(t,{...v,...change}));
 assert.equal(f.files.size,0);await f.service.submit(t,v);assert.equal(f.repair().workflowStatus,'awaiting_repair');assert.equal(f.repair().revision,4);assert.equal(f.repair().diagnosticPerson,v.name);assert.equal(f.repair().partsOrdered,'Front pads');assert.equal(f.files.size,1);
 assert.deepEqual(f.rows.get('appState/drivewise').state.repairs[1],original);assert.deepEqual(f.rows.get('appState/drivewise').state.paymentBatches,['preserved']);assert.equal(f.repair().assignedMechanic,undefined);
 await f.service.submit(t,v);assert.equal(f.files.size,1);assert.equal(f.repair().workflowHistory.length,1);await assert.rejects(f.service.view(t),{statusCode:410});
 const g=token(await f.service.issue('sample-request'));await f.service.submit(g,{...input(),revision:4,noParts:true,partsOrdered:''});assert.equal(f.repair().partsOrdered,'No parts needed');assert.equal(f.repair().revision,5);
});
test('fillable PDF retains exact fields and request binding, preview has no business effect, and confirmed upload uses parsed values',async()=>{
 const f=fixture(),t=token(await f.service.issue('sample-request')),bytes=await f.service.pdf(t),doc=await PDFDocument.load(bytes);
 assert.equal(doc.getPageCount(),1);assert.deepEqual(doc.getForm().getFields().map(f=>f.getName()).sort(),['diagnostic_hours','diagnostic_name','diagnostic_notes','diagnostic_parts','dtm_grant','dtm_request','no_parts']);
 const saved=await filled(bytes),preview=await f.service.preview(t,{data:saved.toString('base64')});assert.equal(preview.values.name,'PDF Diagnostician');assert.equal(f.repair().revision,3);assert.equal(f.files.size,0);
 await f.service.submit(t,{...input(),previewId:preview.previewId,name:'Forged replacement'});assert.equal(f.repair().diagnosticPerson,'PDF Diagnostician');assert.equal(f.repair().diagnosticSubmission.source,'fillable-pdf');
 const stored=await parseDiagnosticPdf([...f.files.values()][0]);assert.equal(stored.notes,'Inspected brake pads');assert.equal(stored.grant,'');
});
test('wrong-request, flattened, corrupt PDFs and expired previews cannot update requests',async()=>{
 const f=fixture(),t=token(await f.service.issue('sample-request')),other=token(await f.service.issue('unrelated'));
 const saved=await filled(await f.service.pdf(t));await assert.rejects(f.service.preview(other,{data:saved.toString('base64')}),/different request/);
 const doc=await PDFDocument.load(saved);doc.getForm().flatten();await assert.rejects(f.service.preview(t,{data:Buffer.from(await doc.save()).toString('base64')}),/Could not read/);
 await assert.rejects(f.service.preview(t,{data:Buffer.from('%PDF-corrupt').toString('base64')}));
 const preview=await f.service.preview(t,{data:saved.toString('base64')});f.advance(1);await assert.rejects(f.service.submit(t,{...input(),previewId:preview.previewId}),{statusCode:409});assert.equal(f.repair().revision,3);assert.equal(f.files.size,0);
});
test('concurrent duplicate submit keeps exactly one PDF and a stale staff edit cannot be overwritten',async()=>{
 const f=fixture(),t=token(await f.service.issue('sample-request')),v=input();await Promise.all([f.service.submit(t,v),f.service.submit(t,v)]);assert.equal(f.files.size,1);assert.equal(f.repair().workflowHistory.length,1);
 const g=fixture(),old=token(await g.service.issue('sample-request'));g.change(r=>{r.revision++;r.diagnosticNotes='Staff correction'});await assert.rejects(g.service.submit(old,input()),{statusCode:409});assert.equal(g.repair().diagnosticNotes,'Staff correction');
});
test('appointment email includes a separate diagnostic link and fillable attachment for each appointment',async()=>{
 const f=fixture(),form=await f.service.emailForm(f.repair(),'weekly');const email=await message({id:'weekly',kind:'digest',date:'2026-12-14',recipients:['sample@example.test'],diagnosticForms:true,repairs:[{...f.repair(),diagnosticUrl:form.url,diagnosticPdf:form.bytes.toString('base64')}]});
 assert.equal(email.subject,'DTM Car Diagnostic Monday');assert.match(email.text,/Monday, December 14/);assert.match(email.text,/Sample Customer — 3:30 PM/);assert(email.text.includes(form.url));assert.match(email.text,/save it, and upload/);assert.equal(email.attachments.length,1);assert.equal((await PDFDocument.load(Buffer.from(email.attachments[0].contentBytes,'base64'))).getForm().getFields().length,7);
});

test('a staff edit arriving during PDF storage aborts submission and removes the uncommitted file',async()=>{
 const f=fixture({onSave:rows=>{const r=rows.get('appState/drivewise').state.repairs[0];r.revision++;r.diagnosticNotes='Staff update while saving';}}),t=token(await f.service.issue('sample-request'));
 await assert.rejects(f.service.submit(t,input()),{statusCode:409});assert.equal(f.files.size,0);assert.equal(f.repair().diagnosticNotes,'Staff update while saving');assert.equal(f.repair().workflowStatus,'diagnostic_scheduled');
});

test('online diagnostic hours override is validated, audited, and separate from mechanic work',async()=>{
 const f=fixture(),t=token(await f.service.issue('sample-request'));
 for(const diagnosticHours of [-1,25,'1.234','abc'])await assert.rejects(f.service.submit(t,{...input(),diagnosticHours}),/diagnostic hours/)
 assert.equal(f.repair().revision,3);assert.equal(f.files.size,0)
 await f.service.submit(t,{...input(),diagnosticHours:'1.5'});assert.equal(f.repair().diagnosticHours,1.5);assert.equal(f.repair().diagnosticHoursHistory[0].by,'Sample Diagnostician');assert.equal(f.repair().mechanic,undefined)
 const next=token(await f.service.issue('sample-request'));await f.service.submit(next,{...input(),revision:4,diagnosticHours:'0'});assert.equal(f.repair().diagnosticHours,0);assert.equal(f.repair().diagnosticHoursHistory[1].from,1.5)
 const reset=token(await f.service.issue('sample-request'));await f.service.submit(reset,{...input(),revision:5,diagnosticHours:''});assert.equal(f.repair().diagnosticHours,null)
});

test('new and previously issued six-field PDFs both round trip diagnostic hours safely',async()=>{
 const f=fixture(),t=token(await f.service.issue('sample-request')),bytes=await f.service.pdf(t),doc=await PDFDocument.load(await filled(bytes));doc.getForm().getTextField('diagnostic_hours').setText('0.75')
 const preview=await f.service.preview(t,{data:Buffer.from(await doc.save()).toString('base64')});assert.equal(preview.values.diagnosticHours,.75);await f.service.submit(t,{...input(),previewId:preview.previewId});assert.equal(f.repair().diagnosticHours,.75)
 assert.equal((await parseDiagnosticPdf([...f.files.values()][0])).diagnosticHours,'0.75')
 const legacy=await PDFDocument.load(await filled(bytes));legacy.getForm().removeField(legacy.getForm().getTextField('diagnostic_hours'))
 const parsed=await parseDiagnosticPdf(Buffer.from(await legacy.save()));assert.equal(parsed.name,'PDF Diagnostician');assert.equal(parsed.diagnosticHours,undefined)
});
